import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { getSql } from "@/lib/db";
import * as F from "@/lib/platform/federation.server";

// The compute project's bridge (infra/federation) against this site's REAL job rules: the same functions the /api/federation/jobs routes call.
// The stand-in model runs the whole pipeline on this machine: two copies of every work unit, compared, aggregated, published.
const spec = pathToFileURL(resolve(process.cwd(), "infra/federation/bridge/bridge.mjs")).href; // loaded by Node itself, not by the dev server
const { Bridge } = (await import(/* @vite-ignore */ spec)) as { Bridge: new (o: Record<string, unknown>) => { tick: () => Promise<boolean> } };

const sql = await getSql();
await sql`insert into profiles (user_id, email, name, role) values ('adm', 'adm@example.org', 'Admin', 'admin'), ('usr', 'usr@example.org', 'User', 'user') on conflict do nothing`;
const { id: projectId, token } = await F.createProject("adm", { name: "Local pilot", kind: "credit-boinc", url: "https://boinc.example.org", region: "CO", description: "test" });

const server = http.createServer(async (req, res) => {
  const send = (status: number, body?: unknown) => {
    res.statusCode = status;
    if (body === undefined) return res.end();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(body));
  };
  try {
    const auth = req.headers.authorization ?? "";
    const project = await F.projectForToken(auth.startsWith("Bearer ") ? auth.slice(7).trim() : null);
    if (!project) return send(401, { error: "Unknown or paused project token" });
    if (req.method === "GET" && req.url === "/api/federation/jobs/next") {
      const job = await F.claimNextJob(project.id, "https://hub.test");
      return job ? send(200, job) : send(204);
    }
    const m = req.method === "POST" && /^\/api\/federation\/jobs\/([0-9a-f-]{36})$/.exec(req.url ?? "");
    if (m) {
      let body = "";
      for await (const c of req) body += c;
      try {
        await F.reportJob(project.id, m[1], JSON.parse(body));
        return send(200, { ok: true });
      } catch (e) {
        return send(400, { error: e instanceof Error ? e.message : "bad" });
      }
    }
    send(404, { error: "no" });
  } catch (e) {
    send(500, { error: String(e) });
  }
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const port = (server.address() as { port: number }).port;
const dir = mkdtempSync(join(tmpdir(), "compute-smoke-"));

try {
  const box = { west: -108, south: 38, east: -104, north: 40 };
  const jobId = await F.requestJob("usr", { projectId, regionName: "Front Range", bbox: box, leadHours: 24, members: 4 });
  const bridge = new Bridge({ hubUrl: `http://127.0.0.1:${port}`, token, stateDir: join(dir, "state"), publishUrlBase: "https://files.example.org/forecasts", pollMs: 50, log: () => undefined });
  assert.equal(await bridge.tick(), true, "the bridge took the job");
  const done = (await F.myJobs("usr")).find((j) => j.id === jobId)!;
  assert.equal(done.status, "done", done.error);
  assert.equal(done.progress, 100);
  assert.equal(done.resultUrl, `https://files.example.org/forecasts/${jobId}/forecast.tar`);
  assert.equal(done.summary!.members, 4);
  assert.equal(done.summary!.leadHours, 24);
  assert.match(done.summary!.sha256 ?? "", /^[0-9a-f]{64}$/);
  assert.ok(done.summary!.variables.length >= 1);
  assert.equal(await bridge.tick(), false, "nothing left to do");

  // ...and the finished forecast can be packaged for the research archive.
  const man = await F.prepareForecastPackage("adm", jobId, "https://hub.test");
  assert.equal(man.files[0].sha256, done.summary!.sha256);
  assert.equal(man.members, 4);
  assert.match(man.description, /Model output, not observations/);
  console.log("compute smoke test OK");
} finally {
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
