/**
 * The contract with the OpenIoTwx site (docs/FEDERATION.md section 2), re-implemented here so this folder stands alone.
 * checkSummary and cleanResultUrl mirror src/lib/platform/federation.ts exactly; test/contract.test.mjs pins the rules.
 */
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export const STATUS_NEXT = {
  queued: ["cancelled"],
  claimed: ["running", "failed"],
  running: ["validating", "failed", "done"],
  validating: ["done", "failed"],
  done: [],
  failed: [],
  cancelled: [],
};
/** The site lets a job move forward only: never backward, never out of a finished state, and not "running" to "running". */
export const canMove = (from, to) => (STATUS_NEXT[from] ?? []).includes(to);

export function checkSummary(input) {
  const s = input ?? {};
  const members = num(s.members);
  const leadHours = num(s.leadHours);
  if (members === null || !Number.isInteger(members) || members < 1 || members > 50) return { ok: false, error: "summary.members must be a whole number from 1 to 50." };
  if (leadHours === null || !Number.isInteger(leadHours) || leadHours < 6 || leadHours > 384) return { ok: false, error: "summary.leadHours must be a whole number from 6 to 384." };
  const vars = Array.isArray(s.variables) ? s.variables : [];
  if (!vars.length || vars.length > 40 || !vars.every((v) => typeof v === "string" && /^[a-z0-9_]{1,40}$/.test(v))) return { ok: false, error: "summary.variables must list 1 to 40 variable names (a-z, 0-9, _)." };
  const stats = {};
  const given = s.stats ?? {};
  for (const k of Object.keys(given)) {
    const st = given[k];
    const min = num(st?.min), max = num(st?.max), mean = num(st?.mean);
    if (!vars.includes(k) || min === null || max === null || mean === null || min > max || mean < min || mean > max) return { ok: false, error: `summary.stats.${k.slice(0, 40)} must have min <= mean <= max for a listed variable.` };
    stats[k] = { min, max, mean };
  }
  const sha = typeof s.sha256 === "string" ? s.sha256.toLowerCase() : null;
  if (sha !== null && !/^[0-9a-f]{64}$/.test(sha)) return { ok: false, error: "summary.sha256 must be 64 hex characters." };
  return { ok: true, summary: { members, leadHours, variables: vars, stats, sha256: sha, notes: typeof s.notes === "string" ? s.notes.slice(0, 500) : "" } };
}

/** Where a finished forecast can be downloaded from: an https address with no login. */
export function cleanResultUrl(raw) {
  if (typeof raw !== "string" || raw.length > 500) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}

/** What the hub hands out from GET /api/federation/jobs/next. Returns the cleaned job or a plain reason. */
export function checkJob(input) {
  const j = input ?? {};
  if (typeof j.id !== "string" || !/^[0-9a-f-]{36}$/.test(j.id)) return { ok: false, error: "job.id is not a job id" };
  const r = j.region ?? {};
  const [west, south, east, north] = [r.west, r.south, r.east, r.north].map(num);
  if ([west, south, east, north].some((v) => v === null) || !(west < east) || !(south < north)) return { ok: false, error: "job.region is not a valid box" };
  const t = Date.parse(j.initTime);
  if (!Number.isFinite(t)) return { ok: false, error: "job.initTime is not a time" };
  if (!Number.isInteger(j.leadHours) || j.leadHours < 6 || j.leadHours > 384 || j.leadHours % 6 !== 0) return { ok: false, error: "job.leadHours must be a multiple of 6 from 6 to 384" };
  if (!Number.isInteger(j.members) || j.members < 1 || j.members > 50) return { ok: false, error: "job.members must be 1 to 50" };
  return {
    ok: true,
    job: { id: j.id, hub: typeof j.hub === "string" ? j.hub : "", model: typeof j.model === "string" ? j.model : "credit", region: { name: typeof r.name === "string" ? r.name.slice(0, 80) : "", west, south, east, north }, initTime: new Date(t).toISOString(), leadHours: j.leadHours, members: j.members },
  };
}
