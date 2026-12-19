/** Federation data access (server-only): linked hubs, compute projects, forecast jobs, volunteers. */
import { createHash, randomBytes } from "node:crypto";
import { getSql } from "@/lib/db";
import { safeFetch } from "./chords-remote.server";
import { audit, stationSeries } from "./service.server";
import { getSettings } from "@/lib/gdex/gdex.server";
import {
  LEAD_CHOICES,
  MAX_ACTIVE_JOBS_PER_USER,
  PEER_RANGES,
  buildForecastManifest,
  canMove,
  checkBbox,
  checkSummary,
  cleanHubUrl,
  cleanResultUrl,
  cleanValues,
  parseHubDocument,
  parsePeerSeries,
  type ForecastManifest,
  type PeerRange,
  type PeerSeries,
  type PeerValues,
  type Bbox,
  type JobStatus,
  type JobSummary,
  type PeerStation,
} from "./federation";

const hash = (t: string) => createHash("sha256").update(t).digest("hex");
const allowHttp = () => process.env.CHORDS_ALLOW_PRIVATE === "1"; // the same switch as for portals: development and tests only

// ── this hub ─────────────────────────────────────────────────────────────────

/** What this hub tells other hubs: its name and the stations it already shows to everyone. Nothing private is in it. */
export async function ownHubDocument(origin: string) {
  const sql = await getSql();
  const rows = await sql<{ name: string; slug: string; latitude: number | null; longitude: number | null; last_seen_at: string | null; last_values: Record<string, { v: number }> | null; ncar_withheld: string[] | null }>`
    select name, slug, latitude, longitude, last_seen_at, last_values, ncar_withheld from stations
    where is_public and status = 'active' and latitude is not null and longitude is not null order by created_at limit 500`;
  return {
    protocol: "openiotwx-federation/1",
    name: (process.env.HUB_NAME ?? "").trim().slice(0, 80) || "OpenIoTwx",
    region: (process.env.HUB_REGION ?? "").trim().slice(0, 80),
    url: origin,
    // The latest reading of each variable the owner shares with the network (what the public station page already shows). Only readings from
    // the last day count, so a station that went quiet does not keep showing old numbers as if they were now.
    stations: rows.map((r) => ({ name: r.name, slug: r.slug, lat: r.latitude, lon: r.longitude, lastSeen: r.last_seen_at, values: sharedValues(r.last_values, r.ncar_withheld, r.last_seen_at) })),
  };
}

/** The numbers a public station shares: not the ones its owner withheld, not older than a day. */
export function sharedValues(last: Record<string, { v: number; t?: string }> | null, withheld: string[] | null, seen: string | null, now = Date.now()): PeerValues {
  if (!last || !seen || now - new Date(seen).getTime() > 24 * 3600_000) return {};
  const hidden = new Set(withheld ?? []);
  return cleanValues(Object.fromEntries(Object.entries(last).filter(([k]) => !hidden.has(k)).map(([k, x]) => [k, x?.v])));
}

/** A public station's recent series, for a linked hub that wants to show a chart. Only public, active stations and only shared variables. */
export async function ownStationSeries(slug: string, metric: string, range: PeerRange): Promise<PeerSeries & { protocol: "openiotwx-federation/1" } | null> {
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug) || !/^[A-Za-z0-9_.:-]{1,40}$/.test(metric) || !(PEER_RANGES as readonly string[]).includes(range)) return null;
  const sql = await getSql();
  const rows = await sql<{ id: string; name: string; last_values: Record<string, unknown> | null; ncar_withheld: string[] | null }>`
    select id, name, last_values, ncar_withheld from stations where slug = ${slug} and is_public and status = 'active'`;
  const s = rows[0];
  if (!s || !s.last_values || !(metric in s.last_values) || (s.ncar_withheld ?? []).includes(metric)) return null;
  const points = (await stationSeries(s.id, metric, range)).slice(-400);
  return { protocol: "openiotwx-federation/1", station: s.name, metric, range, points: points.map((p) => ({ t: p.t, avg: p.avg, min: p.min, max: p.max })) };
}

