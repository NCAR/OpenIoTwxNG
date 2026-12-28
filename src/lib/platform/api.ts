import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminMiddleware, appUserMiddleware } from "./middleware";
import { RANGES, type Range } from "./metrics";

const id = z.string().uuid();
const range = z.enum(["6h", "24h", "7d", "30d", "1y"]);
const actor = (c: { profile: { userId: string; role: "user" | "admin" | "superadmin" } }) => ({
  userId: c.profile.userId,
  role: c.profile.role,
});

// ── me ───────────────────────────────────────────────────────────────────────

export const getMe = createServerFn({ method: "GET" })
  .middleware([appUserMiddleware])
  .handler(async ({ context }) => context.profile);

/** The person's choices about the optional emails (security emails are always sent). */
export const saveNotifyPrefs = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ team: z.boolean(), silent: z.boolean(), signin: z.boolean() }))
  .handler(async ({ context, data }) => (await import("./service.server")).setNotifyPrefs(context.profile.userId, data));

// ── plans ────────────────────────────────────────────────────────────────────

export const listPlans = createServerFn({ method: "GET" })
  .middleware([appUserMiddleware])
  .handler(async ({ context }) => (await import("./service.server")).listPlans(context.profile.userId));

export const loadPlan = createServerFn({ method: "GET" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => (await import("./service.server")).getPlan(context.profile.userId, data.id));

export const savePlan = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(
    z.object({
      id: id.optional(),
      name: z.string().trim().min(1).max(120),
      configId: z.string().max(8).nullable(),
      stationCount: z.number().int().min(1).max(1000),
      data: z.record(z.string(), z.unknown()),
    }),
  )
  .handler(async ({ context, data }) => (await import("./service.server")).savePlan(context.profile.userId, data));

/** Keep the person's progress along the road (the steps they ticked) with their saved plan. */
export const savePlanProgress = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id, roadmap: z.record(z.string().regex(/^[a-z]{2,20}$/), z.boolean()) }))
  .handler(async ({ context, data }) => {
    const ok = await (await import("./service.server")).savePlanProgress(context.profile.userId, data.id, data.roadmap);
    if (!ok) throw new Error("Plan not found");
    return true;
  });

/** Turn a saved plan's share link and QR code on or off. */
export const setPlanSharing = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id, enabled: z.boolean() }))
  .handler(async ({ context, data }) => {
    const enabled = await (await import("./service.server")).setPlanSharing(context.profile.userId, data.id, data.enabled);
    if (enabled === null) throw new Error("Plan not found");
    return enabled;
  });

/** A plan someone shared, by its short id. Open to anyone (no sign-in); a plan that is not shared looks the same as one that does not exist. */
export const getSharedPlan = createServerFn({ method: "GET" })
  .validator(z.object({ publicId: z.string().regex(/^[a-f0-9]{12}$/) }))
  .handler(async ({ data }) => (await import("./service.server")).getSharedPlan(data.publicId));

export const removePlan = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => {
    await (await import("./service.server")).deletePlan(context.profile.userId, data.id);
  });

// ── stations ─────────────────────────────────────────────────────────────────

export const listMyStations = createServerFn({ method: "GET" })
  .middleware([appUserMiddleware])
  .handler(async ({ context }) => (await import("./service.server")).listStations(context.profile.userId));

const newStation = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().max(500).optional(),
  planId: id.nullable().optional(),
  configId: z.string().max(8).nullable().optional(),
  link: z.string().max(16).nullable().optional(),
  expectedMetrics: z.array(z.string().max(40)).max(64).optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  elevation: z.number().min(-500).max(9000).nullable().optional(),
  ncarNetwork: z.boolean().optional(),
});

/** Returns each new station with its API key. The key is only ever shown here. */
export const createStations = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ stations: z.array(newStation).min(1).max(50) }))
  .handler(async ({ context, data }) => {
    const service = await import("./service.server");
    service.assertEmailConfirmed(context.profile);
    return service.createStations(context.profile.userId, data.stations);
  });

export const editStation = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(
    z.object({
      id,
      name: z.string().trim().min(1).max(80).optional(),
      description: z.string().max(500).optional(),
      isPublic: z.boolean().optional(),
      ncarNetwork: z.boolean().optional(),
      gatewayId: z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9_.:/-]{0,64}$/, "Letters, numbers and . _ : / - only")
        .nullable()
        .optional(),
      latitude: z.number().min(-90).max(90).nullable().optional(),
      longitude: z.number().min(-180).max(180).nullable().optional(),
      // Metres above sea level. The same range the device position packets are held to.
      elevation: z.number().min(-500).max(9000).nullable().optional(),
    }),
  )
  .handler(async ({ context, data }) => {
    const { id: stationId, ...patch } = data;
    // Owners never get to touch status / limits / ownership here, even if sent.
    try {
      await (await import("./service.server")).updateStation(actor(context), stationId, patch);
    } catch (e) {
      if (e instanceof Error && /stations_gateway_uq/.test(e.message)) throw new Error("Another station already uses that gateway id");
      throw e;
    }
  });

