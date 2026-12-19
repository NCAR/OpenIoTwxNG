import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminMiddleware, appUserMiddleware } from "./middleware";

const id = z.string().uuid();
const svc = async () => await import("./federation.server");

/** The origin this site is served from, from its configured address (never from anything the browser sends). */
async function siteOrigin(): Promise<string> {
  const set = (process.env.BETTER_AUTH_URL ?? "").trim().replace(/\/+$/, "");
  if (set) return set;
  const { getRequest } = await import("@tanstack/react-start/server");
  return new URL(getRequest().url).origin;
}

/** Everything the Federation page shows to anyone: this hub, linked hubs and their stations, and the compute projects taking part. */
export const federationOverview = createServerFn({ method: "GET" }).handler(async () => (await svc()).overview(await siteOrigin()));

/** Stations of linked hubs with their shared latest readings: the map's "Linked hubs" layer. */
export const linkedMap = createServerFn({ method: "GET" }).handler(async () => (await svc()).linkedStations());

/** One linked station through this site: shared readings, and a short series read live from its own hub. */
export const linkedStation = createServerFn({ method: "GET" })
  .validator(z.object({ hubId: id, slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/), metric: z.string().max(40).optional(), range: z.enum(["6h", "24h", "7d"]).default("24h") }))
  .handler(async ({ data }) => (await svc()).linkedStationView(data.hubId, data.slug, data.metric, data.range));

export const requestForecast = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(
    z.object({
      projectId: id,
      regionName: z.string().trim().min(1).max(80),
      bbox: z.object({ west: z.number(), south: z.number(), east: z.number(), north: z.number() }),
      leadHours: z.number().int(),
      members: z.number().int().min(1).max(50),
    }),
  )
  .handler(async ({ context, data }) => ({ id: await (await svc()).requestJob(context.profile.userId, data) }));

export const myForecastJobs = createServerFn({ method: "GET" })
  .middleware([appUserMiddleware])
  .handler(async ({ context }) => (await svc()).myJobs(context.profile.userId));

export const cancelForecastJob = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => {
    await (await svc()).cancelJob(context.profile.userId, data.id);
    return true;
  });

export const joinComputeProject = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ projectId: id, label: z.string().trim().max(60).default("") }))
  .handler(async ({ context, data }) => (await svc()).joinProject(context.profile.userId, data.projectId, data.label));

export const myVolunteerNodes = createServerFn({ method: "GET" })
  .middleware([appUserMiddleware])
  .handler(async ({ context }) => (await svc()).myVolunteering(context.profile.userId));

export const leaveComputeProject = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => {
    await (await svc()).leaveProject(context.profile.userId, data.id);
    return true;
  });

// ── administrators ───────────────────────────────────────────────────────────

export const adminLinkHub = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ url: z.string().trim().min(3).max(300) }))
  .handler(async ({ context, data }) => ({ id: await (await svc()).addPeer(context.profile.userId, data.url) }));

export const adminUnlinkHub = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => {
    await (await svc()).removePeer(context.profile.userId, data.id);
    return true;
  });

export const adminRefreshHub = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ data }) => {
    await (await svc()).refreshPeer(data.id);
    return true;
  });

export const adminProjects = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(async () => (await svc()).listProjects(false));

export const adminAddProject = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(
    z.object({
      name: z.string().trim().min(2).max(80),
      kind: z.enum(["credit-boinc", "boinc-central"]),
      url: z.string().trim().min(3).max(300),
      region: z.string().trim().max(80).default(""),
      description: z.string().trim().max(400).default(""),
    }),
  )
  .handler(async ({ context, data }) => (await svc()).createProject(context.profile.userId, data));

export const adminProjectToken = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => ({ token: await (await svc()).rotateProjectToken(context.profile.userId, data.id) }));

export const adminProjectStatus = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ id, status: z.enum(["active", "paused"]) }))
  .handler(async ({ context, data }) => {
    await (await svc()).setProjectStatus(context.profile.userId, data.id, data.status);
    return true;
  });

export const adminDeleteProject = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => {
    await (await svc()).deleteProject(context.profile.userId, data.id);
    return true;
  });

// ── forecasts for the research data archive (GDEX), administrators ──────────

export const adminForecasts = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(async () => (await svc()).adminForecasts());

export const adminPackageForecast = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => (await svc()).prepareForecastPackage(context.profile.userId, data.id, await siteOrigin()));

export const adminForecastPackage = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ data }) => (await svc()).getForecastPackage(data.id));

export const adminForecastSubmitted = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => {
    await (await svc()).markForecastSubmitted(context.profile.userId, data.id);
    return true;
  });