// ── linked hubs ──────────────────────────────────────────────────────────────

async function fetchPeer(url: string) {
  const res = await safeFetch(`${url}/api/federation/hub`);
  if (res.status !== 200) throw new Error(`The hub answered ${res.status}`);
  let json: unknown;
  try {
    json = JSON.parse(res.text);
  } catch {
    throw new Error("The hub did not answer with JSON");
  }
  const doc = parseHubDocument(json, url);
  if (!doc) throw new Error("That is not an OpenIoTwx hub (or it speaks a different version)");
  return doc;
}

export async function refreshPeer(id: string) {
  const sql = await getSql();
  const p = await sql<{ url: string }>`select url from hub_peers where id = ${id}`;
  if (!p[0]) return;
  try {
    const doc = await fetchPeer(p[0].url);
    await sql`update hub_peers set name = ${doc.name}, region = ${doc.region}, ok = true, error = '', checked_at = now(), station_count = ${doc.stations.length}, stations = ${JSON.stringify(doc.stations)}::jsonb where id = ${id}`;
  } catch (e) {
    await sql`update hub_peers set ok = false, error = ${(e instanceof Error ? e.message : "failed").slice(0, 200)}, checked_at = now() where id = ${id}`;
  }
}

export async function addPeer(adminId: string, rawUrl: string) {
  const url = cleanHubUrl(rawUrl, allowHttp());
  if (!url) throw new Error("Give the hub's web address, starting with https://");
  const sql = await getSql();
  const rows = await sql<{ id: string }>`insert into hub_peers (url, added_by) values (${url}, ${adminId}) on conflict (url) do nothing returning id`;
  if (!rows[0]) throw new Error("That hub is already linked.");
  await refreshPeer(rows[0].id);
  const r = await sql<{ ok: boolean | null; error: string }>`select ok, error from hub_peers where id = ${rows[0].id}`;
  if (!r[0]?.ok) {
    // A hub that cannot be read is not kept: nothing half-linked stays in the list.
    await sql`delete from hub_peers where id = ${rows[0].id}`;
    throw new Error(r[0]?.error || "Could not read that hub");
  }
  await audit(adminId, "federation.peer.add", url);
  return rows[0].id;
}

export async function removePeer(adminId: string, id: string) {
  const sql = await getSql();
  await sql`delete from hub_peers where id = ${id}`;
  await audit(adminId, "federation.peer.remove", id);
}

let refreshing = false;
async function refreshStalePeers() {
  if (refreshing) return;
  refreshing = true;
  try {
    const sql = await getSql();
    const due = await sql<{ id: string }>`select id from hub_peers where status = 'linked' and (checked_at is null or checked_at < now() - interval '1 hour') limit 20`;
    for (const d of due) await refreshPeer(d.id);
  } finally {
    refreshing = false;
  }
}

/** The stations of linked hubs that answered their last check, with their shared latest readings, for the map. */
export async function linkedStations() {
  const sql = await getSql();
  const peers = await sql<{ id: string; url: string; name: string; stations: PeerStation[] }>`
    select id, url, name, stations from hub_peers where status = 'linked' and ok order by added_at`;
  return peers.flatMap((p) => (p.stations ?? []).slice(0, 500).map((s) => ({ hubId: p.id, hub: p.name, hubUrl: p.url, name: s.name, slug: s.slug, lat: s.lat, lon: s.lon, lastSeen: s.lastSeen, url: s.url, values: s.values ?? {} }))).slice(0, 1500);
}

