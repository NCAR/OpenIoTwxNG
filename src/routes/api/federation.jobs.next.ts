import { createFileRoute } from "@tanstack/react-router";

/**
 * GET /api/federation/jobs/next: a compute project asks for its next forecast job.
 *   Authorization: Bearer fedp_…   (the token made when the project was registered)
 * 200 with the job, or 204 when nothing is waiting. The job moves to "claimed" in the same step, so it is handed out once.
 */
export const Route = createFileRoute("/api/federation/jobs/next")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const svc = await import("@/lib/platform/federation.server");
          const auth = request.headers.get("authorization") ?? "";
          const project = await svc.projectForToken(auth.startsWith("Bearer ") ? auth.slice(7).trim() : null);
          if (!project) return Response.json({ error: "Unknown or paused project token" }, { status: 401 });
          const configured = (process.env.BETTER_AUTH_URL ?? "").trim().replace(/\/+$/, "");
          const job = await svc.claimNextJob(project.id, configured || new URL(request.url).origin);
          return job ? Response.json(job) : new Response(null, { status: 204 });
        } catch (err) {
          console.error("[federation/jobs/next]", err);
          return Response.json({ error: "Internal error" }, { status: 500 });
        }
      },
    },
  },
});
