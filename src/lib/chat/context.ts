import { listMyStations, listPlans } from "@/lib/platform/api";
import { buildPlan } from "@/lib/wizard/plan";
import { useDraft } from "@/lib/wizard/store";
import { emptyContext, type ChatContext } from "./nudge.ts";
import { roadmapInput } from "./use-roadmap.ts";

/** The station a board was just set up for in the flasher, in this browser session (the flasher keeps it in session storage). */
function flashedStation(): string | null {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem("iotwx_setup") || "null") as { station?: unknown; config?: unknown } | null;
    return saved && typeof saved.station === "string" && saved.config ? saved.station : null;
  } catch {
    return null;
  }
}

const SEEN_KEY = "iotwx_chat_seen";

/** The suggestions already made in this browser session, so the same one is not said every time the chat is opened. */
export function readSeen(): string[] {
  try {
    const list = JSON.parse(window.sessionStorage.getItem(SEEN_KEY) || "[]") as unknown;
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function markSeen(id: string) {
  try {
    window.sessionStorage.setItem(SEEN_KEY, JSON.stringify([...new Set([...readSeen(), id])].slice(-30)));
  } catch {
    /* it just may be said again */
  }
}

/**
 * What the chat knows about the person: whether they are signed in, the plan on this device, their saved plans and stations, and a board they
 * just set up. It stays in the browser; nothing here is sent to the language model.
 */
export async function gatherContext(signedIn: boolean): Promise<ChatContext> {
  const draft = useDraft.getState();
  const plan = buildPlan(draft.answers, draft.siteName);
  const planReady = plan.ready && Boolean(plan.recommendation);
  const ctx: ChatContext = {
    ...emptyContext,
    signedIn,
    plan: { ready: planReady, name: draft.siteName.trim() },
    flashed: signedIn ? (flashedStation() ? { slug: flashedStation() as string } : null) : null,
    roadmap: roadmapInput({ answers: draft.answers, planReady, stations: [], ticks: draft.roadmap }),
  };
  if (!signedIn) return ctx;
  const [stations, plans] = await Promise.all([listMyStations().catch(() => []), listPlans().catch(() => [])]);
  const device = stations.filter((s) => s.source === "device");
  ctx.stations = device.map((s) => ({ slug: s.slug, name: s.name, reporting: Boolean(s.last_seen_at) }));
  ctx.plansSaved = plans.length;
  ctx.roadmap = roadmapInput({
    answers: draft.answers,
    planReady,
    stations: device.map((s) => ({ reporting: Boolean(s.last_seen_at), gdex: Boolean(s.gdex_consent) })),
    ticks: draft.roadmap,
  });
  return ctx;
}