/** One linked station through this site: its shared latest readings (from the last check) and a short series read live from its own hub. */
export async function linkedStationView(hubId: string, slug: string, metric: string | undefined, range: PeerRange) {
  const sql = await getSql();
  const rows = await sql<{ url: string; name: string; stations: PeerStation[] }>`select url, name, stations from hub_peers where id = ${hubId} and status = 'linked' and ok`;
  const peer = rows[0];
  const station = peer?.stations?.find((s) => s.slug === slug);
  if (!peer || !station) return null;
  const values = station.values ?? {};
  const names = Object.keys(values);
  const pick = metric && names.includes(metric) ? metric : names[0];
  let series: PeerSeries | null = null;
  let error = "";
  if (pick) {
    try {
      const res = await safeFetch(`${peer.url}/api/federation/stations/${slug}/series?metric=${encodeURIComponent(pick)}&range=${range}`);
      if (res.status !== 200) throw new Error(`The hub answered ${res.status}`);
      series = parsePeerSeries(JSON.parse(res.text));
      if (!series) throw new Error("The hub's answer was not understood");
    } catch (e) {
      error = e instanceof Error ? e.message.slice(0, 160) : "Could not read the series";
    }
  }
  return { hub: { id: hubId, name: peer.name, url: peer.url }, station: { name: station.name, slug, lat: station.lat, lon: station.lon, lastSeen: station.lastSeen, url: station.url, values }, metric: pick ?? null, range, series, error };
}

// ── projects ─────────────────────────────────────────────────────────────────

type ProjectRow = { id: string; name: string; kind: string; url: string; region: string; description: string; status: string; last_polled_at: string | null; volunteers: number };

export async function listProjects(publicOnly: boolean): Promise<ProjectRow[]> {
  const sql = await getSql();
  return publicOnly
    ? sql<ProjectRow>`
        select p.id, p.name, p.kind, p.url, p.region, p.description, p.status, p.last_polled_at, (select count(*)::int from volunteer_nodes v where v.project_id = p.id) as volunteers
        from compute_projects p where p.status = 'active' order by p.created_at`
    : sql<ProjectRow>`
        select p.id, p.name, p.kind, p.url, p.region, p.description, p.status, p.last_polled_at, (select count(*)::int from volunteer_nodes v where v.project_id = p.id) as volunteers
        from compute_projects p order by p.created_at`;
}

/** Register a project. Its token is returned once; only a hash is kept, so a lost token means a new one (rotateProjectToken). */
export async function createProject(adminId: string, input: { name: string; kind: "credit-boinc" | "boinc-central"; url: string; region: string; description: string }) {
  const url = cleanHubUrl(input.url, allowHttp());
  if (!url) throw new Error("Give the project server's web address, starting with https://");
  const token = `fedp_${randomBytes(24).toString("base64url")}`;
  const sql = await getSql();
  const rows = await sql<{ id: string }>`
    insert into compute_projects (name, kind, url, region, description, token_hash, created_by)
    values (${input.name}, ${input.kind}, ${url}, ${input.region}, ${input.description}, ${hash(token)}, ${adminId}) returning id`;
  await audit(adminId, "federation.project.add", rows[0].id);
  return { id: rows[0].id, token };
}

export async function rotateProjectToken(adminId: string, id: string) {
  const token = `fedp_${randomBytes(24).toString("base64url")}`;
  const sql = await getSql();
  const rows = await sql<{ id: string }>`update compute_projects set token_hash = ${hash(token)} where id = ${id} returning id`;
  if (!rows[0]) throw new Error("Project not found");
  await audit(adminId, "federation.project.token", id);
  return token;
}

export async function setProjectStatus(adminId: string, id: string, status: "active" | "paused") {
  const sql = await getSql();
  await sql`update compute_projects set status = ${status} where id = ${id}`;
  await audit(adminId, "federation.project.status", id, { status });
}

export async function deleteProject(adminId: string, id: string) {
  const sql = await getSql();
  await sql`delete from compute_projects where id = ${id}`;
  await audit(adminId, "federation.project.delete", id);
}

// ── overview (public) ────────────────────────────────────────────────────────

