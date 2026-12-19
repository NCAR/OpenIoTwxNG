import assert from "node:assert/strict";
import http from "node:http";
import { getSql } from "@/lib/db";
import * as F from "@/lib/platform/federation.server";

process.env.CHORDS_ALLOW_PRIVATE = "1"; // lets the test hub run on this machine
const sql = await getSql();
await sql`insert into profiles (user_id, email, name, role) values ('adm', 'adm@example.org', 'Admin', 'admin'), ('usr', 'usr@example.org', 'User', 'user') on conflict do nothing`;

// A stand-in for another hub.
const server = http.createServer((req, res) => {
  if (req.url === "/api/federation/hub") {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ protocol: "openiotwx-federation/1", name: "Test hub", region: "CO", stations: [{ name: "Boulder", slug: "boulder-1", lat: 40, lon: -105.2, lastSeen: null, url: "https://evil.example", values: { t2m: 12.5, rh: 40 } }] }));
  } else if (req.url?.startsWith("/api/federation/stations/boulder-1/series")) {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ protocol: "openiotwx-federation/1", station: "Boulder", metric: "t2m", range: "24h", points: [{ t: "2026-01-01T00:00:00Z", avg: 12, min: 11, max: 13 }, { t: "2026-01-01T01:00:00Z", avg: 13, min: 12, max: 14 }] }));
  } else { res.statusCode = 404; res.end("no"); }
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const port = (server.address() as { port: number }).port;

const peerId = await F.addPeer("adm", `http://127.0.0.1:${port}`);
const ov = await F.overview("https://hub.test");
assert.equal(ov.peers.length, 1); assert.equal(ov.peers[0].name, "Test hub"); assert.equal(ov.stations.length, 1);
assert.equal(ov.stations[0].url, `http://127.0.0.1:${port}/stations/boulder-1`, "link rebuilt from the peer's own origin");
assert.deepEqual(ov.stations[0].values, { t2m: 12.5, rh: 40 }, "the peer's shared readings are kept");
const linkedList = await F.linkedStations();
assert.equal(linkedList.length, 1);
assert.equal(linkedList[0].hubId, peerId);
assert.equal(linkedList[0].hub, "Test hub");
assert.ok((await F.linkedStationView(peerId, "boulder-1", undefined, "24h"))!.metric, "a variable is picked when none is asked for");
const view = (await F.linkedStationView(peerId, "boulder-1", "t2m", "24h"))!;
assert.equal(view.metric, "t2m");
assert.equal(view.series!.points.length, 2, "the chart is read live from the peer");
assert.equal(view.error, "");
assert.equal(await F.linkedStationView(peerId, "nope", undefined, "24h"), null);
assert.equal(await F.linkedStationView("00000000-0000-0000-0000-000000000000", "boulder-1", undefined, "24h"), null);
await assert.rejects(F.addPeer("adm", `http://127.0.0.1:${port}`), /already linked/);
await assert.rejects(F.addPeer("adm", "https://nothing.invalid"), /./);
assert.equal((await F.overview("https://hub.test")).peers.length, 1, "an unreadable hub is not kept");
await F.removePeer("adm", peerId);
assert.equal((await F.linkedStations()).length, 0, "an unlinked hub's stations leave the map");
server.close();

// This hub shares readings too: public stations only, never what the owner withheld, never old numbers.
await sql`insert into stations (owner_id, slug, name, api_key_hash, api_key_hint, is_public, status, latitude, longitude, last_seen_at, last_values, ncar_withheld)
  values ('usr', 'shared-1', 'Shared', 'hs1', 'ks1', true, 'active', 40, -105, now(), '{"t2m":{"v":15.5,"t":"x"},"pm25":{"v":9,"t":"x"}}'::jsonb, array['pm25'])`;
await sql`insert into stations (owner_id, slug, name, api_key_hash, api_key_hint, is_public, status, latitude, longitude, last_seen_at, last_values)
  values ('usr', 'private-1', 'Private', 'hs2', 'ks2', false, 'active', 40, -105, now(), '{"t2m":{"v":1,"t":"x"}}'::jsonb)`;
const own = await F.ownHubDocument("https://hub.test");
const sharedMine = own.stations.find((x) => x.slug === "shared-1")!;
assert.deepEqual(sharedMine.values, { t2m: 15.5 }, "the withheld variable is not shared");
assert.equal(own.stations.some((x) => x.slug === "private-1"), false);
assert.deepEqual(F.sharedValues({ t2m: { v: 1 } }, [], new Date(Date.now() - 30 * 3600_000).toISOString()), {}, "a day-old station shares no numbers");
assert.equal((await F.ownStationSeries("shared-1", "t2m", "24h"))!.metric, "t2m");
assert.equal(await F.ownStationSeries("shared-1", "pm25", "24h"), null, "a withheld variable has no series");
assert.equal(await F.ownStationSeries("private-1", "t2m", "24h"), null, "a private station has no series");
assert.equal(await F.ownStationSeries("shared-1", "t2m", "1y" as "24h"), null, "only short ranges");
assert.equal(await F.ownStationSeries("../x", "t2m", "24h"), null);

assert.equal((await F.ownHubDocument("https://hub.test")).protocol, "openiotwx-federation/1");

const { id: projectId, token } = await F.createProject("adm", { name: "CREDIT Colorado", kind: "credit-boinc", url: "https://boinc.example.org", region: "CO", description: "test" });
assert.match(token, /^fedp_/);
assert.equal(await F.projectForToken("fedp_" + "x".repeat(32)), null);
assert.equal(await F.projectForToken(null), null);
assert.equal((await F.projectForToken(token))!.id, projectId);