export const newKey = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => (await import("./service.server")).rotateKey(actor(context), data.id));

export const removeStation = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => {
    await (await import("./service.server")).deleteStation(actor(context), data.id);
  });

// ── station pages ────────────────────────────────────────────────────────────
// Public stations are readable signed-out, so these resolve the viewer softly.

async function softViewer() {
  const { getSessionUser } = await import("@/lib/auth/verify.server");
  const user = await getSessionUser().catch(() => null);
  if (!user) return null;
  const { ensureProfile } = await import("./service.server");
  const p = await ensureProfile(user.id).catch(() => null);
  return p && !p.suspended ? { userId: p.userId, role: p.role } : null;
}

export const publicStations = createServerFn({ method: "GET" }).handler(async () =>
  (await import("./service.server")).listPublicStations(),
);

export const stationView = createServerFn({ method: "GET" })
  .validator(z.object({ slug: z.string().min(1).max(80), range: range.optional(), metric: z.string().max(40).optional(), metrics: z.array(z.string().max(40)).max(8).optional(), share: z.string().max(64).optional() }))
  .handler(async ({ data }) => {
    const svc = await import("./service.server");
    const viewer = await softViewer();
    const found = await svc.getStationFor(data.slug, viewer, data.share);
    if (!found) return null;
    const owner = Boolean(viewer && (viewer.role !== "user" || viewer.userId === found.owner_id));
    const mate = Boolean(viewer && !owner && (await svc.isTeammateOfStation(found.id, viewer.userId)));
    const viaLink = svc.viaShareLinkOnly(found, viewer) && !mate;
    // The public sees what the owner has agreed to share with the network; the owner, a teammate, and someone they gave a link to see everything.
    const hidden = owner || viaLink || mate ? [] : found.ncar_withheld ?? [];
    const station = hidden.length
      ? { ...found, last_values: Object.fromEntries(Object.entries(found.last_values).filter(([k]) => !hidden.includes(k))), expected_metrics: found.expected_metrics.filter((m) => !hidden.includes(m)) }
      : found;
    const metrics = Object.keys(station.last_values);
    const metric = data.metric && metrics.includes(data.metric) ? data.metric : (metrics[0] ?? station.expected_metrics[0]);
    const r: Range = data.range ?? "24h";
    const series = metric ? await svc.stationSeries(station.id, metric, r) : [];
    // Several variables at once (for the overlay / side-by-side chart): only ones this reader may see.
    const { findMrtKey, findMrtInputs, MRT_AVG_KEY, MRT_WINDOW_MIN, averagedMrtLine, correctMrtForTime, daylightWeight, minuteGrid, mrtFloor, MRT_MIN_READINGS, mrtFromInputs, rollingMrtAverage } = await import("./mrt");
    const place = station.latitude != null && station.longitude != null ? { lat: station.latitude, lon: station.longitude } : null;
    // The minute-level table the averaged MRT is made from, for `minutes` minutes back (plus half the averaging window before it, so the first points are averaged on both sides).
    const minuteTable = async (minutes: number) => {
      const to = Date.now();
      const from = new Date(to - (minutes + MRT_WINDOW_MIN / 2 + 5) * 60_000);
      const [globe, air, wind] = inputs ? await Promise.all([inputs.globe, inputs.air, inputs.wind].map((k) => svc.stationMinuteSeries(station.id, k, from))) : [undefined, undefined, undefined];
      const stored = !inputs && mrtKey ? await svc.stationMinuteSeries(station.id, mrtKey, from) : undefined;
      return minuteGrid({ globe, air, wind, mrt: stored }, from.getTime(), to);
    };
    const mrtKey = findMrtKey(metrics);
    // The averaged MRT is worked out from the averaged globe, air and wind readings when the reader may see all three (see mrt.ts for why).
    const inputs = findMrtInputs(metrics);
    // The averaged MRT can be charted like a variable of its own, when the reader may see the MRT it comes from.
    const picked = (data.metrics ?? []).filter((m, i, a) => (metrics.includes(m) || (m === MRT_AVG_KEY && Boolean(mrtKey))) && a.indexOf(m) === i);
    const wanted = picked.length ? picked : metric ? [metric] : [];
    const multi: Record<string, Awaited<ReturnType<typeof svc.stationSeries>>> = {};
    await Promise.all(wanted.map(async (m) => { multi[m] = await svc.stationSeries(station.id, m === MRT_AVG_KEY && mrtKey ? mrtKey : m, r); }));
    if (mrtKey && multi[MRT_AVG_KEY]) {
      const hours = RANGES[r].hours;
      let line: typeof multi[string] = [];
      if (hours <= 48) {
        // Short ranges: minute by minute, lowest of +-2 minutes, 15-minute mean, then the time-of-day correction (see mrt.ts).
        const cutoff = Date.now() - hours * 3600_000;
        const pts = averagedMrtLine(await minuteTable(hours * 60), place).filter((p) => new Date(p.t).getTime() >= cutoff);
        const step = Math.max(1, Math.ceil(pts.length / 300));
        line = pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map((p) => ({ t: p.t, avg: p.avg, min: p.avg, max: p.avg }));
      } else if (inputs) {
        // Long ranges hold hourly means: the formula on those, corrected for the time of day, with no minute-level filter.
        const [globe, air, wind] = await Promise.all([inputs.globe, inputs.air, inputs.wind].map((k) => svc.stationSeries(station.id, k, r)));
        const airAt = new Map(air.map((p) => [p.t, +p.avg]));
        const globeAt = new Map(globe.map((p) => [p.t, +p.avg]));
        line = mrtFromInputs({ globe, air, wind }).map((p) => {
          let v = place ? correctMrtForTime(p.avg, airAt.get(p.t) ?? null, daylightWeight(new Date(p.t), place.lat, place.lon)) : p.avg;
          const gv = globeAt.get(p.t);
          const fl = gv !== undefined ? mrtFloor(gv, airAt.get(p.t) ?? null) : null;
          if (fl !== null) v = Math.max(v, fl);
          return { t: p.t, avg: v, min: v, max: v };
        });
      }
      // Nothing to work from: fall back to averaging the station's own MRT.
      multi[MRT_AVG_KEY] = line.length ? line : rollingMrtAverage(multi[MRT_AVG_KEY]);
    }
    const canEdit = owner;
    // The averaged MRT for the board, only if this reader may see the MRT variable at all.
    let mrt: import("./mrt").MrtAverage | null = null;
    if (mrtKey) {
      // The tile is the newest point of the same line the chart draws.
      const last = averagedMrtLine(await minuteTable(MRT_WINDOW_MIN), place).at(-1);
      if (last && Date.now() - new Date(last.t).getTime() <= 5 * 60_000 && last.n >= MRT_MIN_READINGS) {
        mrt = { key: mrtKey, avg: last.raw, n: last.n, calibrated: place ? last.avg : null };
      }
    }
    return { station, metric: metric ?? null, series, multi, canEdit, viaLink, mrt };
  });