export async function overview(origin: string) {
  const sql = await getSql();
  void refreshStalePeers().catch(() => undefined);
  const peers = await sql<{ id: string; url: string; name: string; region: string; status: string; checked_at: string | null; ok: boolean | null; error: string; station_count: number; stations: PeerStation[] }>`
    select id, url, name, region, status, checked_at, ok, error, station_count, stations from hub_peers order by added_at`;
  const own = await ownHubDocument(origin);
  return {
    hub: { name: own.name, region: own.region, url: origin, stationCount: own.stations.length },
    peers: peers.map((p) => ({ id: p.id, url: p.url, name: p.name, region: p.region, status: p.status, checkedAt: p.checked_at, ok: p.ok, error: p.error, stationCount: p.station_count })),
    // The stations of linked hubs, each with a link back to where it lives. Only hubs that answered the last check are shown.
    stations: peers.filter((p) => p.status === "linked" && p.ok).flatMap((p) => (p.stations ?? []).slice(0, 200).map((s) => ({ ...s, values: s.values ?? {}, hub: p.name, hubUrl: p.url, hubId: p.id }))).slice(0, 500),
    projects: (await listProjects(true)).map((p) => ({ id: p.id, name: p.name, kind: p.kind, url: p.url, region: p.region, description: p.description, volunteers: p.volunteers, lastPolledAt: p.last_polled_at })),
  };
}

// ── forecast jobs (people) ───────────────────────────────────────────────────

export type JobRow = { id: string; project: string; regionName: string; bbox: Bbox; initTime: string; leadHours: number; members: number; status: JobStatus; progress: number; summary: JobSummary | null; resultUrl: string | null; error: string; createdAt: string };

export async function requestJob(userId: string, input: { projectId: string; regionName: string; bbox: unknown; leadHours: number; members: number }) {
  const box = checkBbox(input.bbox);
  if (!box.ok) throw new Error(box.error);
  if (!(LEAD_CHOICES as readonly number[]).includes(input.leadHours)) throw new Error("Choose one of the forecast lengths on the list.");
  const sql = await getSql();
  const p = await sql<{ id: string; status: string }>`select id, status from compute_projects where id = ${input.projectId}`;
  if (!p[0] || p[0].status !== "active") throw new Error("That project is not taking requests right now.");
  const active = await sql<{ n: string }>`select count(*)::text as n from forecast_jobs where requested_by = ${userId} and status in ('queued', 'claimed', 'running', 'validating')`;
  if (Number(active[0]?.n ?? 0) >= MAX_ACTIVE_JOBS_PER_USER) throw new Error(`You already have ${MAX_ACTIVE_JOBS_PER_USER} forecasts waiting or running. Wait for one to finish.`);
  // The forecast starts from the most recent 6-hourly analysis time, as CREDIT does.
  const now = new Date();
  const init = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), Math.floor(now.getUTCHours() / 6) * 6));
  const rows = await sql<{ id: string }>`
    insert into forecast_jobs (project_id, requested_by, region_name, bbox, init_time, lead_hours, members)
    values (${input.projectId}, ${userId}, ${input.regionName}, ${JSON.stringify(box.bbox)}::jsonb, ${init.toISOString()}, ${input.leadHours}, ${input.members}) returning id`;
  await audit(userId, "federation.job.request", rows[0].id);
  return rows[0].id;
}

export async function myJobs(userId: string): Promise<JobRow[]> {
  const sql = await getSql();
  const rows = await sql<{ id: string; project: string; region_name: string; bbox: unknown; init_time: string; lead_hours: number; members: number; status: JobStatus; progress: number; summary: unknown; result_url: string | null; error: string; created_at: string }>`
    select j.id, p.name as project, j.region_name, j.bbox, j.init_time, j.lead_hours, j.members, j.status, j.progress, j.summary, j.result_url, j.error, j.created_at
    from forecast_jobs j join compute_projects p on p.id = j.project_id where j.requested_by = ${userId} order by j.created_at desc limit 30`;
  return rows.map((r) => ({ id: r.id, project: r.project, regionName: r.region_name, bbox: r.bbox as Bbox, initTime: r.init_time, leadHours: r.lead_hours, members: r.members, status: r.status, progress: r.progress, summary: r.summary as JobSummary | null, resultUrl: r.result_url, error: r.error, createdAt: r.created_at }));
}

export async function cancelJob(userId: string, id: string) {
  const sql = await getSql();
  const rows = await sql<{ id: string }>`update forecast_jobs set status = 'cancelled', updated_at = now() where id = ${id} and requested_by = ${userId} and status = 'queued' returning id`;
  if (!rows[0]) throw new Error("Only a forecast that has not been picked up yet can be cancelled.");
}

