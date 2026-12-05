import { Link, useNavigate } from "@tanstack/react-router";
import { LifeBuoy, Maximize2, MessageCircle, Minimize2, RotateCcw, Send, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import chatAvatar from "@/assets/chat-avatar.png";
import { chatInterpret, chatLlmStatus } from "@/lib/chat/api";
import { CHAT_CONFIG } from "@/lib/chat/config";
import {
  allIds,
  applySelection,
  handleUserMessage,
  initialState,
  nextField,
  openingTurn,
  summarize,
  type ChatState,
  type Extractor,
  type Handoff,
} from "@/lib/chat/engine";
import { createExtractor, probe, type ChatConfig } from "@/lib/chat/llm";
import { askText, type FieldSpec } from "@/lib/chat/spec";
import { gatherContext, markSeen, readSeen } from "@/lib/chat/context";
import type { NavId } from "@/lib/chat/navigation";
import { SEE_DATA_STEPS, emptyContext, pickNudge, type ChatAction, type ChatContext } from "@/lib/chat/nudge";
import { pageGuide } from "@/lib/chat/guide";
import { answerProgress } from "@/lib/chat/roadmap";
import { roadmapInput } from "@/lib/chat/use-roadmap";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { geocode } from "@/lib/place/geocode";
import { buildPlan, configureHref } from "@/lib/wizard/plan";
import { supportInfo } from "@/lib/support/api";
import { SUPPORT_PATH, supportMailto } from "@/lib/support/info";
import { useDraft } from "@/lib/wizard/store";
import { cn } from "@/lib/utils";

type Message = { id: number; role: "bot" | "user"; text: string };
type Status = "checking" | "model" | "simple";

const STORE_KEY = "iotwx_chat_v1";
/** Set when the chat takes the person to a page that is loaded afresh (the flasher, or from inside the frame there); read by the chat on that page. */
const ARRIVE_KEY = "iotwx_chat_arrive";

/** Where each place is, as an address (used when the chat sits in a frame on a page of its own and has to move the whole page). */
function pathFor(id: NavId | "station", station?: string): string {
  switch (id) {
    case "wizard":
      return "/wizard";
    case "plan":
      return "/plan";
    case "analysis":
      return "/analysis";
    case "forecast":
      return "/forecast";
    case "community":
      return "/community";
    case "library":
      return "/library";
    case "map":
      return "/map";
    case "deploy":
      return station ? `/deploy?station=${encodeURIComponent(station)}` : "/deploy";
    case "track":
      return station ? `/track?station=${encodeURIComponent(station)}` : "/track";
    case "stations":
      return "/account";
    case "gdex":
      return "/gdex";
    case "signin":
      return "/login?next=%2Fplan";
    case "station":
      return station ? `/stations/${encodeURIComponent(station)}` : "/account";
    case "flash": {
      const d = useDraft.getState();
      return configureHref(buildPlan(d.answers, d.siteName));
    }
  }
}

/**
 * `embedded`: the chat is in a small frame in the corner of a page that is not part of this app (the flasher). It then tells that page how big it
 * is (a button, the open window, full screen), and moves the whole page, not just the frame, when it takes the person somewhere.
 */
export function ChatWidget({ embedded = false }: { embedded?: boolean } = {}) {
  const navigate = useNavigate();
  const { user } = useCurrentUserState();
  const hasDraft = useDraft((state) => state.hydrated && Boolean(state.answers.intent));

  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [chat, setChat] = useState<ChatState>(initialState);
  const [asking, setAsking] = useState<FieldSpec | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  // Choices ticked on a list question, before Send is pressed.
  const [picked, setPicked] = useState<string[]>([]);
  const [typedId, setTypedId] = useState<number | null>(null);
  // Basic (keyword) matching unless the site was built with a model server to talk to.
  const [status, setStatus] = useState<Status>("checking");
  const [expanded, setExpanded] = useState(false);
  // True while the window plays its closing animation, just before it is removed.
  const [closing, setClosing] = useState(false);
  // Set when a message was a problem or a request for a person, not an answer.
  const [handoff, setHandoff] = useState<Handoff | null>(null);
  // What the chat suggested when it was opened (buttons under its first message), and whether planning has not started yet.
  const [quick, setQuick] = useState<ChatAction[] | null>(null);
  const [idle, setIdle] = useState(false);
  const starting = useRef(false);
  // What the chat knows about the person (their stations, saved plans), gathered when it opened and refreshed now and then.
  const known = useRef<{ at: number; ctx: ChatContext }>({ at: 0, ctx: emptyContext });
  const restored = useRef(false);
  const statusChecked = useRef(false);
  const [supportEmail, setSupportEmail] = useState<string | null>(null);
  const modelDown = useRef(true);
  // True when the server has a language model for us (its key never reaches this page).
  const serverModel = useRef(false);
  const nextId = useRef(1);
  const scroller = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const push = useCallback((role: Message["role"], text: string) => {
    const id = nextId.current++;
    setMessages((list) => [...list, { id, role, text }]);
    return id;
  }, []);

  const checkModel = useCallback(async (cfg: ChatConfig) => {
    const result = await probe(cfg);
    const hasModel =
      result.ok &&
      (result.models.length === 0 ||
        result.models.some((id) => id === cfg.model || id.startsWith(`${cfg.model}:`)));
    modelDown.current = !hasModel;
    setStatus(hasModel ? "model" : "simple");
  }, []);

  const start = useCallback(() => {
    const turn = openingTurn();
    nextId.current = 1;
    setChat(turn.state);
    setAsking(turn.asking);
    setTypedId(null);
    setHandoff(null);
    setQuick(null);
    setIdle(false);
    setMessages([{ id: nextId.current++, role: "bot", text: turn.reply }]);
  }, []);

  /**
   * The chat is opened for the first time: say hello. If the person has something going (a board just set up, a station that is sending, a plan
   * that is not saved) the first thing said is about that, with buttons. Otherwise the planning questions start as before. Only here does the
   * chat speak first; after that it only answers.
   */
  const begin = useCallback(async () => {
    if (starting.current) return;
    starting.current = true;
    try {
      const ctx = await gatherContext(Boolean(user));
      known.current = { at: Date.now(), ctx };
      const nudge = pickNudge(ctx, readSeen());
      if (!nudge) {
        start();
        return;
      }
      markSeen(nudge.id);
      nextId.current = 1;
      setChat(initialState());
      setAsking(null);
      setTypedId(null);
      setHandoff(null);
      setIdle(true);
      setQuick(nudge.actions);
      setMessages([{ id: nextId.current++, role: "bot", text: `Hi! ${nudge.text}` }]);
    } catch {
      start();
    } finally {
      starting.current = false;
    }
  }, [start, user]);

  // The conversation is kept in this browser tab, so it is the same one on every page (and in the flasher), and the window stays open where it was.
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(STORE_KEY);
      const saved = raw ? (JSON.parse(raw) as { open?: boolean; expanded?: boolean; messages?: Message[]; chat?: ChatState; idle?: boolean; quick?: ChatAction[] | null }) : null;
      const list = (saved?.messages ?? []).filter((m) => m && typeof m.id === "number" && (m.role === "bot" || m.role === "user") && typeof m.text === "string");
      if (saved && list.length && saved.chat && typeof saved.chat === "object" && saved.chat.answers) {
        nextId.current = Math.max(...list.map((m) => m.id)) + 1;
        const lastBotMessage = [...list].reverse().find((m) => m.role === "bot");
        if (lastBotMessage) setTypedId(lastBotMessage.id); // already read: do not type it out again
        setChat(saved.chat);
        setExpanded(Boolean(saved.expanded));
        setOpen(Boolean(saved.open));
        // The chat took the person to this page (a page load, such as the flasher): say what to do here, not the question it was on.
        let arrived: { id: NavId | "station" } | null = null;
        try {
          arrived = JSON.parse(window.sessionStorage.getItem(ARRIVE_KEY) || "null");
          window.sessionStorage.removeItem(ARRIVE_KEY);
        } catch {
          arrived = null;
        }
        const guide = arrived ? pageGuide(arrived.id) : null;
        if (guide) {
          list.push({ id: nextId.current++, role: "bot", text: guide.text });
          setIdle(true);
          setAsking(null);
          setQuick(guide.actions.length ? guide.actions : null);
        } else {
          setIdle(Boolean(saved.idle));
          setAsking(saved.idle ? null : nextField(saved.chat));
          setQuick(Array.isArray(saved.quick) ? saved.quick : null);
        }
        setMessages(list);
      }
    } catch {
      /* no saved conversation: start fresh */
    }
    window.setTimeout(() => {
      restored.current = true;
    }, 0);
  }, []);
  useEffect(() => {
    if (!restored.current) return;
    try {
      window.sessionStorage.setItem(STORE_KEY, JSON.stringify({ open, expanded, messages, chat, idle, quick }));
    } catch {
      /* the conversation just is not kept */
    }
  }, [open, expanded, messages, chat, idle, quick]);

  // In a frame: tell the page around it how big the chat is now.
  useEffect(() => {
    if (!embedded || window.parent === window) return;
    window.parent.postMessage({ type: "iotwx-chat", open, expanded }, window.location.origin);
  }, [embedded, open, expanded]);

  // First open: say hello.
  useEffect(() => {
    if (!open || messages.length > 0) return;
    void begin();
  }, [open, messages.length, begin]);

  // Whenever the chat is open (also when it was opened again after moving to another page), see how it can read answers.
  useEffect(() => {
    if (!open || statusChecked.current) return;
    statusChecked.current = true;
    // A language model on the server reads free-text answers; failing that, one the site was built to talk to;
    // failing that, keyword matching.
    const fallback = () => {
      if (CHAT_CONFIG) void checkModel(CHAT_CONFIG);
      else setStatus("simple");
    };
    void chatLlmStatus()
      .then((r) => {
        if (r.enabled) {
          serverModel.current = true;
          modelDown.current = false;
          setStatus("model");
        } else fallback();
      })
      .catch(fallback);
    void supportInfo()
      .then((r) => setSupportEmail(r.email))
      .catch(() => undefined);
  }, [open, checkModel]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open, busy]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy, typedId, picked.length]);

  const finishClose = useCallback(() => {
    setOpen(false);
    setClosing(false);
  }, []);

  const requestClose = useCallback(() => {
    if (closing) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      finishClose();
      return;
    }
    setClosing(true);
  }, [closing, finishClose]);

  // Safety net: if the browser never reports the end of the animation, still close.
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(finishClose, 400);
    return () => window.clearTimeout(timer);
  }, [closing, finishClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (expanded) setExpanded(false);
      else requestClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, expanded, requestClose]);

  const clientExtractor = useMemo(
    () =>
      CHAT_CONFIG
        ? createExtractor(CHAT_CONFIG, () => {
            modelDown.current = true;
            setStatus("simple");
          })
        : undefined,
    [],
  );
  const serverExtractor = useCallback<Extractor>(async ({ current, message }) => {
    try {
      const r = await chatInterpret({ data: { field: current?.key ?? null, message } });
      if (r.raw === null) {
        // "off": the server has no model after all. Anything else is a hiccup; keywords cover this message.
        if (r.reason === "off") {
          modelDown.current = true;
          setStatus("simple");
        }
        return null;
      }
      return JSON.parse(r.raw) as unknown;
    } catch {
      return null;
    }
  }, []);

  /** What the chat knows about the person right now: stations as last gathered (refreshed after a minute), the plan and the road as they stand. */
  const liveContext = useCallback(async (): Promise<ChatContext> => {
    if (Date.now() - known.current.at > 60_000) {
      try {
        known.current = { at: Date.now(), ctx: await gatherContext(Boolean(user)) };
      } catch {
        /* the last picture will do */
      }
    }
    const base = known.current.ctx;
    const d = useDraft.getState();
    const p = buildPlan(d.answers, d.siteName);
    const planReady = p.ready && Boolean(p.recommendation);
    const stations = base.stations.map((st) => ({ reporting: st.reporting, gdex: false }));
    return {
      ...base,
      signedIn: Boolean(user),
      plan: { ready: planReady, name: d.siteName.trim() },
      roadmap: { ...base.roadmap, ...roadmapInput({ answers: d.answers, planReady, stations, ticks: d.roadmap }), gdexConsent: base.roadmap.gdexConsent },
    };
  }, [user]);

  /** Open one of the site's places at once. The chat window closes a moment later, so "Opening …" can be read. */
  const goTo = useCallback(
    (id: NavId | "station", station?: string) => {
      // Leave the planning question where it is (the person can come back to it) and say what to do on the page.
      setIdle(true);
      setAsking(null);
      if (embedded) {
        // In a frame on a page of its own: move the whole page. The chat is kept in this tab, so it is open again on the next page.
        try {
          window.sessionStorage.setItem(ARRIVE_KEY, JSON.stringify({ id }));
        } catch {
          /* it just will not say what to do there */
        }
        window.top!.location.href = pathFor(id, station);
        return;
      }
      switch (id) {
        case "wizard":
          void navigate({ to: "/wizard" });
          break;
        case "plan":
          void navigate({ to: "/plan" });
          break;
        case "analysis":
          void navigate({ to: "/analysis" });
          break;
        case "forecast":
          void navigate({ to: "/forecast" });
          break;
        case "community":
          void navigate({ to: "/community" });
          break;
        case "library":
          void navigate({ to: "/library" });
          break;
        case "map":
          void navigate({ to: "/map" });
          break;
        case "deploy":
          void navigate({ to: "/deploy", search: { station } });
          break;
        case "track":
          void navigate({ to: "/track", search: { station } });
          break;
        case "stations":
          void navigate({ to: "/account" });
          break;
        case "gdex":
          void navigate({ to: "/gdex" });
          break;
        case "signin":
          void navigate({ to: "/login", search: { next: "/plan" } });
          break;
        case "station":
          if (station) void navigate({ to: "/stations/$slug", params: { slug: station }, search: {} });
          break;
        case "flash": {
          // The flasher is a page of its own: opening it reloads the site, with the plan's board already chosen.
          const draft = useDraft.getState();
          try {
            window.sessionStorage.setItem(ARRIVE_KEY, JSON.stringify({ id }));
          } catch {
            /* it just will not say what to do there */
          }
          window.location.href = configureHref(buildPlan(draft.answers, draft.siteName));
          return;
        }
      }
      // The chat stays open on the new page (it is kept in this tab). On a page that does not reload, say what to do there now.
      const guide = pageGuide(id);
      if (guide) {
        window.setTimeout(() => {
          push("bot", guide.text);
          setQuick(guide.actions.length ? guide.actions : null);
        }, 500);
      }
    },
    [embedded, navigate, push],
  );

  /** A button under the chat's first suggestion. */
  async function runAction(action: ChatAction) {
    if (busy) return;
    if (action.href) {
      window.open(action.href, "_blank", "noopener,noreferrer");
      return;
    }
    push("user", action.label);
    setQuick(null);
    if (action.resume) {
      const field = nextField(chat);
      setIdle(false);
      setAsking(field);
      push("bot", field ? askText(field, chat.answers.intent) : "That's everything I need for the plan. Press Write my plan when you're ready.");
      return;
    }
    if (action.mark) {
      const ctx = await liveContext();
      const said = answerProgress({ kind: "mark", step: action.mark }, ctx.roadmap);
      useDraft.getState().setRoadmapStep(action.mark, true);
      push("bot", said.reply);
      if (said.go) setQuick([{ label: said.go.label, go: said.go.id }]);
      return;
    }
    if (action.progress === "next") {
      const ctx = await liveContext();
      const said = answerProgress({ kind: "next" }, ctx.roadmap);
      push("bot", said.reply);
      if (said.go) setQuick([{ label: said.go.label, go: said.go.id }]);
      return;
    }
    if (action.plan) {
      start();
      return;
    }
    if (action.how === "see-data") push("bot", SEE_DATA_STEPS);
    if (action.go) {
      goTo(action.go, action.station);
      return;
    }
    if (!action.how) {
      push("bot", "No problem. Tell me where you want to go, or I can plan a new station with you.");
      setQuick([{ label: "Plan a new station", plan: true }]);
    }
  }

  const askingKey = asking?.key ?? null;
  useEffect(() => {
    setPicked([]);
  }, [askingKey]);

  const lastBot = [...messages].reverse().find((m) => m.role === "bot");
  const typingDone = lastBot ? typedId === lastBot.id : true;

  async function send(raw: string) {
    const text = raw.trim();
    if (!text || busy) return;
    setInput("");
    push("user", text);
    setBusy(true);
    setHandoff(null);
    const reader = modelDown.current ? undefined : serverModel.current ? serverExtractor : clientExtractor;
    const ctx = await liveContext();
    const turn = await handleUserMessage(chat, text, reader, (place) => geocode(place), ctx);
    setChat(turn.state);
    setAsking(turn.asking);
    setHandoff(turn.handoff ?? null);
    setBusy(false);
    // A step the person says they have finished is ticked on their road (it is kept with the plan).
    if (turn.mark) useDraft.getState().setRoadmapStep(turn.mark, true);
    setQuick(turn.actions ?? null);
    if (turn.go) {
      push("bot", turn.reply);
      goTo(turn.go.id);
      return;
    }
    // Whatever was said after the opening suggestion, the planning questions are now in play.
    setIdle(false);
    push("bot", turn.reply);
  }

  /** One tapped choice. It is already one of the survey's own answers, so no model is asked. */
  function choose(option: { id: string | number; title: string }) {
    if (!asking || busy) return;
    push("user", option.title);
    setHandoff(null);
    const turn = applySelection(chat, asking.key, [String(option.id)]);
    setChat(turn.state);
    setAsking(turn.asking);
    push("bot", turn.reply);
  }

  /** Several ticked choices sent as one answer. */
  function sendPicked() {
    if (!asking || picked.length === 0 || busy) return;
    const everything = allIds(asking.key);
    const all = picked.length === everything.length;
    const titles = asking.options
      .filter((option) => picked.includes(String(option.id)))
      .map((option) => option.title);
    push("user", all ? "All of them" : titles.join(", "));
    setBusy(true);
    const turn = applySelection(chat, asking.key, picked);
    setChat(turn.state);
    setAsking(turn.asking);
    setBusy(false);
    push("bot", turn.reply);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void send(input);
  }

  function writePlan() {
    const draft = useDraft.getState();
    draft.reset();
    const { answers, siteName } = chat;
    if (answers.intent) draft.setIntent(answers.intent);
    draft.patchAnswers(answers);
    draft.setSiteName(siteName.trim());
    draft.setStep("review");
    toast.success("Draft plan written from our chat");
    if (embedded) {
      window.top!.location.href = "/plan";
      return;
    }
    requestClose();
    void navigate({ to: "/plan" });
  }

  const rows = summarize(chat);
  const done = asking === null && messages.length > 0 && !idle;
  const lift = "bottom-5";

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Chat to plan your station"
        title="Chat to plan your station"
        className={cn(
          "no-print fixed right-5 z-40 grid size-14 place-items-center rounded-full bg-brand text-surface shadow-lg transition-transform hover:scale-105 hover:bg-brand-deep",
          lift,
        )}
      >
        <MessageCircle className="size-6" aria-hidden="true" />
      </button>
    );
  }

  return (
    <section
      role="dialog"
      aria-label="Plan your station by chatting"
      data-expanded={expanded}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && event.animationName === "chat-pop-out")
          finishClose();
      }}
      className={cn(
        "group/chat no-print fixed z-50 flex flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-2xl",
        "transition-[width,height,right,bottom] duration-300 ease-out motion-reduce:transition-none",
        closing ? "chat-pop-out" : "chat-pop",
        expanded
          ? "bottom-3 right-3 h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)]"
          : "bottom-3 right-3 h-[min(42rem,calc(100dvh-5rem))] w-[calc(100%-1.5rem)] sm:bottom-5 sm:right-5 sm:w-[min(32rem,calc(100%-2.5rem))]",
      )}
    >
      <header className="flex items-center justify-between gap-2 bg-navy px-4 py-3 text-white">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">Plan with a chat</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <IconButton
            label="Start the chat over"
            onClick={() => {
              start();
            }}
          >
            <RotateCcw className="size-4" aria-hidden="true" />
          </IconButton>
          <IconButton
            label={expanded ? "Exit full screen" : "Full screen"}
            onClick={() => setExpanded((v) => !v)}
            className="hidden sm:grid"
          >
            {expanded ? (
              <Minimize2 className="size-4" aria-hidden="true" />
            ) : (
              <Maximize2 className="size-4" aria-hidden="true" />
            )}
          </IconButton>
          <IconButton label="Close the chat" onClick={requestClose}>
            <X className="size-4" aria-hidden="true" />
          </IconButton>
        </div>
      </header>

      <div ref={scroller} className="flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
        <div className="mx-auto w-full space-y-3 group-data-[expanded=true]/chat:max-w-3xl">
          {messages.map((message) => (
            <Bubble
              key={message.id}
              message={message}
              status={status}
              animate={
                message.role === "bot" && message.id === lastBot?.id && typedId !== message.id
              }
              onDone={() => setTypedId(message.id)}
            />
          ))}

          {busy ? (
            <div className="flex items-end gap-2">
              <Avatar status={status} />
              <div
                className="flex w-fit items-center gap-1 rounded-lg rounded-bl-sm bg-surface-2 px-3 py-3"
                aria-label="Thinking"
              >
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className="size-1.5 animate-bounce rounded-full bg-muted"
                    style={{ animationDelay: `${i * 120}ms` }}
                  />
                ))}
              </div>
            </div>
          ) : null}

          {!busy && typingDone && done ? (
            <div className="rounded-lg border border-line bg-brand-soft p-3 text-sm">
              <p className="eyebrow">Your answers</p>
              <dl className="mt-2 grid gap-1.5">
                {rows.map((row) => (
                  <div
                    key={`${row.key}-${row.label}`}
                    className="grid grid-cols-[7rem_minmax(0,1fr)] gap-2"
                  >
                    <dt className="text-muted">{row.label}</dt>
                    <dd>{row.value}</dd>
                  </div>
                ))}
              </dl>
              <button
                type="button"
                onClick={writePlan}
                className="mt-3 min-h-11 w-full rounded-md bg-brand px-4 text-sm font-medium text-surface hover:bg-brand-deep"
              >
                Write my plan
              </button>
              {hasDraft ? (
                <p className="mt-2 text-xs text-muted">
                  This replaces the draft saved on this device.
                </p>
              ) : null}
            </div>
          ) : null}

          {!busy && typingDone && quick ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Suggestions">
              {quick.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  onClick={() => void runAction(action)}
                  className={cn(
                    "min-h-10 rounded-md border px-4 text-sm transition-colors",
                    action.how || action.go ? "border-brand bg-brand text-surface hover:brightness-110" : "border-line bg-surface hover:border-brand hover:bg-brand-soft",
                  )}
                >
                  {action.label}
                </button>
              ))}
            </div>
          ) : null}

          {!busy && typingDone && handoff ? (
            <div className="rounded-lg border border-line bg-brand-soft p-3 text-sm">
              <p className="font-medium">Write to support</p>
              <p className="mt-1 text-xs text-muted">A person reads these. What you wrote goes into the form, so you do not retype it.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const h = handoff;
                    if (embedded) {
                      const q = new URLSearchParams({ topic: String(h.topic), message: h.message, from: "planning chat" });
                      window.top!.location.href = `${SUPPORT_PATH}?${q.toString()}`;
                      return;
                    }
                    requestClose();
                    void navigate({ to: SUPPORT_PATH, search: { topic: h.topic, message: h.message, from: "planning chat" } });
                  }}
                  className="min-h-10 rounded-md bg-brand px-4 text-sm font-medium text-surface transition hover:bg-brand-deep"
                >
                  Open the contact form
                </button>
                {supportEmail ? (
                  <a
                    href={supportMailto(supportEmail, "OpenIoTwx planning chat")}
                    className="inline-flex min-h-10 items-center rounded-md border border-line bg-surface px-4 text-sm transition-colors hover:border-brand hover:bg-brand-soft"
                  >
                    Email {supportEmail}
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={() => setHandoff(null)}
                  className="min-h-10 rounded-md px-3 text-sm text-muted transition-colors hover:text-ink"
                >
                  Keep planning
                </button>
              </div>
            </div>
          ) : null}

          {!busy && typingDone && asking && asking.options.length > 0 ? (
            asking.kind === "multi" ? (
              <div role="group" aria-label="Pick all that apply">
                <p className="mb-2 text-xs text-muted">
                  Tap every one that applies, or type it, like “all of them except rain”.
                </p>
                <div className="grid gap-2">
                  <button
                    type="button"
                    aria-pressed={picked.length === asking.options.length}
                    onClick={() =>
                      setPicked(picked.length === asking.options.length ? [] : allIds(asking.key))
                    }
                    className={cn(
                      "rounded-md border px-3 py-2 text-left text-sm font-medium transition-colors",
                      picked.length === asking.options.length
                        ? "border-brand bg-brand text-surface"
                        : "border-brand text-brand-deep hover:bg-brand-soft",
                    )}
                  >
                    All of them
                  </button>
                  {asking.options.map((option) => {
                    const id = String(option.id);
                    const on = picked.includes(id);
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          setPicked(on ? picked.filter((item) => item !== id) : [...picked, id])
                        }
                        className={cn(
                          "rounded-md border px-3 py-2 text-left transition-colors",
                          on ? "border-brand bg-brand-soft" : "border-line bg-surface hover:border-brand hover:bg-brand-soft",
                        )}
                      >
                        <span className="block text-sm font-medium text-ink">
                          {on ? "✓ " : ""}
                          {option.title}
                        </span>
                        {option.hint ? <span className="mt-0.5 block text-xs text-muted">{option.hint}</span> : null}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={picked.length === 0}
                    onClick={sendPicked}
                    className="min-h-10 rounded-md bg-brand px-4 text-sm font-medium text-surface transition hover:bg-brand-deep disabled:opacity-40 disabled:hover:bg-brand"
                  >
                    {picked.length === 0 ? "Send selection" : `Send ${picked.length} selected`}
                  </button>
                  {asking.skippable ? (
                    <button
                      type="button"
                      onClick={() => void send("skip")}
                      className="min-h-10 rounded-md px-3 text-sm text-muted transition-colors hover:text-ink"
                    >
                      Skip
                    </button>
                  ) : null}
                </div>
              </div>
            ) : asking.kind === "toggle" ? (
              <div className="flex gap-2" role="group" aria-label="Quick answers">
                {asking.options.map((option) => (
                  <button
                    key={String(option.id)}
                    type="button"
                    onClick={() => choose(option)}
                    className="min-h-10 min-w-20 rounded-md border border-line bg-surface px-4 text-sm transition-colors hover:border-brand hover:bg-brand-soft"
                  >
                    {option.title}
                  </button>
                ))}
              </div>
            ) : (
              <div className="grid gap-2" role="group" aria-label="Quick answers">
                {asking.options.map((option) => (
                  <button
                    key={String(option.id)}
                    type="button"
                    onClick={() => choose(option)}
                    className="rounded-md border border-line bg-surface px-3 py-2 text-left transition-colors hover:border-brand hover:bg-brand-soft"
                  >
                    <span className="block text-sm font-medium text-ink">{option.title}</span>
                    {option.hint ? <span className="mt-0.5 block text-xs text-muted">{option.hint}</span> : null}
                  </button>
                ))}
              </div>
            )
          ) : null}
        </div>
      </div>

      <form
        onSubmit={onSubmit}
        className="flex items-center gap-2 border-t border-line bg-surface p-3 group-data-[expanded=true]/chat:px-[max(0.75rem,calc(50%-24rem))]"
      >
        <input
          ref={inputRef}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          disabled={busy}
          maxLength={600}
          placeholder={done ? "Change something, or press Write my plan" : idle ? "Say where to go, or plan a station…" : "Type your answer…"}
          aria-label="Your answer"
          className="min-h-11 min-w-0 flex-1 rounded-md border border-line bg-panel px-3 text-sm text-ink placeholder:text-muted disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          aria-label="Send"
          className="grid size-11 shrink-0 place-items-center rounded-md bg-brand text-surface hover:bg-brand-deep disabled:opacity-40"
        >
          <Send className="size-4" aria-hidden="true" />
        </button>
      </form>
      <p className="border-t border-line bg-surface px-3 py-2 text-center text-xs text-muted">
        <LifeBuoy className="mr-1 inline size-3.5 align-[-2px]" aria-hidden="true" />
        Something else on your mind?{" "}
        {embedded ? (
          <a href={SUPPORT_PATH} target="_top" className="underline underline-offset-4 transition-colors hover:text-ink">
            Contact support
          </a>
        ) : (
          <Link to={SUPPORT_PATH} onClick={requestClose} className="underline underline-offset-4 transition-colors hover:text-ink">
            Contact support
          </Link>
        )}
      </p>
    </section>
  );
}

