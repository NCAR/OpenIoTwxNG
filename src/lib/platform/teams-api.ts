import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { appUserMiddleware } from "./middleware";

const id = z.string().uuid();
const teamName = z.string().trim().min(1).max(80);
const role = z.enum(["leader", "member"]);
const taskId = z.string().regex(/^[a-z0-9_-]{1,60}$/);
const svc = async () => await import("./teams.server");

export const listMyTeams = createServerFn({ method: "GET" })
  .middleware([appUserMiddleware])
  .handler(async ({ context }) => (await svc()).listTeams(context.profile.userId));

export const createMyTeam = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ name: teamName }))
  .handler(async ({ context, data }) => ({ id: await (await svc()).createTeam(context.profile.userId, data.name) }));

export const teamView = createServerFn({ method: "GET" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => (await svc()).getTeam(context.profile.userId, data.id));

export const renameMyTeam = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id, name: teamName }))
  .handler(async ({ context, data }) => {
    await (await svc()).renameTeam(context.profile.userId, data.id, data.name);
    return true;
  });

export const deleteMyTeam = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id }))
  .handler(async ({ context, data }) => {
    await (await svc()).deleteTeam(context.profile.userId, data.id);
    return true;
  });

export const updateTeamMember = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id, userId: z.string().min(1).max(200), role: role.optional(), skills: z.array(z.string().max(20)).max(10).optional() }))
  .handler(async ({ context, data }) => {
    await (await svc()).setMember(context.profile.userId, data.id, data.userId, { role: data.role, skills: data.skills });
    return true;
  });

export const removeTeamMember = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id, userId: z.string().min(1).max(200) }))
  .handler(async ({ context, data }) => {
    await (await svc()).removeMember(context.profile.userId, data.id, data.userId);
    return true;
  });

/**
 * Invite someone by email. The message goes out from the site's own address (the same mail server as the sign-up emails). With no mail
 * server, nothing is sent and the leader gets the link to pass on themselves. The link is built from the site's configured address, never
 * from anything the browser sends, so an invitation can only ever point at this site.
 */
export const inviteToTeam = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id, email: z.string().trim().min(3).max(254), role: role.default("member"), skills: z.array(z.string().max(20)).max(10).optional(), planId: id.nullable().optional() }))
  .handler(async ({ context, data }) => {
    const inv = await (await svc()).createInvite(context.profile.userId, data.id, { email: data.email, role: data.role, skills: data.skills, planId: data.planId ?? null });
    return sendInvite(inv, context.profile.name);
  });

/** Send the invitation again (new link, new 14 days, same role). Same result shape as inviteToTeam. */
export const resendTeamInvite = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id, inviteId: id }))
  .handler(async ({ context, data }) => {
    const inv = await (await svc()).resendInvite(context.profile.userId, data.id, data.inviteId);
    return sendInvite(inv, context.profile.name);
  });

async function sendInvite(inv: { id: string; email: string; token: string; teamName: string }, inviterName: string) {
  const { getRequest } = await import("@tanstack/react-start/server");
  let origin = (process.env.BETTER_AUTH_URL ?? "").trim().replace(/\/+$/, "");
  if (!origin) origin = new URL(getRequest().url).origin;
  const link = `${origin}/join/${inv.token}`;
  const { mailEnabled, deliver } = await import("@/lib/mail.server");
  let emailed = false;
  if (mailEnabled()) {
    const { teamInviteMail, cleanName } = await import("@/lib/auth/messages");
    const mail = teamInviteMail({ inviter: cleanName(inviterName), team: inv.teamName, url: link, days: 14 });
    emailed = (await deliver({ to: inv.email, ...mail })).ok;
  }
  return { inviteId: inv.id, email: inv.email, emailed, link: emailed ? null : link };
}

export const cancelTeamInvite = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ id, inviteId: id }))
  .handler(async ({ context, data }) => {
    await (await svc()).revokeInvite(context.profile.userId, data.id, data.inviteId);
    return true;
  });

/** What an invitation link is for. Needs no sign-in: it shows the team's name and a masked address, nothing else. */
export const peekInvite = createServerFn({ method: "GET" })
  .validator(z.object({ token: z.string().min(20).max(64) }))
  .handler(async ({ data }) => (await svc()).previewInvite(data.token));

export const joinWithInvite = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ token: z.string().min(20).max(64) }))
  .handler(async ({ context, data }) => (await svc()).acceptInvite(context.profile.userId, data.token));

export const loosePlans = createServerFn({ method: "GET" })
  .middleware([appUserMiddleware])
  .handler(async ({ context }) => (await svc()).myLoosePlans(context.profile.userId));

export const movePlanToTeam = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ planId: id, teamId: id.nullable() }))
  .handler(async ({ context, data }) => {
    await (await svc()).setPlanTeam(context.profile.userId, data.planId, data.teamId);
    return true;
  });

export const planBoard = createServerFn({ method: "GET" })
  .middleware([appUserMiddleware])
  .validator(z.object({ planId: id }))
  .handler(async ({ context, data }) => (await svc()).getBoard(context.profile.userId, data.planId));

export const assignPlanTask = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ planId: id, taskId, assignee: z.string().min(1).max(200).nullable() }))
  .handler(async ({ context, data }) => {
    await (await svc()).assignTask(context.profile.userId, data.planId, data.taskId, data.assignee);
    return true;
  });

export const claimPlanTask = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ planId: id, taskId }))
  .handler(async ({ context, data }) => {
    await (await svc()).claimTask(context.profile.userId, data.planId, data.taskId);
    return true;
  });

export const tickPlanTask = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ planId: id, taskId, done: z.boolean() }))
  .handler(async ({ context, data }) => {
    await (await svc()).setTaskDone(context.profile.userId, data.planId, data.taskId, data.done);
    return true;
  });

export const stationsToAdd = createServerFn({ method: "GET" })
  .middleware([appUserMiddleware])
  .validator(z.object({ teamId: id }))
  .handler(async ({ context, data }) => (await svc()).myStationsForTeam(context.profile.userId, data.teamId));

export const shareStationWithTeam = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ stationId: id, teamId: id.nullable() }))
  .handler(async ({ context, data }) => {
    await (await svc()).setStationTeam(context.profile.userId, data.stationId, data.teamId);
    return true;
  });

export const unshareStation = createServerFn({ method: "POST" })
  .middleware([appUserMiddleware])
  .validator(z.object({ teamId: id, stationId: id }))
  .handler(async ({ context, data }) => {
    await (await svc()).removeStationFromTeam(context.profile.userId, data.teamId, data.stationId);
    return true;
  });
