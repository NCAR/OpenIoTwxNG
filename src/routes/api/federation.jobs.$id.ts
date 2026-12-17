import { createFileRoute } from "@tanstack/react-router";

const MAX_BODY = 64 * 1024;

/**
 * POST /api/federation/jobs/<id>: a project reports on a job it claimed.
 *   Authorization: Bearer fedp_…
 *   { "status": "running", "progress": 40 }
 *   { "status": "validating" }
 *   { "status": "done", "resultUrl": "https://…/forecast.tar", "summary": { members, leadHours, variables, stats, sha256 } }
 *   { "status": "failed", "error": "…" }
 * A job only moves forward, and "done" needs a summary that passes the checks in federation.ts.
 */
export const Route = createFileRoute("/api/federation/jobs/$id")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        try {
          const svc = await import("@/lib/platform/federation.server");
          const auth = request.headers.get("authorization") ?? "";
          const project = await svc.projectForToken(auth.startsWith("Bearer ") ? auth.slice(7).trim() : null);
          if (!project) return Response.json({ error: "Unknown or paused project token" }, { status: 401 });
          if (!/^[0-9a-f-]{36}$/.test(params.id)) return Response.json({ error: "Unknown job" }, { status: 404 });
          const raw = await request.text();
          if (raw.length > MAX_BODY) return Response.json({ error: "Body too large" }, { status: 413 });
          let body: unknown;
          try {
            body = JSON.parse(raw);
          } catch {
            return Response.json({ error: "Body must be JSON" }, { status: 400 });
          }
          await svc.reportJob(project.id, params.id, body);
          return Response.json({ ok: true });
        } catch (err) {
          // Messages from reportJob are about the caller's own request, so they are safe to return. Anything else is not.
          const known = err instanceof Error && /^(status must|Unknown job|A job that|summary\.|resultUrl)/.test(err.message);
          if (!known) console.error("[federation/jobs]", err);
          return Response.json({ error: known ? (err as Error).message : "Internal error" }, { status: known ? 400 : 500 });
        }
      },
    },
  },
});
