import type { NavId } from "./navigation.ts";

/**
 * The road from an idea to data, in order, and where a person is on it.
 *
 * Some steps the site can see for itself (the survey is answered, the plan is complete, a station is sending readings, GDEX consent is given).
 * The steps that happen away from the computer (ordering, printing, assembling) are ticked by the person, on the plan page or by telling the chat.
 * Progress is kept with the draft on this device, and with the saved plan in the account.
 */

export type StepId = "survey" | "plan" | "purchase" | "print" | "assemble" | "flash" | "deploy" | "gdex" | "analysis" | "forecast";

export type Step = {
  id: StepId;
  title: string;
  /** What this step is, in a line. */
  summary: string;
  /** What to do, said when it is the person's turn. */
  guide: string;
  /** Where to go for it. */
  go?: { id: NavId | "station"; label: string };
  /** The site can tell by itself that it is done. Otherwise the person ticks it. */
  auto: boolean;
  optional?: boolean;
};

export const ROADMAP: Step[] = [
  {
    id: "survey",
    title: "Answer the survey",
    summary: "A few questions about your place, power, connection and what to measure.",
    guide: "Answer the survey questions: in the chat here, or step by step in the Wizard. It takes a few minutes and writes your plan.",
    go: { id: "wizard", label: "Open the Wizard" },
    auto: true,
  },
  {
    id: "plan",
    title: "Read your plan",
    summary: "The station that fits your place, its sensors, wiring, checklist and goal posts.",
    guide: "Open your plan and read it: it names the station, the sensors, how they connect and the checklist for the rest. Adjust the goal posts if you like, and save the plan.",
    go: { id: "plan", label: "Open my plan" },
    auto: true,
  },
  {
    id: "purchase",
    title: "Order the parts",
    summary: "Buy what your plan's Parts list names.",
    guide: "Order the parts on your plan's Parts checklist (the microcontroller, the base if your plan has one, and the sensors). Filament and small connectors are extra. When everything is ordered, tell me \"I ordered the parts\" or tick it on your plan.",
    go: { id: "plan", label: "Open my plan" },
    auto: false,
  },
  {
    id: "print",
    title: "Print the housing",
    summary: "3D print the housing your build uses.",
    guide: "Print the housing: the print files are in the Library, and your plan says how many hours it takes. You can print while the parts are on their way. Tell me when it is printed.",
    go: { id: "library", label: "Open the Library" },
    auto: false,
  },
  {
    id: "assemble",
    title: "Put the parts in the housing",
    summary: "Fit the board and sensors into the printed housing.",
    guide: "Put the board and sensors into the housing as the assembly guide shows, and check each sensor before you close it. Your plan lists which sensor goes on which port. Tell me when it is put together.",
    go: { id: "library", label: "Open the Library" },
    auto: false,
  },
  {
    id: "flash",
    title: "Flash the microcontroller",
    summary: "Write the firmware and your settings to the board from your browser.",
    guide: "Open the flasher, name your station, type your Wi-Fi name and password, connect the board with a USB cable that carries data (Chrome or Edge) and press Flash. It takes a few minutes. Tell me when it is flashed.",
    go: { id: "flash", label: "Open the flasher" },
    auto: false,
  },
  {
    id: "deploy",
    title: "Deploy and Publish",
    summary: "Register the device, see its data, and choose whether to share with NCAR.",
    guide: "Power the board where it will live and give it a couple of minutes. Deploy and Publish shows \"Reporting\" when the first reading arrives. From there you can choose who sees it, and, if you want, join the NCAR research network (optional).",
    go: { id: "deploy", label: "Open Deploy and Publish" },
    auto: true,
  },
  {
    id: "gdex",
    title: "Publish to GDEX (optional)",
    summary: "Opt in to have your station's data published in NSF NCAR's GDEX.",
    guide: "This one is optional. If you want your data in GDEX, join the NCAR network, then open the GDEX panel on your station page, name a steward and choose a licence. You can leave it out and carry on.",
    go: { id: "stations", label: "Open My system" },
    auto: true,
    optional: true,
  },
  {
    id: "analysis",
    title: "Look at the analysis",
    summary: "See your place and your readings together.",
    guide: "Open Analysis: it puts who lives around your station, what they already breathe and your station's readings side by side, with decision cards.",
    go: { id: "analysis", label: "Open Analysis" },
    auto: false,
  },
  {
    id: "forecast",
    title: "Look at the forecast",
    summary: "See a forecast for your station's point against what it recorded.",
    guide: "Open the forecast: it runs a short forecast for your station's point and draws it next to what the station recorded.",
    go: { id: "forecast", label: "Open the forecast" },
    auto: false,
  },
];

export const STEP_BY_ID: Record<StepId, Step> = Object.fromEntries(ROADMAP.map((s) => [s.id, s])) as Record<StepId, Step>;
export const STEP_IDS = ROADMAP.map((s) => s.id);

/** What the site can see, and the ticks the person has made. */
export type RoadmapInput = {
  surveyDone: boolean;
  planReady: boolean;
  /** At least one station of theirs has sent a reading. */
  reporting: boolean;
  /** At least one station has GDEX consent. */
  gdexConsent: boolean;
  /** The steps the person ticked. */
  ticks: Partial<Record<StepId, boolean>>;
};

export type StepStatus = { step: Step; done: boolean; /** Done because the site saw it, not because it was ticked. */ seen: boolean };

export function statuses(input: RoadmapInput): StepStatus[] {
  const seen: Partial<Record<StepId, boolean>> = {
    survey: input.surveyDone,
    plan: input.planReady,
    deploy: input.reporting,
    gdex: input.gdexConsent,
  };
  return ROADMAP.map((step) => {
    const sawIt = Boolean(seen[step.id]);
    return { step, done: sawIt || Boolean(input.ticks[step.id]), seen: sawIt };
  });
}

