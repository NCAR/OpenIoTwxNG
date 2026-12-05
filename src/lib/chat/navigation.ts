/**
 * Going somewhere because the person asked to ("I want analysis", "take me to the map", "I want to flash").
 *
 * This is decided in code, from a fixed list of places. The language model may also say where the person wants to go, but only by naming one
 * of these ids, and only when the person's own words ask to be taken somewhere; it can never invent an address.
 */

export type NavId =
  | "wizard"
  | "plan"
  | "analysis"
  | "forecast"
  | "community"
  | "library"
  | "map"
  | "flash"
  | "deploy"
  | "track"
  | "stations"
  | "gdex"
  | "signin";

export type NavTarget = {
  id: NavId;
  /** What the chat calls the place: "Opening Analysis…". */
  label: string;
  /** Words that name this place when the person also asks to go there. */
  words: RegExp;
  /** A single word on its own is enough to go (not for words that are also answers in the planning questions). */
  bare?: RegExp;
};

export const NAV: NavTarget[] = [
  { id: "analysis", label: "Analysis", words: /\banalys[ie]s\b/i, bare: /^\s*(the\s+)?analys[ie]s( page)?\s*[.!]?\s*$/i },
  { id: "forecast", label: "Forecast", words: /\bforecasts?\b|\bweather outlook\b/i, bare: /^\s*(the\s+)?forecasts?( page)?\s*[.!]?\s*$/i },
  { id: "map", label: "the network map", words: /\b(network\s+)?map\b/i, bare: /^\s*(the\s+)?(network\s+)?map( page)?\s*[.!]?\s*$/i },
  { id: "library", label: "the Library", words: /\blibrary\b|\bmanuals?\b|\bguides?\b|\bdocs\b|\bdocumentation\b/i, bare: /^\s*(the\s+)?library\s*[.!]?\s*$/i },
  { id: "flash", label: "the flasher", words: /\bflash(?:er|ing)?\b|\bfirmware\b|\bprogram (?:the |my )?board\b/i, bare: /^\s*(the\s+)?flash(?:er|ing)?( page)?\s*[.!]?\s*$/i },
  { id: "wizard", label: "the Wizard", words: /\bwizard\b|\bsurvey\b/i, bare: /^\s*(the\s+)?wizard\s*[.!]?\s*$/i },
  // "plan" and "community" are also answers in the planning questions, so they need the page named: "my plan", "the community page".
  { id: "plan", label: "your plan", words: /\b(?:my|the|our|your)\s+(?:draft\s+)?plan\b|\bplan\s+page\b|\bdraft\s+plan\b/i },
  { id: "community", label: "Community", words: /\bcommunity\s+(?:page|section|hub|tab|area)\b|\b(?:the|a)\s+community\s+(?:to|page)\b/i },
  { id: "deploy", label: "Deploy and Publish", words: /\bdeploy(?:ment)?\b|\bdeploy\s+and\s+publish\b|\b(?:see|view|check)\s+(?:my\s+|the\s+|its\s+)?(?:station'?s?\s+)?data\b|\bis (?:it|my station) reporting\b|\bbring (?:it|my station|the station) online\b/i },
  { id: "track", label: "Track and Forecast", words: /\btrack(?:ing)?\s+(?:and\s+forecast|page|my\s+(?:station|data|readings))\b/i },
  { id: "stations", label: "My system", words: /\bmy\s+(?:stations?|system|account|saved\s+plans?|plans)\b/i },
  { id: "gdex", label: "GDEX", words: /\bgdex\b/i },
  { id: "signin", label: "Sign in", words: /\b(?:sign|log)\s*in\b|\bsign\s*up\b|\bcreate (?:an )?account\b/i },
];

export const NAV_BY_ID: Record<NavId, NavTarget> = Object.fromEntries(NAV.map((t) => [t.id, t])) as Record<NavId, NavTarget>;
export const NAV_IDS = NAV.map((t) => t.id) as NavId[];

/** Words that ask to be taken somewhere or to see something. */
const CUE = /\b(go|going|take|bring|open|show|see|view|visit|look|want|wanna|need|check|find|navigate|jump|switch|let'?s|lets|i'?d like|can i|could i|where|head|move)\b/i;

export function asksToGo(text: string): boolean {
  return CUE.test(text);
}

export type NavRead = { id: NavId; label: string; /** The words clearly asked for it (not just the bare name). */ explicit: boolean };

/**
 * Does this message ask to go to one of the places? Null when it does not.
 * "I want analysis" and "take me to the map" are clear. A bare name ("flash") is also taken, but only for places whose name is not also an answer in the
 * planning questions, and the engine still lets a real answer to the current question win.
 */
export function readNavigation(text: string): NavRead | null {
  const t = text.trim().slice(0, 600);
  if (!t) return null;
  const cue = asksToGo(t);
  // A message that is a long story is not a request to go somewhere.
  if (t.length > 160) return null;
  for (const target of NAV) {
    if (cue && target.words.test(t)) return { id: target.id, label: target.label, explicit: true };
  }
  for (const target of NAV) {
    if (target.bare?.test(t)) return { id: target.id, label: target.label, explicit: false };
  }
  return null;
}
