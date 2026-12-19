import { createFileRoute } from "@tanstack/react-router";

/**
 * GET /api/federation/stations/<slug>/series?metric=t2m&range=24h
 * A linked hub reads a short series of one public station's shared variable, to draw a chart. Open to anyone, like the station page itself:
 * public, active stations only; a variable the owner withheld is refused; ranges are 6h, 24h or 7d; at most 400 points.
 */
export const Route = createFileRoute("/api/federation/stations/$slug/series")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const url = new URL(request.url);
          const { ownStationSeries } = await import("@/lib/platform/federation.server");
          const out = await ownStationSeries(params.slug, url.searchParams.get("metric") ?? "", (url.searchParams.get("range") ?? "24h") as "24h");
          if (!out) return Response.json({ error: "Not found" }, { status: 404 });
          return Response.json(out, { headers: { "cache-control": "public, max-age=120" } });
        } catch (err) {
          console.error("[federation/series]", err);
          return Response.json({ error: "Internal error" }, { status: 500 });
        }
      },
    },
  },
});