function IconButton({
  label,
  onClick,
  children,
  className,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "grid size-8 place-items-center rounded-md text-blue-100/80 hover:bg-white/10 hover:text-white",
        className,
      )}
    >
      {children}
    </button>
  );
}

function Bubble({
  message,
  animate,
  onDone,
  status,
}: {
  message: Message;
  animate: boolean;
  onDone: () => void;
  status: Status;
}) {
  if (message.role === "user") {
    return (
      <div className="ml-auto w-fit max-w-[85%] rounded-lg rounded-br-sm bg-brand px-3 py-2 text-sm text-surface group-data-[expanded=true]/chat:text-base">
        {message.text}
      </div>
    );
  }
  return (
    <div className="flex items-end gap-2">
      <Avatar status={status} />
      <div className="w-fit max-w-[calc(100%-3.5rem)] whitespace-pre-line rounded-lg rounded-bl-sm bg-surface-2 px-3 py-2 text-sm text-ink group-data-[expanded=true]/chat:text-base">
        {animate ? <Typed text={message.text} onDone={onDone} /> : message.text}
      </div>
    </div>
  );
}

/**
 * The assistant's picture, beside everything it says. The small dot at its lower right shows how
 * it is reading answers: green with a model, amber with basic keyword matching.
 */
function Avatar({ status }: { status: Status }) {
  return (
    <span className="relative shrink-0">
      <img
        src={chatAvatar}
        alt=""
        width={44}
        height={44}
        className="size-11 rounded-full group-data-[expanded=true]/chat:size-12"
        draggable={false}
      />
      <span
        className={cn(
          "absolute bottom-0 right-0 size-3 rounded-full ring-2 ring-surface-2",
          status === "model"
            ? "bg-emerald-500"
            : status === "simple"
              ? "bg-amber-400"
              : "bg-blue-400",
        )}
        aria-hidden="true"
      />
    </span>
  );
}

/** Types the text out a few characters at a time. Shows it all at once if motion is reduced. */
function Typed({ text, onDone }: { text: string; onDone: () => void }) {
  const [shown, setShown] = useState(0);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(text.length);
      done.current();
      return;
    }
    setShown(0);
    let index = 0;
    const timer = window.setInterval(() => {
      index = Math.min(text.length, index + 2);
      setShown(index);
      if (index >= text.length) {
        window.clearInterval(timer);
        done.current();
      }
    }, 16);
    return () => window.clearInterval(timer);
  }, [text]);

  return (
    <>
      {text.slice(0, shown)}
      {shown < text.length ? (
        <span
          className="ml-0.5 inline-block h-3.5 w-px translate-y-0.5 animate-pulse bg-ink"
          aria-hidden="true"
        />
      ) : null}
    </>
  );
}