// ── volunteers ───────────────────────────────────────────────────────────────

export async function joinProject(userId: string, projectId: string, label: string) {
  const sql = await getSql();
  const p = await sql<{ name: string; url: string; kind: string }>`select name, url, kind from compute_projects where id = ${projectId} and status = 'active'`;
  if (!p[0]) throw new Error("That project is not taking volunteers right now.");
  const n = await sql<{ n: string }>`select count(*)::text as n from volunteer_nodes where user_id = ${userId}`;
  if (Number(n[0]?.n ?? 0) >= 20) throw new Error("That is the most computers one person can list.");
  await sql`insert into volunteer_nodes (user_id, project_id, label) values (${userId}, ${projectId}, ${label}) on conflict do nothing`;
  return { name: p[0].name, url: p[0].url, kind: p[0].kind };
}

export async function myVolunteering(userId: string) {
  const sql = await getSql();
  return sql<{ id: string; project: string; label: string; joined_at: string }>`
    select v.id, p.name as project, v.label, v.joined_at from volunteer_nodes v join compute_projects p on p.id = v.project_id where v.user_id = ${userId} order by v.joined_at desc`;
}

export async function leaveProject(userId: string, id: string) {
  const sql = await getSql();
  await sql`delete from volunteer_nodes where id = ${id} and user_id = ${userId}`;
}

// ── the project side (authenticated by token) ────────────────────────────────

