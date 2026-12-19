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

const METRIC = /^[A-Za-z0-9_.:-]{1,40}$/;

/** The shared latest readings of a station: at most 12 variables, each a finite number. Anything else is dropped. */
export function cleanValues(input: unknown): PeerValues {
  const out: PeerValues = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (Object.keys(out).length >= 12) break;
    if (METRIC.test(k) && typeof v === "number" && Number.isFinite(v)) out[k] = Math.round(v * 1000) / 1000;
  }
  return out;
}

/** The time ranges one hub may ask another for. Short on purpose: this is a look at a linked station, not a bulk copy. */
export const PEER_RANGES = ["6h", "24h", "7d"] as const;
export type PeerRange = (typeof PEER_RANGES)[number];
export const MAX_PEER_POINTS = 400;

export type PeerSeries = { station: string; metric: string; range: PeerRange; points: { t: string; avg: number; min: number; max: number }[] };

/** Another hub's answer for a station's series. Strict: bad points are dropped, the count and the text are capped. */
export function parsePeerSeries(json: unknown): PeerSeries | null {
  const d = json as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || d.protocol !== "openiotwx-federation/1") return null;
  const metric = typeof d.metric === "string" && METRIC.test(d.metric) ? d.metric : null;
  const range = (PEER_RANGES as readonly unknown[]).includes(d.range) ? (d.range as PeerRange) : null;
  if (!metric || !range) return null;
  const points: PeerSeries["points"] = [];
  for (const raw of Array.isArray(d.points) ? d.points.slice(0, MAX_PEER_POINTS) : []) {
    const p = raw as Record<string, unknown>;
    const avg = num(p?.avg), min = num(p?.min), max = num(p?.max);
    if (typeof p?.t !== "string" || !Number.isFinite(Date.parse(p.t)) || avg === null || min === null || max === null) continue;
    points.push({ t: new Date(p.t).toISOString(), avg, min, max });
  }
  return { station: text(d.station, 80), metric, range, points };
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

/** The latest reading of each variable a station shares publicly (metric name → number). At most 12, in the hub document. */
export type PeerValues = Record<string, number>;
export type PeerStation = { name: string; slug: string; lat: number; lon: number; lastSeen: string | null; url: string; values: PeerValues };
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
    stations.push({ name: text(s.name, 80) || slug, slug, lat, lon, lastSeen: seen, url: `${origin}/stations/${slug}`, values: cleanValues(s.values) });
  }
  return { name, region: text(d.region, 80), stations };
}

export type JobStatus = "queued" | "claimed" | "running" | "validating" | "done" | "failed" | "cancelled";

const NEXT: Record<JobStatus, JobStatus[]> = {
  queued: ["cancelled"],
  claimed: ["running", "failed"],
  // running -> running is a progress update: the project reports how far along it is while the status stays the same.
  running: ["running", "validating", "failed", "done"],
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

export type ForecastManifest = {
  protocol: "openiotwx-forecast-package/1";
  kind: "model-forecast";
  id: string;
  title: string;
  description: string;
  model: string;
  region: { name: string; bbox: Bbox };
  initTime: string;
  validFrom: string;
  validTo: string;
  members: number;
  leadHours: number;
  variables: { name: string; min: number | null; mean: number | null; max: number | null }[];
  files: { url: string; format: "tar"; sha256: string }[];
  license: string;
  institution: string;
  contact: { name: string; email: string };
  provenance: { hub: { name: string; url: string }; project: { name: string; url: string }; note: string };
  created: string;
};

/**
 * What a finished forecast looks like to the research data archive (GDEX): model output with its provenance, never mixed up with
 * station observations. A forecast can only be packaged when it is done, has an https download address, and its summary carries the
 * file's checksum, so the archive can verify what it downloads.
 */
export function buildForecastManifest(i: {
  jobId: string;
  project: { name: string; url: string };
  hub: { name: string; url: string };
  regionName: string;
  bbox: Bbox;
  initTime: string;
  leadHours: number;
  members: number;
  summary: JobSummary | null;
  resultUrl: string | null;
  license: string;
  institution: string;
  contact: { name: string; email: string };
  now?: Date;
}): { ok: true; manifest: ForecastManifest } | { ok: false; error: string } {
  if (!i.summary) return { ok: false, error: "This forecast has no summary yet." };
  const url = cleanResultUrl(i.resultUrl);
  if (!url) return { ok: false, error: "This forecast has no https download address." };
  if (!i.summary.sha256) return { ok: false, error: "The project did not send a checksum for the forecast file, so the archive could not verify it." };
  const init = new Date(i.initTime);
  if (!Number.isFinite(init.getTime())) return { ok: false, error: "The forecast has no valid start time." };
  const to = new Date(init.getTime() + i.leadHours * 3600_000);
  const day = init.toISOString().slice(0, 13).replace(/[-T]/g, "");
  return {
    ok: true,
    manifest: {
      protocol: "openiotwx-forecast-package/1",
      kind: "model-forecast",
      id: `credit-${day}-${i.jobId.slice(0, 8)}`,
      title: `CREDIT ensemble forecast for ${text(i.regionName, 80) || "a region"}, starting ${init.toISOString().slice(0, 16).replace("T", " ")} UTC`,
      description:
        `An ensemble of ${i.members} forecast members for ${i.leadHours} hours ahead, made with a frozen CREDIT model bundle by volunteer computers ` +
        `(inference only; the model was trained elsewhere) and checked by redundant copies of each work unit. Model output, not observations.`,
      model: "CREDIT",
      region: { name: text(i.regionName, 80), bbox: i.bbox },
      initTime: init.toISOString(),
      validFrom: init.toISOString(),
      validTo: to.toISOString(),
      members: i.members,
      leadHours: i.leadHours,
      variables: i.summary.variables.map((name) => ({ name, min: i.summary!.stats[name]?.min ?? null, mean: i.summary!.stats[name]?.mean ?? null, max: i.summary!.stats[name]?.max ?? null })),
      files: [{ url, format: "tar", sha256: i.summary.sha256 }],
      license: i.license,
      institution: i.institution,
      contact: i.contact,
      provenance: { hub: i.hub, project: i.project, note: i.summary.notes },
      created: (i.now ?? new Date()).toISOString(),
    },
  };
}