/** What the owner agreed to share with NCAR and GDEX, which variables were shared or kept back, and when: the station's sharing record. */
export const getSharingRecord = createServerFn({ method: "GET" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => (await import("./service.server")).getSharingRecord({ userId: context.profile.userId, role: context.profile.role }, data.id));

/** Choose the variables that are NOT shared with NCAR or with GDEX. The change goes into the sharing record. */
export const setWithheldVariables = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id, program: z.enum(["ncar", "gdex"]), withheld: z.array(z.string().max(40)).max(200) }))
  .handler(async ({ context, data }) =>
    (await import("./service.server")).setWithheld({ userId: context.profile.userId, role: context.profile.role }, data.id, data.program, data.withheld),
  );

/** The owner's view-only link for a station: whether it is on, and its secret. */
export const getStationSharing = createServerFn({ method: "GET" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => (await import("./service.server")).getStationSharing({ userId: context.profile.userId, role: context.profile.role }, data.id));

/** Turn a station's view-only link on or off, or make a new one that replaces the old. */
export const setStationSharing = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id, enabled: z.boolean(), renew: z.boolean().optional() }))
  .handler(async ({ context, data }) =>
    (await import("./service.server")).setStationSharing({ userId: context.profile.userId, role: context.profile.role }, data.id, { enabled: data.enabled, renew: data.renew }),
  );

// ── admin ────────────────────────────────────────────────────────────────────

export const adminOverview = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(async () => (await import("./service.server")).adminOverview());

export const adminStations = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .validator(
    z.object({
      q: z.string().max(80).default(""),
      status: z.enum(["", "active", "disabled"]).default(""),
      offset: z.number().int().min(0).default(0),
    }),
  )
  .handler(async ({ data }) => (await import("./service.server")).adminStations(data.q, data.status, 50, data.offset));