/** The first step on the road that is not done (optional steps are passed over). Null when the road is done. */
export function nextStep(list: StepStatus[]): Step | null {
  const from = list.find((s) => !s.done && !s.step.optional);
  return from?.step ?? null;
}

export function position(list: StepStatus[], step: Step): number {
  return ROADMAP.findIndex((s) => s.id === step.id) + 1;
}

/** What a message says about the road. */
export type ProgressRead =
  | { kind: "next" }
  | { kind: "status" }
  /** "I did it", "done", "finished": the step the person is on is done. */
  | { kind: "done" }
  /** "I ordered the parts": a named step is done. */
  | { kind: "mark"; step: StepId };

const DONE_PHRASES = /^\s*(?:ok(?:ay)?[,.!]?\s*)?(?:i\s*(?:'ve|have)?\s*)?(?:did|done|finished|completed|have done|did it|did this|did that|got it done|it'?s done|that'?s done|all done|just did)\b.*$/i;
const NEXT_PHRASES = /\bwhat(?:'s| is| should i do| do i do)?\s*(?:next|now)\b|\bwhat now\b|\bnext step\b|\bwhat should i do (?:next|now)\b|\bwhere (?:do i|should i) (?:go|start)(?: next)?\b|\bwhat('s| is) left\b|\bwhat do i do\b/i;
const STATUS_PHRASES = /\b(?:where am i|my progress|how far (?:am i|along)|show (?:me )?(?:my )?(?:progress|roadmap|steps)|what have i (?:done|finished)|what('s| is) done)\b/i;

const MARKS: Array<[StepId, RegExp]> = [
  ["purchase", /\bi(?:'ve| have)?\s*(?:ordered|bought|purchased|got|received|have)\b.*\b(?:parts?|items?|sensors?|board|components?|everything|all of it|it all)\b/i],
  ["print", /\bi(?:'ve| have)?\s*(?:printed|finished printing|done printing)\b/i],
  ["assemble", /\bi(?:'ve| have)?\s*(?:assembled|built|put|wired|finished (?:assembling|building))\b.*\b(?:station|housing|parts?|sensors?|everything|it|together|in)\b/i],
  ["flash", /\bi(?:'ve| have)?\s*(?:flashed|programmed|uploaded the firmware|loaded the firmware)\b/i],
  ["analysis", /\bi(?:'ve| have)?\s*(?:looked at|checked|seen|read|reviewed)\b.*\banalysis\b/i],
  ["forecast", /\bi(?:'ve| have)?\s*(?:looked at|checked|seen|read|reviewed|run|ran)\b.*\bforecast\b/i],
];

export function readProgress(text: string): ProgressRead | null {
  const t = text.trim().slice(0, 300);
  if (!t) return null;
  // "ok I did this, what should I do next?": both at once. Done first, then the guide for what follows.
  const next = NEXT_PHRASES.test(t);
  for (const [step, re] of MARKS) if (re.test(t)) return { kind: "mark", step };
  if (/\b(?:i )?(?:did|done|finished|completed)\b/i.test(t) && (next || DONE_PHRASES.test(t) || /\b(?:this|that|it)\b/i.test(t)) && t.length < 120) return { kind: "done" };
  if (DONE_PHRASES.test(t) && t.length < 80) return { kind: "done" };
  if (STATUS_PHRASES.test(t)) return { kind: "status" };
  if (next) return { kind: "next" };
  return null;
}

export type ProgressReply = {
  reply: string;
  /** The step the person says they have finished, to be ticked. */
  mark?: StepId;
  /** Buttons to offer. */
  go?: { id: NavId | "station"; label: string };
};

const line = (s: StepStatus, i: number) => `${s.done ? "✓" : "○"} ${i + 1}. ${s.step.title}${s.step.optional ? " (optional)" : ""}${s.seen ? "" : ""}`;

/** What to say for a message about the road, from where the person is. Pure: the caller ticks `mark` and shows the buttons. */
export function answerProgress(read: ProgressRead, input: RoadmapInput): ProgressReply {
  let marked: StepId | undefined;
  let ticks = input.ticks;
  const before = statuses(input);
  const current = nextStep(before);

  if (read.kind === "mark") {
    marked = read.step;
  } else if (read.kind === "done") {
    // The step they are on, when it is one they tick themselves. One the site sees for itself cannot be ticked.
    if (current && !current.auto) marked = current.id;
    else if (current) {
      return {
        reply: `${current.title} is not one I can tick for you: the site sees it by itself. ${current.guide}`,
        go: current.go,
      };
    } else {
      return { reply: "You've been all the way along the road. Everything is done, as far as I can see. If you want another station, I can plan a new one with you." };
    }
  }
  if (marked) ticks = { ...ticks, [marked]: true };
  const after = statuses({ ...input, ticks });
  const up = nextStep(after);

  if (read.kind === "status") {
    const lines = after.map(line);
    return {
      reply: `Here is where you are:\n${lines.join("\n")}\n${up ? `Next: ${up.title}.` : "All the steps are done."}`,
      go: up?.go,
    };
  }

  const lead = marked ? `Nice, ${STEP_BY_ID[marked].title.toLowerCase()} is done.\n` : "";
  if (!up) {
    return { reply: `${lead}That was the last step. Your station is on the road's end: you can look at its analysis and forecast any time, or plan another station with me.`, mark: marked };
  }
  const n = position(after, up);
  return {
    reply: `${lead}Next, step ${n} of ${ROADMAP.length}: ${up.title}.\n${up.guide}`,
    mark: marked,
    go: up.go,
  };
}