const box = { west: -109, south: 37, east: -102, north: 41 };
await assert.rejects(F.requestJob("usr", { projectId, regionName: "Big", bbox: { west: -180, south: -60, east: 180, north: 60 }, leadHours: 168, members: 5 }), /too big/);
await assert.rejects(F.requestJob("usr", { projectId, regionName: "x", bbox: box, leadHours: 13, members: 5 }), /forecast lengths/);
const j1 = await F.requestJob("usr", { projectId, regionName: "Colorado", bbox: box, leadHours: 168, members: 10 });
await F.requestJob("usr", { projectId, regionName: "Colorado 2", bbox: box, leadHours: 72, members: 1 });
await F.requestJob("usr", { projectId, regionName: "Colorado 3", bbox: box, leadHours: 24, members: 1 });
await assert.rejects(F.requestJob("usr", { projectId, regionName: "Colorado 4", bbox: box, leadHours: 24, members: 1 }), /already have 3/);

const [a, b] = await Promise.all([F.claimNextJob(projectId, "https://hub.test"), F.claimNextJob(projectId, "https://hub.test")]);
assert.ok(a && b && a.id !== b.id, "two pollers never get the same job");
const job = [a, b].find((x) => x!.id === j1) ?? (await F.claimNextJob(projectId, "https://hub.test"))!;
assert.equal(job.id, j1);
await assert.rejects(F.reportJob(projectId, j1, { status: "done", summary: {} }), /cannot become done|summary/);
await F.reportJob(projectId, j1, { status: "running", progress: 40 });
await F.reportJob(projectId, j1, { status: "running", progress: 70 });
await F.reportJob(projectId, j1, { status: "running", progress: 20 }); // progress never goes backwards
assert.equal((await F.myJobs("usr")).find((m) => m.id === j1)!.progress, 70);
await assert.rejects(F.reportJob(projectId, j1, { status: "done", summary: { members: 0 } }), /summary\.members/);
await assert.rejects(F.reportJob(projectId, j1, { status: "done", summary: { members: 10, leadHours: 168, variables: ["t2m"] }, resultUrl: "http://x.org/f" }), /https/);
await F.reportJob(projectId, j1, { status: "done", resultUrl: "https://files.example.org/f.tar", summary: { members: 10, leadHours: 168, variables: ["t2m"], stats: { t2m: { min: -3, max: 31, mean: 14 } } } });
await assert.rejects(F.reportJob(projectId, j1, { status: "running" }), /cannot become/);
await assert.rejects(F.reportJob("00000000-0000-0000-0000-000000000000", j1, { status: "running" }), /Unknown job/);
const mine = await F.myJobs("usr");
assert.equal(mine.find((m) => m.id === j1)!.status, "done"); assert.equal(mine.find((m) => m.id === j1)!.progress, 100);
assert.equal((await F.myJobs("adm")).length, 0, "nobody sees another person's jobs");

const stillQueued = mine.find((m) => m.status === "claimed" || m.status === "queued");
if (stillQueued?.status === "queued") await F.cancelJob("usr", stillQueued.id);
await assert.rejects(F.cancelJob("usr", j1), /not been picked up/);

assert.equal((await F.joinProject("usr", projectId, "lab pc")).name, "CREDIT Colorado");
assert.equal((await F.myVolunteering("usr")).length, 1);
await F.setProjectStatus("adm", projectId, "paused");
assert.equal(await F.projectForToken(token), null, "a paused project's token stops working");
await assert.rejects(F.joinProject("usr", projectId, "x"), /not taking volunteers/);
const t2 = await F.rotateProjectToken("adm", projectId);
await F.setProjectStatus("adm", projectId, "active");
assert.equal(await F.projectForToken(token), null, "the old token stops working after a new one");
assert.ok(await F.projectForToken(t2));

// A finished forecast can be packaged for the research archive, once it can be verified.
await assert.rejects(F.prepareForecastPackage("adm", j1, "https://hub.test"), /checksum/, "the first job had no checksum");
const k = await F.requestJob("usr", { projectId, regionName: "Front Range", bbox: box, leadHours: 72, members: 4 }).catch(() => null);
const [other] = await sql<{ id: string }>`select id from forecast_jobs where requested_by = 'usr' and status = 'claimed' and id <> ${j1} limit 1`;
assert.ok(other, "a second claimed job exists");
await F.reportJob(projectId, other.id, { status: "running", progress: 50 });
await F.reportJob(projectId, other.id, { status: "done", resultUrl: "https://files.example.org/f2.tar", summary: { members: 1, leadHours: 24, variables: ["t2m"], stats: { t2m: { min: 1, max: 3, mean: 2 } }, sha256: "b".repeat(64), notes: "validated by 2 copies" } });
await assert.rejects(F.prepareForecastPackage("adm", "00000000-0000-0000-0000-000000000000", "https://hub.test"), /not found/);
const man = await F.prepareForecastPackage("adm", other.id, "https://hub.test");
assert.equal(man.files[0].sha256, "b".repeat(64));
assert.equal(man.provenance.project.name, "CREDIT Colorado");
assert.deepEqual((await F.getForecastPackage(other.id))!.id, man.id);
let list = await F.adminForecasts();
assert.equal(list.find((x) => x.jobId === other.id)!.packaged, "ready");
assert.equal(list.find((x) => x.jobId === j1)!.packaged, "none");
await assert.rejects(F.markForecastSubmitted("adm", j1), /Package the forecast first/);
await F.markForecastSubmitted("adm", other.id);
list = await F.adminForecasts();
assert.equal(list.find((x) => x.jobId === other.id)!.packaged, "submitted");
void k;
console.log("federation smoke test OK");