export async function projectForToken(token: string | null) {
  if (!token || !/^fedp_[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const sql = await getSql();
  const rows = await sql<{ id: string; name: string }>`update compute_projects set last_polled_at = now() where token_hash = ${hash(token)} and status = 'active' returning id, name`;
  return rows[0] ?? null;
}

/** Give the project its oldest waiting job. The update decides who wins, so two pollers never get the same one. */
export async function claimNextJob(projectId: string, hubUrl: string) {
  const sql = await getSql();
  const rows = await sql<{ id: string; bbox: unknown; region_name: string; init_time: string; lead_hours: number; members: number }>`
    update forecast_jobs set status = 'claimed', claimed_at = now(), updated_at = now()
    where id = (select id from forecast_jobs where project_id = ${projectId} and status = 'queued' order by created_at limit 1 for update skip locked)
    returning id, bbox, region_name, init_time, lead_hours, members`;
  const j = rows[0];
  if (!j) return null;
  return { id: j.id, hub: hubUrl, model: "credit", region: { name: j.region_name, ...(j.bbox as object) }, initTime: j.init_time, leadHours: j.lead_hours, members: j.members };
}

export async function reportJob(projectId: string, jobId: string, body: unknown) {
  const b = (body ?? {}) as Record<string, unknown>;
  const to = b.status as JobStatus;
  if (!["running", "validating", "done", "failed"].includes(to)) throw new Error("status must be running, validating, done or failed");
  const sql = await getSql();
  const cur = await sql<{ status: JobStatus }>`select status from forecast_jobs where id = ${jobId} and project_id = ${projectId}`;
  if (!cur[0]) throw new Error("Unknown job");
  if (!canMove(cur[0].status, to)) throw new Error(`A job that is ${cur[0].status} cannot become ${to}.`);
  const progress = typeof b.progress === "number" && Number.isFinite(b.progress) ? Math.max(0, Math.min(100, Math.round(b.progress))) : null;
  if (to === "done") {
    const s = checkSummary(b.summary);
    if (!s.ok) throw new Error(s.error);
    const url = b.resultUrl === undefined ? null : cleanResultUrl(b.resultUrl);
    if (b.resultUrl !== undefined && !url) throw new Error("resultUrl must be an https address");
    await sql`update forecast_jobs set status = 'done', progress = 100, summary = ${JSON.stringify(s.summary)}::jsonb, result_url = ${url}, updated_at = now() where id = ${jobId}`;
    return;
  }
  // eslint-disable-next-line no-control-regex
  const error = to === "failed" ? String(b.error ?? "failed").replace(/[\u0000-\u001f]+/g, " ").slice(0, 300) : "";
  await sql`update forecast_jobs set status = ${to}, progress = greatest(progress, coalesce(${progress}, progress)), error = ${error}, updated_at = now() where id = ${jobId}`;
}

// ── forecasts for the research data archive (GDEX) ───────────────────────────

export type PackageRow = { jobId: string; regionName: string; project: string; initTime: string; leadHours: number; members: number; resultUrl: string | null; packaged: "none" | "ready" | "submitted" };

/** Finished forecasts, newest first, with whether each has been packaged for the archive. For administrators. */
export async function adminForecasts(): Promise<PackageRow[]> {
  const sql = await getSql();
  const rows = await sql<{ id: string; region_name: string; project: string; init_time: string; lead_hours: number; members: number; result_url: string | null; status: string | null }>`
    select j.id, j.region_name, p.name as project, j.init_time, j.lead_hours, j.members, j.result_url, k.status
    from forecast_jobs j join compute_projects p on p.id = j.project_id left join forecast_packages k on k.job_id = j.id
    where j.status = 'done' order by j.updated_at desc limit 50`;
  return rows.map((r) => ({ jobId: r.id, regionName: r.region_name, project: r.project, initTime: r.init_time, leadHours: r.lead_hours, members: r.members, resultUrl: r.result_url, packaged: r.status === "ready" ? "ready" : r.status === "submitted" ? "submitted" : "none" }));
}

/** Make (or rebuild) the archive manifest of a finished forecast. Refuses a forecast that could not be verified by the archive. */
export async function prepareForecastPackage(adminId: string, jobId: string, origin: string): Promise<ForecastManifest> {
  const sql = await getSql();
  const rows = await sql<{ id: string; status: string; region_name: string; bbox: Bbox; init_time: string; lead_hours: number; members: number; summary: JobSummary | null; result_url: string | null; pname: string; purl: string }>`
    select j.id, j.status, j.region_name, j.bbox, j.init_time, j.lead_hours, j.members, j.summary, j.result_url, p.name as pname, p.url as purl
    from forecast_jobs j join compute_projects p on p.id = j.project_id where j.id = ${jobId}`;
  const j = rows[0];
  if (!j) throw new Error("Forecast not found");
  if (j.status !== "done") throw new Error("Only a finished forecast can be packaged.");
  const settings = await getSettings();
  const built = buildForecastManifest({
    jobId: j.id,
    project: { name: j.pname, url: j.purl },
    hub: { name: (process.env.HUB_NAME ?? "").trim().slice(0, 80) || "OpenIoTwx", url: origin },
    regionName: j.region_name,
    bbox: j.bbox,
    initTime: new Date(j.init_time).toISOString(),
    leadHours: j.lead_hours,
    members: j.members,
    summary: j.summary,
    resultUrl: j.result_url,
    license: settings.license,
    institution: settings.institution,
    contact: { name: settings.contactName, email: settings.contactEmail },
  });
  if (!built.ok) throw new Error(built.error);
  await sql`
    insert into forecast_packages (job_id, manifest, created_by) values (${jobId}, ${JSON.stringify(built.manifest)}::jsonb, ${adminId})
    on conflict (job_id) do update set manifest = excluded.manifest, status = 'ready', submitted_at = null`;
  await audit(adminId, "federation.forecast.package", jobId);
  return built.manifest;
}

export async function getForecastPackage(jobId: string): Promise<ForecastManifest | null> {
  const sql = await getSql();
  const rows = await sql<{ manifest: ForecastManifest }>`select manifest from forecast_packages where job_id = ${jobId}`;
  return rows[0]?.manifest ?? null;
}

/** The administrator says the package was sent to GDEX (the archive's own intake is a web form: gdex.ucar.edu/resources/submit-data). */
export async function markForecastSubmitted(adminId: string, jobId: string) {
  const sql = await getSql();
  const rows = await sql<{ job_id: string }>`update forecast_packages set status = 'submitted', submitted_at = now() where job_id = ${jobId} returning job_id`;
  if (!rows[0]) throw new Error("Package the forecast first.");
  await audit(adminId, "federation.forecast.submitted", jobId);
}
