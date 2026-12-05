import { Link } from "@tanstack/react-router";
import { Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Collapse } from "@/components/collapse";
import { PlanShare, planLink } from "@/components/plan-share";
import { SetupCard, btnGhost, btnPrimary } from "@/components/platform-ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { createStations, listMyStations, savePlan, setPlanSharing } from "@/lib/platform/api";
import { metricsForMeasures } from "@/lib/platform/metrics";
import type { StationRow } from "@/lib/platform/service.server";
import type { DraftPlan } from "@/lib/wizard/plan";
import { useDraft } from "@/lib/wizard/store";
import { hasLocation } from "@/lib/wizard/types";

const PLAN_KEY = "openiotwx-plan-id";

const readPlanId = () => {
  try {
    return window.localStorage.getItem(PLAN_KEY);
  } catch {
    return null;
  }
};

type Saved = { id: string; publicId: string; name: string; sharing: boolean };

/**
 * Saving a plan and registering its stations, shared by the two parts of the plan page that show them: "Save this plan" near the top and
 * "Bring the stations online" after the flasher. Saving always makes a NEW saved plan (it keeps the earlier ones), each with its own id,
 * share link and QR code. Registering the stations uses the plan saved last (or saves one first).
 */
export function usePlanPublish(plan: DraftPlan) {
  const { user, isPending } = useCurrentUserState();
  const answers = useDraft((s) => s.answers);
  const [planId, setPlanId] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [saves, setSaves] = useState(0);
  // Is the share link and QR code on show, and what the draft looked like when it was last saved (to know if "Share plan" needs a new save first).
  const [showShare, setShowShare] = useState(false);
  const [savedSnap, setSavedSnap] = useState("");
  // The plan saved a moment ago, readable straight away (state updates arrive on the next render).
  const lastSaved = useRef<Saved | null>(null);
  const [mine, setMine] = useState<StationRow[]>([]);
  const [fresh, setFresh] = useState<{ station: { name: string; expected_metrics: string[] }; apiKey: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [ncar, setNcar] = useState(false);
  const place = hasLocation(answers.location) ? answers.location : null;

  const metrics = metricsForMeasures(answers.measures);
  const count = plan.stationCount;
  const perDay = count * metrics.length * 1440;
  const attached = planId ? mine.filter((s) => s.plan_id === planId) : [];
  const remaining = Math.max(0, count - attached.length);

  useEffect(() => {
    if (!user) return;
    setPlanId(readPlanId());
    listMyStations().then(setMine).catch(() => undefined);
  }, [user]);

  /** What gets saved: the plan's words (not the boxes ticked on this device). */
  function payload() {
    const s = useDraft.getState();
    return {
      answers: s.answers,
      step: s.step,
      checks: {},
      goals: s.goals,
      goalLog: s.goalLog,
      goalsTouched: s.goalsTouched,
      siteName: s.siteName,
      startedAt: s.startedAt,
      roadmap: s.roadmap,
    };
  }
  /** What the draft says, without the progress ticks: ticking a step does not make the plan a different plan. */
  const snapshot = () => JSON.stringify({ ...payload(), roadmap: undefined });

  /** Save the draft as a new plan. */
  async function save(): Promise<string | null> {
    try {
      const body = payload();
      const made = await savePlan({
        data: {
          name: plan.siteName,
          configId: plan.recommendation?.configId ?? null,
          stationCount: count,
          data: body,
        },
      });
      setSavedSnap(JSON.stringify({ ...body, roadmap: undefined }));
      setShowShare(false);
      setPlanId(made.id);
      setSaved({ id: made.id, publicId: made.publicId, name: plan.siteName, sharing: false });
      setSaves((n) => n + 1);
      lastSaved.current = { id: made.id, publicId: made.publicId, name: plan.siteName, sharing: false };
      try {
        window.localStorage.setItem(PLAN_KEY, made.id);
      } catch {
        /* storage unavailable — the plan is still saved */
      }
      return made.id;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the plan");
      return null;
    }
  }

  /**
   * "Share plan": show the link and QR code for this plan. If the draft is new or has changed since it was last saved, it is saved first (as a
   * new plan, like Save plan), so what the other person opens is what is on screen. Pressing it again hides the link.
   */
  /**
   * Turn sharing on for this plan, saving it first if needed. Nothing is shared until this runs: only the Share plan button and the Copy share
   * link button call it. Returns the plan's short link, or null if it could not be done.
   */
  async function makeShareable(): Promise<{ id: string; publicId: string } | null> {
    let current = saved;
    const clean = current !== null && savedSnap === snapshot();
    if (!clean) {
      const id = await save();
      if (!id) return null;
      current = lastSaved.current;
    }
    if (!current) return null;
    if (!current.sharing) {
      try {
        const sharing = await setPlanSharing({ data: { id: current.id, enabled: true } });
        setSaved({ ...current, sharing });
        lastSaved.current = { ...current, sharing };
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not turn sharing on");
        return null;
      }
    }
    return { id: current.id, publicId: current.publicId };
  }

  /** The "Copy share link" button: make the plan shareable, show its link and QR code, and copy the link. */
  async function copyShareLink(): Promise<boolean> {
    const made = await makeShareable();
    if (!made) return false;
    setShowShare(true);
    const link = planLink(made.publicId);
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Link copied. Anyone with it can open this plan.");
    } catch {
      toast.message("Sharing is on. Copy the link from the box below.");
    }
    return true;
  }

  async function sharePlan() {
    let current = saved;
    const clean = current !== null && savedSnap === snapshot();
    if (clean && showShare) {
      setShowShare(false); // only hides the panel: the link stays on until "Stop sharing"
      return;
    }
    if (!clean) {
      const id = await save();
      if (!id) return;
      current = lastSaved.current;
    }
    if (!current) return;
    if (!current.sharing) {
      try {
        const sharing = await setPlanSharing({ data: { id: current.id, enabled: true } });
        setSaved({ ...current, sharing });
        toast.success("Sharing is on. Anyone with the link or the QR code can open this plan.");
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not turn sharing on");
        return;
      }
    }
    setShowShare(true);
  }

  async function toggleSharing(next: boolean) {
    if (!saved) return;
    try {
      const sharing = await setPlanSharing({ data: { id: saved.id, enabled: next } });
      setSaved({ ...saved, sharing });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not change sharing");
    }
  }

  async function register() {
    setBusy(true);
    // The plan saved last, or one saved now.
    const id = planId ?? (await save());
    if (id) {
      try {
        const start = attached.length;
        const made = await createStations({
          data: {
            stations: Array.from({ length: remaining }, (_, i) => ({
              name: count === 1 ? plan.siteName : `${plan.siteName} ${start + i + 1}`,
              planId: id,
              configId: plan.recommendation?.configId ?? null,
              link: answers.link,
              expectedMetrics: metrics,
              ...(place ? { latitude: place.lat, longitude: place.lon } : {}),
              ncarNetwork: ncar && Boolean(place),
            })),
          },
        });
        setFresh(made);
        setMine(await listMyStations());
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not register the stations");
      }
    }
    setBusy(false);
  }

  return { user, isPending, busy, saved, saves, save, sharePlan, copyShareLink, showShare, toggleSharing, count, perDay, remaining, attached, fresh, ncar, setNcar, place, register };
}

