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
    res.end(JSON.stringify({ protocol: "openiotwx-federation/1", name: "Test hub", region: "CO", stations: [{ name: "Boulder", slug: "boulder-1", lat: 40, lon: -105.2, lastSeen: null, url: "https://evil.example" }] }));
  } else { res.statusCode = 404; res.end("no"); }
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const port = (server.address() as { port: number }).port;

const peerId = await F.addPeer("adm", `http://127.0.0.1:${port}`);
const ov = await F.overview("https://hub.test");
assert.equal(ov.peers.length, 1); assert.equal(ov.peers[0].name, "Test hub"); assert.equal(ov.stations.length, 1);
assert.equal(ov.stations[0].url, `http://127.0.0.1:${port}/stations/boulder-1`, "link rebuilt from the peer's own origin");
await assert.rejects(F.addPeer("adm", `http://127.0.0.1:${port}`), /already linked/);
await assert.rejects(F.addPeer("adm", "https://nothing.invalid"), /./);
assert.equal((await F.overview("https://hub.test")).peers.length, 1, "an unreadable hub is not kept");
await F.removePeer("adm", peerId);
server.close();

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
console.log("federation smoke test OK");