export const adminEditStation = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(
    z.object({
      id,
      status: z.enum(["active", "disabled"]).optional(),
      rateLimitPerMin: z.number().int().min(1).max(100000).optional(),
      ownerId: z.string().max(100).optional(),
    }),
  )
  .handler(async ({ context, data }) => {
    const { id: stationId, ...patch } = data;
    await (await import("./service.server")).updateStation(actor(context), stationId, patch);
  });

export const adminUsers = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(async () => (await import("./service.server")).adminUsers());

export const adminUserDetail = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .validator(z.object({ userId: z.string().max(100) }))
  .handler(async ({ data }) => (await import("./service.server")).adminUserDetail(data.userId));

/** Suspend, restore, promote/demote (super-admin), sign out everywhere, reset password, delete. */
export const adminUserAction = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(
    z.object({
      userId: z.string().max(100),
      action: z.enum(["suspend", "restore", "make_admin", "remove_admin", "revoke_sessions", "reset_password", "reset_2fa", "delete"]),
    }),
  )
  .handler(async ({ context, data }) =>
    (await import("./service.server")).adminUserAction(actor(context), data.userId, data.action),
  );

// ── variables / parameters ───────────────────────────────────────────────────

export const listVariables = createServerFn({ method: "GET" })
  .middleware([appUserMiddleware])
  .handler(async () => (await import("./chords.server")).listVariables());

export const addVariable = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(
    z.object({
      shortname: z.string().trim().toLowerCase().min(1).max(40),
      name: z.string().trim().min(1).max(80),
      units: z.string().trim().max(20).default(""),
      category: z.string().trim().max(30).default("other"),
    }),
  )
  .handler(async ({ context, data }) => {
    await (await import("./chords.server")).addVariable(context.profile.userId, data);
  });

export const removeVariable = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ shortname: z.string().max(40) }))
  .handler(async ({ context, data }) => {
    await (await import("./chords.server")).deleteVariable(actor(context), data.shortname);
  });

/** Which variables a station reports, and whether to reject uploads outside that list. */
export const setStationParams = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id, metrics: z.array(z.string().max(40)).max(64), strict: z.boolean() }))
  .handler(async ({ context, data }) => {
    await (await import("./chords.server")).setStationParams(actor(context), data.id, data);
  });

// ── CHORDS import ────────────────────────────────────────────────────────────

export const chordsBrowse = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ portal: z.string().trim().min(3).max(300) }))
  .handler(async ({ data }) => (await import("./chords-remote.server")).browsePortal(data.portal));

export const chordsImport = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(
    z.object({
      portal: z.string().trim().min(3).max(300),
      instrumentId: z.number().int().positive(),
      name: z.string().trim().min(1).max(80),
      latitude: z.number().min(-90).max(90).nullable().optional(),
      longitude: z.number().min(-180).max(180).nullable().optional(),
      email: z.string().trim().max(200).optional(),
      apiKey: z.string().trim().max(200).optional(),
      everyMin: z.number().int().min(5).max(1440).optional(),
      isPublic: z.boolean().optional(),
    }),
  )
  .handler(async ({ context, data }) => {
    (await import("./service.server")).assertEmailConfirmed(context.profile);
    const r = await (await import("./chords.server")).importFromChords(context.profile.userId, data);
    return { slug: r.station.slug, rows: r.rows, warning: r.warning };
  });

export const chordsSyncNow = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => (await import("./chords.server")).syncNow(actor(context), data.id));

// ── network map + database console ──────────────────────────────────────────

export const mapData = createServerFn({ method: "GET" }).handler(async () => {
  const viewer = await softViewer();
  return (await import("./service.server")).mapStations(viewer);
});

/** Instruments on a CHORDS portal, for the map. Signed-out visitors may only read the listed public portals. */
export const chordsMap = createServerFn({ method: "GET" })
  .validator(z.object({ portal: z.string().trim().min(3).max(300) }))
  .handler(async ({ data }) => {
    const remote = await import("./chords-remote.server");
    const { PORTALS } = await import("./chords-portals");
    const portal = remote.normalizePortal(data.portal);
    if (!(await softViewer()) && !PORTALS.some((p) => remote.normalizePortal(p.url) === portal)) {
      throw new Error("Sign in to look at other portals");
    }
    return remote.mapPortal(portal);
  });

export const adminDatabase = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(async () => (await import("./service.server")).adminDatabase());

export const adminTableRows = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .validator(z.object({ table: z.string().max(40), offset: z.number().int().min(0).default(0) }))
  .handler(async ({ data }) => (await import("./service.server")).adminTableRows(data.table, 50, data.offset));
