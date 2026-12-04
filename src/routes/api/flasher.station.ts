import { createFileRoute } from "@tanstack/react-router";

/**
 * /api/flasher/station: what the browser flasher (a plain page of its own) uses to register a station before it flashes a board.
 *
 *   GET   -> { stations: [{ slug, name, seen }] }     the signed-in person's own stations that upload with a key
 *   POST  { name, latitude?, longitude?, elevation? } -> { slug, name, key }   registers a new station (with its place, if given) and returns its key (shown once)
 *   POST  { slug }  -> { slug, name, key }             makes a new key for one of their stations (the old key stops working)
 *   PATCH { slug, latitude, longitude, elevation? } -> { ok: true }   changes the place of one of their stations (the key is not touched)
 *
 * Needs the session cookie of the person (signed out: 401). Scripted cross-site requests are refused, like every other call that
 * reaches a person's data. The key is only ever in this response (and the page that asked); the site stores a hash.
 */
export const Route = createFileRoute("/api/flasher/station")({
  server: {
    handlers: {
      GET: async () => {
        const who = await caller();
        if (who instanceof Response) return who;
        const svc = await import("@/lib/platform/service.server");
        const rows = await svc.listStations(who.userId);
        return json({ stations: rows.filter((s) => s.source === "device").map((s) => ({ slug: s.slug, name: s.name, seen: Boolean(s.last_seen_at) })) });
      },
      PATCH: async ({ request }) => {
        const who = await caller();
        if (who instanceof Response) return who;
        const svc = await import("@/lib/platform/service.server");
        let body: { slug?: unknown; latitude?: unknown; longitude?: unknown; elevation?: unknown };
        try {
          body = (await request.json()) as typeof body;
        } catch {
          return json({ error: "Body must be JSON" }, 400);
        }
        const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
        const lat = num(body.latitude);
        const lon = num(body.longitude);
        const elev = num(body.elevation);
        if (typeof body.slug !== "string" || lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return json({ error: "Send the station and a latitude and longitude." }, 400);
        const mine = (await svc.listStations(who.userId)).find((s) => s.slug === body.slug && s.source === "device");
        if (!mine) return json({ error: "Station not found" }, 404);
        try {
          await svc.updateStation({ userId: who.userId, role: who.role }, mine.id, { latitude: lat, longitude: lon, ...(elev !== null && elev >= -500 && elev <= 9000 ? { elevation: elev } : {}) });
          return json({ ok: true });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : "Could not change the place" }, 400);
        }
      },
      POST: async ({ request }) => {
        const who = await caller();
        if (who instanceof Response) return who;
        const svc = await import("@/lib/platform/service.server");
        let body: { name?: unknown; slug?: unknown; latitude?: unknown; longitude?: unknown; elevation?: unknown };
        try {
          body = (await request.json()) as typeof body;
        } catch {
          return json({ error: "Body must be JSON" }, 400);
        }
        try {
          if (typeof body.slug === "string" && body.slug) {
            const mine = (await svc.listStations(who.userId)).find((s) => s.slug === body.slug && s.source === "device");
            if (!mine) return json({ error: "Station not found" }, 404);
            const key = await svc.rotateKey({ userId: who.userId, role: who.role }, mine.id);
            return json({ slug: mine.slug, name: mine.name, key });
          }
          const name = typeof body.name === "string" ? body.name.trim() : "";
          if (!name || name.length > 80) return json({ error: "Give the station a name (up to 80 characters)." }, 400);
          svc.assertEmailConfirmed(who);
          // The place is optional; a pair of coordinates is used only when both are real numbers in range.
          const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
          const lat = num(body.latitude);
          const lon = num(body.longitude);
          const elev = num(body.elevation);
          const placed = lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
          const [row] = await svc.createStations(who.userId, [
            { name, ...(placed ? { latitude: lat, longitude: lon } : {}), ...(placed && elev !== null && elev >= -500 && elev <= 9000 ? { elevation: elev } : {}) },
          ]);
          return json({ slug: row.station.slug, name: row.station.name, key: row.apiKey });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : "Could not set the station up" }, 400);
        }
      },
    },
  },
});

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

/** The signed-in, active person, or the response to send instead. */
async function caller() {
  const { assertSameSiteRequest } = await import("@/lib/auth/isolation.server");
  try {
    assertSameSiteRequest();
  } catch {
    return json({ error: "Forbidden: cross-site request blocked" }, 403);
  }
  const { getSessionUser } = await import("@/lib/auth/verify.server");
  const user = await getSessionUser().catch(() => null);
  if (!user) return json({ error: "Sign in first" }, 401);
  const { ensureProfile } = await import("@/lib/platform/service.server");
  const profile = await ensureProfile(user.id).catch(() => null);
  if (!profile) return json({ error: "Sign in first" }, 401);
  if (profile.suspended) return json({ error: "This account is suspended. Contact an administrator." }, 403);
  return profile;
}
