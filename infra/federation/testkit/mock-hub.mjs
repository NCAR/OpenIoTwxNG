/**
 * A stand-in for the OpenIoTwx hub that speaks the documented contract (docs/FEDERATION.md section 2), with the site's rules:
 * token check, jobs/next claiming the oldest queued job (204 when none), status posts that only move forward ("running" to
 * "running" is refused unless allowProgress is set), a 64 KB body limit, and the summary and https result link checks.
 */
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { canMove, checkSummary, cleanResultUrl } from "../lib/contract.mjs";

export const TOKEN = "fedp_testtoken_0123456789abcdef";

export function makeJob(over = {}) {
  return {
    id: randomUUID(),
    region: { name: "Colorado front range", west: -109, south: 37, east: -102, north: 41 },
    initTime: "2026-12-18T00:00:00.000Z",
    leadHours: 48,
    members: 7,
    ...over,
  };
}

export async function startMockHub({ jobs = [], allowProgress = false, token = TOKEN } = {}) {
  const state = {
    jobs: new Map(jobs.map((j) => [j.id, { ...j, status: "queued", progress: 0, summary: null, resultUrl: null, error: "" }])),
    history: [], // every status the hub accepted, in order: { id, status, progress }
    requests: 0,
    failNext: 0, // answer the next N requests with 500
    allowProgress,
  };
  const server = createServer(async (req, res) => {
    state.requests += 1;
    const send = (code, body) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(body === undefined ? "" : JSON.stringify(body));
    };
    if (state.failNext > 0) {
      state.failNext -= 1;
      return send(500, { error: "Internal error" });
    }
    if ((req.headers.authorization ?? "") !== `Bearer ${token}`) return send(401, { error: "Unknown or paused project token" });
    const url = new URL(req.url, "http://x");
    if (req.method === "GET" && url.pathname === "/api/federation/jobs/next") {
      const next = [...state.jobs.values()].find((j) => j.status === "queued");
      if (!next) return send(204);
      next.status = "claimed";
      return send(200, { id: next.id, hub: `http://${req.headers.host}`, model: "credit", region: next.region, initTime: next.initTime, leadHours: next.leadHours, members: next.members });
    }
    const m = /^\/api\/federation\/jobs\/([0-9a-f-]{36})$/.exec(url.pathname);
    if (req.method === "POST" && m) {
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        size += c.length;
        chunks.push(c);
      }
      if (size > 64 * 1024) return send(413, { error: "Body too large" });
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return send(400, { error: "Body must be JSON" });
      }
      const job = state.jobs.get(m[1]);
      if (!job) return send(404, { error: "Unknown job" });
      const to = body.status;
      if (!["running", "validating", "done", "failed"].includes(to)) return send(400, { error: "status must be running, validating, done or failed" });
      const allowed = canMove(job.status, to) || (state.allowProgress && job.status === "running" && to === "running");
      if (!allowed) return send(400, { error: `A job that is ${job.status} cannot become ${to}.` });
      if (to === "done") {
        const s = checkSummary(body.summary);
        if (!s.ok) return send(400, { error: s.error });
        const u = body.resultUrl === undefined ? null : cleanResultUrl(body.resultUrl);
        if (body.resultUrl !== undefined && !u) return send(400, { error: "resultUrl must be an https address" });
        Object.assign(job, { status: "done", progress: 100, summary: s.summary, resultUrl: u });
      } else {
        job.status = to;
        if (typeof body.progress === "number") job.progress = Math.max(0, Math.min(100, Math.round(body.progress)));
        if (to === "failed") job.error = String(body.error ?? "failed").slice(0, 300);
      }
      state.history.push({ id: job.id, status: to, progress: body.progress ?? null });
      return send(200, { ok: true });
    }
    return send(404, { error: "Not found" });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, state, token, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}