export type PlanPublishState = ReturnType<typeof usePlanPublish>;

/** Near the top of the plan: save it (as many times as you like, each a plan of its own) and share any saved plan by link or QR code. */
export function PlanSave({ pub }: { pub: PlanPublishState }) {
  const { user, isPending, busy, saved, saves, save, sharePlan, showShare, toggleSharing } = pub;
  return (
    <section className="no-print mt-8 rounded-2xl border border-kelp bg-card p-5" aria-labelledby="plan-save-title">
      <p className="text-sm text-kelp-deep">Keep it</p>
      <h2 id="plan-save-title" className="mt-1 font-display text-2xl">
        Save this plan, and share it with anyone
      </h2>
      <p className="mt-2 text-sm text-muted">
        Each time you save, you get a new plan with its own id. Earlier plans are kept, not replaced. A saved plan is private. Press Share plan to
        get a link and a QR code that anyone can open, whether or not they have an account. You can stop sharing whenever you like.
      </p>

      {isPending ? null : !user ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Link to="/login" search={{ next: "/plan" }} className={`${btnPrimary} btn-glow`}>
            Sign in or create an account
          </Link>
          <span className="text-sm text-muted">Your plan stays on this device until you do.</span>
        </div>
      ) : (
        <div className="mt-4 grid gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <button className={btnPrimary} disabled={busy} onClick={async () => (await save()) && toast.success("Plan saved to your account")}>
              {saves ? "Save another plan" : "Save plan"}
            </button>
            <button className={btnGhost} disabled={busy} aria-expanded={showShare} onClick={() => void sharePlan()}>
              <Share2 className="mr-1.5 inline size-4" aria-hidden="true" />
              Share plan
            </button>
            <Link to="/account" className={btnGhost}>
              My saved plans
            </Link>
          </div>
          {saved ? (
            <Collapse open={showShare}>
              <PlanShare publicId={saved.publicId} name={saved.name} enabled={saved.sharing} onToggle={toggleSharing} />
            </Collapse>
          ) : null}
        </div>
      )}
    </section>
  );
}

