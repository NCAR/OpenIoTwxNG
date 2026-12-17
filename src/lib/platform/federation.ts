/** Federation rules that need no database or network (shared by server and pages, tested in federation.test.ts). */

export type Bbox = { west: number; south: number; east: number; north: number };

export const LEAD_CHOICES = [24, 72, 120, 168, 240] as const;
export const MAX_ACTIVE_JOBS_PER_USER = 3;
export const MAX_SPAN_DEGREES = 20;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** A forecast region: a box on the map, not larger than 20° each way. Returns the box or a plain-words reason it was refused. */
export function checkBbox(input: unknown): { ok: true; bbox: Bbox } | { ok: false; error: string } {
  const b = (input ?? {}) as Record<string, unknown>;
  const west = num(b.west), south = num(b.south), east = num(b.east), north = num(b.north);
  if (west === null || south === null || east === null || north === null) return { ok: false, error: "The region needs west, south, east and north numbers." };
  if (south < -90 || north > 90 || west < -180 || east > 180) return { ok: false, error: "The region is outside the map (latitude -90 to 90, longitude -180 to 180)." };
  if (!(west < east) || !(south < north)) return { ok: false, error: "The region's west must be left of its east, and south below north." };
  if (east - west > MAX_SPAN_DEGREES || north - south > MAX_SPAN_DEGREES) return { ok: false, error: `The region is too big. Keep it within ${MAX_SPAN_DEGREES}° each way.` };
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return { ok: true, bbox: { west: r(west), south: r(south), east: r(east), north: r(north) } };
}

/** The address of a hub or project as it is stored: https only, no login, no path tail, no query. */
export function cleanHubUrl(raw: string, allowHttp = false): string | null {
  try {
    const u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
    if (u.protocol !== "https:" && !(allowHttp && u.protocol === "http:")) return null;
    if (u.username || u.password || !u.hostname.includes(".") && !allowHttp) return null;
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

export type PeerStation = { name: string; slug: string; lat: number; lon: number; lastSeen: string | null; url: string };
export type HubDocument = { name: string; region: string; stations: PeerStation[] };

const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
// eslint-disable-next-line no-control-regex
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max) : "");

/**
 * What another hub tells us about itself. Strict on purpose: unknown fields are ignored, text is cut and cleaned, every station address is
 * rebuilt from the peer's own origin and the station's slug (never taken from the document), and at most 500 stations are read.
 */
export function parseHubDocument(json: unknown, origin: string): HubDocument | null {
  const d = json as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || d.protocol !== "openiotwx-federation/1") return null;
  const name = text(d.name, 80);
  if (!name) return null;
  const stations: PeerStation[] = [];
  for (const raw of Array.isArray(d.stations) ? d.stations.slice(0, 500) : []) {
    const s = raw as Record<string, unknown>;
    const slug = typeof s?.slug === "string" ? s.slug : "";
    const lat = num(s?.lat), lon = num(s?.lon);
    if (!SLUG.test(slug) || lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;
    const seen = typeof s.lastSeen === "string" && Number.isFinite(Date.parse(s.lastSeen)) ? new Date(s.lastSeen).toISOString() : null;
    stations.push({ name: text(s.name, 80) || slug, slug, lat, lon, lastSeen: seen, url: `${origin}/stations/${slug}` });
  }
  return { name, region: text(d.region, 80), stations };
}

export type JobStatus = "queued" | "claimed" | "running" | "validating" | "done" | "failed" | "cancelled";

const NEXT: Record<JobStatus, JobStatus[]> = {
  queued: ["cancelled"],
  claimed: ["running", "failed"],
  running: ["validating", "failed", "done"],
  validating: ["done", "failed"],
  done: [],
  failed: [],
  cancelled: [],
};

/** A project may move a job it has claimed forward, never backward and never out of a finished state. */
export const canMove = (from: JobStatus, to: JobStatus): boolean => NEXT[from]?.includes(to) ?? false;

export type JobSummary = {
  members: number;
  leadHours: number;
  variables: string[];
  stats: Record<string, { min: number; max: number; mean: number }>;
  sha256: string | null;
  notes: string;
};

/** The small summary a project sends back with a finished forecast (the summary.json of the picture). Anything unexpected makes it invalid. */
export function checkSummary(input: unknown): { ok: true; summary: JobSummary } | { ok: false; error: string } {
  const s = (input ?? {}) as Record<string, unknown>;
  const members = num(s.members), leadHours = num(s.leadHours);
  if (members === null || !Number.isInteger(members) || members < 1 || members > 50) return { ok: false, error: "summary.members must be a whole number from 1 to 50." };
  if (leadHours === null || !Number.isInteger(leadHours) || leadHours < 6 || leadHours > 384) return { ok: false, error: "summary.leadHours must be a whole number from 6 to 384." };
  const vars = Array.isArray(s.variables) ? s.variables : [];
  if (!vars.length || vars.length > 40 || !vars.every((v) => typeof v === "string" && /^[a-z0-9_]{1,40}$/.test(v))) return { ok: false, error: "summary.variables must list 1 to 40 variable names (a-z, 0-9, _)." };
  const stats: JobSummary["stats"] = {};
  const given = (s.stats ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(given)) {
    const st = given[k] as Record<string, unknown>;
    const min = num(st?.min), max = num(st?.max), mean = num(st?.mean);
    if (!vars.includes(k) || min === null || max === null || mean === null || min > max || mean < min || mean > max) return { ok: false, error: `summary.stats.${k.slice(0, 40)} must have min <= mean <= max for a listed variable.` };
    stats[k] = { min, max, mean };
  }
  const sha = typeof s.sha256 === "string" ? s.sha256.toLowerCase() : null;
  if (sha !== null && !/^[0-9a-f]{64}$/.test(sha)) return { ok: false, error: "summary.sha256 must be 64 hex characters." };
  return { ok: true, summary: { members, leadHours, variables: vars as string[], stats, sha256: sha, notes: text(s.notes, 500) } };
}

/** Where a finished forecast can be downloaded from: an https address with no login. */
export function cleanResultUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 500) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}
