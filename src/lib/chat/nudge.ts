import type { NavId } from "./navigation.ts";
import { nextStep, statuses, ROADMAP, position, type RoadmapInput, type StepId } from "./roadmap.ts";

/**
 * What the chat knows about the person, gathered in their browser when they open it. It never goes to the language model: the suggestions
 * below are chosen by fixed rules, and only what the person types is ever read by the model.
 */
export type ChatContext = {
  signedIn: boolean;
  /** A complete plan is in the draft on this device. */
  plan: { ready: boolean; name: string };
  /** How many plans are saved in the account. */
  plansSaved: number;
  stations: { slug: string; name: string; reporting: boolean }[];
  /** A board was set up in the flasher in this browser session, for this station. */
  flashed: { slug: string } | null;
  /** Where the person is on the road from the survey to the forecast. */
  roadmap: RoadmapInput;
};

export const emptyRoadmap: RoadmapInput = { surveyDone: false, planReady: false, reporting: false, gdexConsent: false, ticks: {} };
export const emptyContext: ChatContext = { signedIn: false, plan: { ready: false, name: "" }, plansSaved: 0, stations: [], flashed: null, roadmap: emptyRoadmap };

/** Something a button under a suggestion does. */
export type ChatAction = {
  label: string;
  /** Go to a place; for "station", the station's own page (slug in `station`). */
  go?: NavId | "station";
  station?: string;
  /** Say the steps for getting this done, then go. */
  how?: "see-data";
  /** Start planning a new station with the questions. */
  plan?: boolean;
  /** Say what is next on the road (the button after a suggestion about it). */
  progress?: "next";
  /** The person says they have finished this step: tick it and say what follows. */
  mark?: StepId;
  /** Go back to the planning questions where they were left. */
  resume?: boolean;
  /** Open a page of another site, in a new tab. */
  href?: string;
};

export type Nudge = { id: string; text: string; actions: ChatAction[] };

const NOT_NOW: ChatAction = { label: "Not now" };
const PLAN_NEW: ChatAction = { label: "Plan a new station", plan: true };

/**
 * The one thing worth saying first when the chat opens, or null. `seen` holds the suggestions already made in this browser session, so the same
 * one is not repeated every time the window is opened. Rules, most useful first:
 *   1. A board was set up in the flasher and its station has sent nothing yet: offer to show how to see its data.
 *   2. A station is reporting: offer to open it (and share a view-only link).
 *   3. A complete plan that is not saved: offer to open it, save it and share it.
 */
export function pickNudge(ctx: ChatContext, seen: string[]): Nudge | null {
  const fresh = (n: Nudge) => (seen.includes(n.id) ? null : n);

  if (ctx.flashed) {
    const st = ctx.stations.find((s) => s.slug === ctx.flashed!.slug);
    const name = st?.name ?? ctx.flashed.slug;
    if (!st?.reporting) {
      const n = fresh({
        id: `flashed:${ctx.flashed.slug}`,
        text:
          `I see you set up "${name}" in the flasher. You know you can also bring this device online on our system and see its data, right? ` +
          `If you want, tell me and I'll show you how!`,
        actions: [{ label: "Show me how", how: "see-data", go: "deploy", station: ctx.flashed.slug }, NOT_NOW, PLAN_NEW],
      });
      if (n) return n;
    }
  }

  const reporting = ctx.stations.find((s) => s.reporting);
  if (ctx.signedIn && reporting) {
    const n = fresh({
      id: `reporting:${reporting.slug}`,
      text: `"${reporting.name}" is sending readings. Do you want to look at its data, or give someone a view-only link to it?`,
      actions: [{ label: "Open my station", go: "station", station: reporting.slug }, NOT_NOW, PLAN_NEW],
    });
    if (n) return n;
  }

  if (ctx.plan.ready || ctx.roadmap.planReady) {
    const name = ctx.plan.name || "your place";
    if (ctx.signedIn && ctx.plansSaved === 0) {
      const n = fresh({
        id: `plan-unsaved:${name}`,
        text: `You have a plan for "${name}". Want to look at it, save it, and get a link or a QR code to share?`,
        actions: [{ label: "Open my plan", go: "plan" }, NOT_NOW, PLAN_NEW],
      });
      if (n) return n;
    }
    if (ctx.signedIn && ctx.plansSaved > 0) {
      const list = statuses(ctx.roadmap);
      const up = nextStep(list);
      if (up) {
        const n = fresh({
          id: `roadmap:${up.id}`,
          text: `You're on step ${position(list, up)} of ${ROADMAP.length} of the road to your data: ${up.title.toLowerCase()}. Want me to walk you through it?`,
          actions: [{ label: "Walk me through it", progress: "next" }, NOT_NOW, PLAN_NEW],
        });
        if (n) return n;
      }
    }
    if (!ctx.signedIn) {
      const n = fresh({
        id: `plan-signedout:${name}`,
        text: `You have a plan for "${name}" on this device. Sign in and you can save it and share it with a link or a QR code.`,
        actions: [{ label: "Open my plan", go: "plan" }, { label: "Sign in", go: "signin" }, NOT_NOW],
      });
      if (n) return n;
    }
  }
  return null;
}

/** The steps for seeing a board's data on the site, said when the person asks to be shown. */
export const SEE_DATA_STEPS =
  "Here is how:\n" +
  "1. Power the board on and give it a couple of minutes. It joins your Wi-Fi and sends its first reading by itself.\n" +
  "2. Open Deploy and Publish. It shows \"Reporting\" as soon as that first reading arrives.\n" +
  "3. From there you can choose who can see it, and open Track and Forecast for charts.\n" +
  "I'm opening it for you now.";