/** After the flasher: register the stations the plan calls for, each with its own key, and choose whether to join the NCAR network. */
export function PlanRegister({ pub }: { pub: PlanPublishState }) {
  const { user, isPending, busy, count, perDay, remaining, attached, fresh, ncar, setNcar, place, register } = pub;
  return (
    <section className="no-print mt-6 rounded-2xl border border-line bg-card p-5" aria-labelledby="plan-register-title">
      <p className="text-sm text-kelp-deep">After the flash</p>
      <h2 id="plan-register-title" className="mt-1 font-display text-2xl">
        Bring {count === 1 ? "the station" : "the stations"} online
      </h2>
      <p className="mt-2 text-sm text-muted">
        We register {count} station{count === 1 ? "" : "s"} for you, each with its own key. That is about {new Intl.NumberFormat().format(perDay)} readings a day
        at one reading a minute, which the platform handles on a small server. A station you flash from the flasher is registered there; this is for
        the rest of the plan.
      </p>

      {isPending ? null : !user ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Link to="/login" search={{ next: "/plan" }} className={`${btnPrimary} btn-glow`}>
            Sign in or create an account
          </Link>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {remaining > 0 ? (
            <label className="flex basis-full items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 size-4" checked={ncar && Boolean(place)} disabled={!place} onChange={(e) => setNcar(e.target.checked)} />
              <span>
                Join the NCAR research network. Readings and position are shared openly and appear on the network map.
                {place ? " You can leave later." : " Choose a location in the plan first."}
              </span>
            </label>
          ) : null}
          {remaining > 0 ? (
            <button className={btnPrimary} disabled={busy} onClick={register}>
              {busy ? "Working…" : `Register ${remaining} station${remaining === 1 ? "" : "s"}`}
            </button>
          ) : attached.length ? (
            <Link to="/account" className={btnPrimary}>
              Go to my stations
            </Link>
          ) : null}
        </div>
      )}

      {fresh.length ? (
        <div className="mt-5 grid gap-3">
          {fresh.map((f) => (
            <SetupCard key={f.apiKey} station={f.station} apiKey={f.apiKey} />
          ))}
        </div>
      ) : null}
    </section>
  );
}
