import { createFileRoute } from "@tanstack/react-router";

/**
 * GET /api/federation/hub: who this hub is and which stations it already shows to everyone. Other hubs read this to link to us.
 * Open to anyone, like the public station list it mirrors; it never contains anything private.
 */
export const Route = createFileRoute("/api/federation/hub")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { ownHubDocument } = await import("@/lib/platform/federation.server");
          const configured = (process.env.BETTER_AUTH_URL ?? "").trim().replace(/\/+$/, "");
          const doc = await ownHubDocument(configured || new URL(request.url).origin);
          return Response.json(doc, { headers: { "cache-control": "public, max-age=300" } });
        } catch (err) {
          console.error("[federation/hub]", err);
          return Response.json({ error: "Internal error" }, { status: 500 });
        }
      },
    },
  },
});
