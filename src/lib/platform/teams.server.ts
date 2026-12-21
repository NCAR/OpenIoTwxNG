/** Teams data access (server-only). Called behind appUserMiddleware, which has already verified who is asking. */
import { createHash, randomBytes } from "node:crypto";
import { getSql } from "@/lib/db";
import { buildPlan, type Task } from "@/lib/wizard/plan";
import type { Answers } from "@/lib/wizard/types";
import { displayName, notifyUser, notifyUsers } from "@/lib/notify.server";
import { audit } from "./service.server";
import {
  INVITE_DAYS,
  MAX_MEMBERS,
  MAX_PENDING_INVITES,
  TASK_ID,
  canAssign,
  canClaim,
  canTick,
  cleanSkills,
  maskEmail,
  normalizeEmail,
  type TeamRole,
} from "./teams";

type Json = unknown;
type Sql = Awaited<ReturnType<typeof getSql>>;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

async function roleIn(sql: Sql, teamId: string, userId: string): Promise<TeamRole | null> {
  const rows = await sql<{ role: TeamRole }>`select role from team_members where team_id = ${teamId} and user_id = ${userId}`;
  return rows[0]?.role ?? null;
}

async function requireLeader(sql: Sql, teamId: string, userId: string) {
  const role = await roleIn(sql, teamId, userId);
  if (role !== "leader") throw new Error(role ? "Only a team leader can do that." : "Team not found");
}

// ── teams ────────────────────────────────────────────────────────────────────

export type TeamSummary = { id: string; name: string; role: TeamRole; members: number; plans: number };

/** The teams this person belongs to. Nobody gets one automatically: planning and stations work without any team. */
export async function listTeams(userId: string): Promise<TeamSummary[]> {
  const sql = await getSql();
  return sql<TeamSummary>`
    select t.id, t.name, m.role,
      (select count(*)::int from team_members x where x.team_id = t.id) as members,
      (select count(*)::int from plans p where p.team_id = t.id) as plans
    from teams t join team_members m on m.team_id = t.id and m.user_id = ${userId}
    order by t.created_at`;
}

export async function createTeam(userId: string, name: string) {
  const sql = await getSql();
  const mine = await sql<{ n: string }>`select count(*)::text as n from team_members where user_id = ${userId} and role = 'leader'`;
  if (Number(mine[0]?.n ?? 0) >= 20) throw new Error("That is the most teams one person can lead.");
  const t = await sql<{ id: string }>`insert into teams (name, created_by) values (${name}, ${userId}) returning id`;
  await sql`insert into team_members (team_id, user_id, role) values (${t[0].id}, ${userId}, 'leader')`;
  await audit(userId, "team.create", t[0].id);
  return t[0].id;
}

export async function renameTeam(userId: string, teamId: string, name: string) {
  const sql = await getSql();
  await requireLeader(sql, teamId, userId);
  await sql`update teams set name = ${name} where id = ${teamId}`;
}

export async function deleteTeam(userId: string, teamId: string) {
  const sql = await getSql();
  await requireLeader(sql, teamId, userId);
  // Whoever is in the team at this moment is told once it is gone (the person deleting it already knows).
  const t = await sql<{ name: string }>`select name from teams where id = ${teamId}`;
  const others = await sql<{ user_id: string }>`select user_id from team_members where team_id = ${teamId} and user_id <> ${userId}`;
  await sql`delete from teams where id = ${teamId}`;
  await audit(userId, "team.delete", teamId);
  if (others.length) void notifyUsers(others.map((o) => o.user_id), { kind: "team_deleted", team: t[0]?.name ?? "", by: await displayName(userId, "A team leader") });
}

export type Member = { userId: string; name: string; email: string | null; role: TeamRole; skills: string[]; you: boolean };
export type PendingInvite = { id: string; email: string; role: TeamRole; skills: string[]; expiresAt: string; expired: boolean };
export type TeamStation = { id: string; slug: string; name: string; ownerName: string; mine: boolean; isPublic: boolean; status: string; lastSeenAt: string | null; canRemove: boolean };
export type TeamPlan = { id: string; name: string; mine: boolean; updatedAt: string; tasks: number; done: number };

export async function getTeam(userId: string, teamId: string) {
  const sql = await getSql();
  const role = await roleIn(sql, teamId, userId);
  if (!role) return null;
  const t = await sql<{ id: string; name: string }>`select id, name from teams where id = ${teamId}`;
  if (!t[0]) return null;
  const rows = await sql<{ user_id: string; role: TeamRole; skills: string[]; name: string | null; email: string | null }>`
    select m.user_id, m.role, m.skills, p.name, p.email
    from team_members m left join profiles p on p.user_id = m.user_id
    where m.team_id = ${teamId} order by m.role, m.joined_at`;
  // Teammates see each other's names. Addresses are for the leaders, who need them to manage invitations.
  const members: Member[] = rows.map((r) => ({
    userId: r.user_id,
    name: (r.name ?? "").trim() || (r.email ? maskEmail(r.email) : "Member"),
    email: role === "leader" || r.user_id === userId ? r.email : null,
    role: r.role,
    skills: r.skills ?? [],
    you: r.user_id === userId,
  }));
  const invites: PendingInvite[] =
    role === "leader"
      ? (
          await sql<{ id: string; email: string; role: TeamRole; skills: string[]; expires_at: string; expired: boolean }>`
            select id, email, role, skills, expires_at, (expires_at <= now()) as expired from team_invites
            where team_id = ${teamId} and accepted_at is null and revoked_at is null and expires_at > now() - interval '30 days'
            order by created_at desc limit 50`
        ).map((i) => ({ id: i.id, email: i.email, role: i.role, skills: i.skills ?? [], expiresAt: i.expires_at, expired: i.expired }))
      : [];
  const planRows = await sql<{ id: string; user_id: string; name: string; updated_at: string; data: Json }>`
    select id, user_id, name, updated_at, data from plans where team_id = ${teamId} order by updated_at desc limit 100`;
  const counts = await sql<{ plan_id: string; done: number }>`
    select plan_id, count(*) filter (where done)::int as done from plan_tasks where plan_id = any(${planRows.map((p) => p.id)}::uuid[]) group by plan_id`;
  const doneBy = new Map(counts.map((c) => [c.plan_id, c.done]));
  const plans: TeamPlan[] = planRows.map((p) => ({
    id: p.id,
    name: p.name,
    mine: p.user_id === userId,
    updatedAt: p.updated_at,
    tasks: tasksOf(p.data).length,
    done: doneBy.get(p.id) ?? 0,
  }));
  const stRows = await sql<{ id: string; slug: string; name: string; owner_id: string; is_public: boolean; status: string; last_seen_at: string | null; owner_name: string | null }>`
    select s.id, s.slug, s.name, s.owner_id, s.is_public, s.status, s.last_seen_at, p.name as owner_name
    from stations s left join profiles p on p.user_id = s.owner_id
    where s.team_id = ${teamId} order by s.name limit 200`;
  const stations: TeamStation[] = stRows.map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    ownerName: (r.owner_name ?? "").trim() || "A teammate",
    mine: r.owner_id === userId,
    isPublic: r.is_public,
    status: r.status,
    lastSeenAt: r.last_seen_at,
    canRemove: r.owner_id === userId || role === "leader",
  }));
  return { team: t[0], role, members, invites, plans, stations };
}

export async function setMember(userId: string, teamId: string, target: string, input: { role?: TeamRole; skills?: unknown }) {
  const sql = await getSql();
  await requireLeader(sql, teamId, userId);
  const cur = await sql<{ role: TeamRole; skills: string[] }>`select role, skills from team_members where team_id = ${teamId} and user_id = ${target}`;
  if (!cur[0]) throw new Error("That person is not in this team.");
  const role = input.role ?? cur[0].role;
  const skills = input.skills === undefined ? cur[0].skills : cleanSkills(input.skills);
  if (cur[0].role === "leader" && role === "member") await assertAnotherLeader(sql, teamId, target);
  await sql`update team_members set role = ${role}, skills = ${skills} where team_id = ${teamId} and user_id = ${target}`;
  if (role !== cur[0].role) {
    const t = await sql<{ name: string }>`select name from teams where id = ${teamId}`;
    void notifyUser(target, { kind: "team_role", team: t[0]?.name ?? "", role });
  }
}

async function assertAnotherLeader(sql: Sql, teamId: string, except: string) {
  const o = await sql<{ n: string }>`select count(*)::text as n from team_members where team_id = ${teamId} and role = 'leader' and user_id <> ${except}`;
  if (Number(o[0]?.n ?? 0) === 0) throw new Error("A team needs at least one leader. Make someone else a leader first, or delete the team.");
}

/** A leader removes someone, or anyone leaves by removing themselves. The person's tasks go back to "nobody yet". */
export async function removeMember(userId: string, teamId: string, target: string) {
  const sql = await getSql();
  if (target !== userId) await requireLeader(sql, teamId, userId);
  const cur = await roleIn(sql, teamId, target);
  if (!cur) return;
  if (cur === "leader") await assertAnotherLeader(sql, teamId, target);
  await sql`update plan_tasks set assignee_id = null, updated_at = now() where assignee_id = ${target} and plan_id in (select id from plans where team_id = ${teamId})`;
  // Their own plans leave with them: the team does not keep someone's work after they go.
  await sql`update plans set team_id = null where team_id = ${teamId} and user_id = ${target}`;
  await sql`update stations set team_id = null where team_id = ${teamId} and owner_id = ${target}`;
  await sql`delete from team_members where team_id = ${teamId} and user_id = ${target}`;
  await audit(userId, target === userId ? "team.leave" : "team.remove", teamId, { user: target });
  // Someone who leaves knows it; someone who is removed is told.
  if (target !== userId) {
    const t = await sql<{ name: string }>`select name from teams where id = ${teamId}`;
    void notifyUser(target, { kind: "team_removed", team: t[0]?.name ?? "", by: await displayName(userId, "A team leader") });
  }
}

// ── invitations ──────────────────────────────────────────────────────────────

export type InviteResult = { id: string; email: string; token: string; teamName: string };

/** Make an invitation. The caller sends the email (or shows the link); the secret token is returned once and only its hash is kept. */
export async function createInvite(
  userId: string,
  teamId: string,
  input: { email: string; role: TeamRole; skills?: unknown; planId?: string | null },
): Promise<InviteResult> {
  const sql = await getSql();
  await requireLeader(sql, teamId, userId);
  const email = normalizeEmail(input.email);
  if (!email) throw new Error("That does not look like an email address.");
  const members = await sql<{ n: string }>`select count(*)::text as n from team_members where team_id = ${teamId}`;
  if (Number(members[0]?.n ?? 0) >= MAX_MEMBERS) throw new Error("This team is full.");
  const already = await sql<{ n: string }>`
    select count(*)::text as n from team_members m join profiles p on p.user_id = m.user_id where m.team_id = ${teamId} and lower(p.email) = ${email}`;
  if (Number(already[0]?.n ?? 0) > 0) throw new Error("That person is already in the team.");
  const pending = await sql<{ n: string }>`select count(*)::text as n from team_invites where team_id = ${teamId} and accepted_at is null and revoked_at is null and expires_at > now()`;
  if (Number(pending[0]?.n ?? 0) >= MAX_PENDING_INVITES) throw new Error("Too many invitations are waiting. Cancel some first.");
  let planId: string | null = null;
  if (input.planId) {
    const p = await sql<{ id: string }>`select id from plans where id = ${input.planId} and team_id = ${teamId}`;
    planId = p[0]?.id ?? null;
  }
  // A newer invitation to the same address replaces the older one, so only the latest link works.
  await sql`update team_invites set revoked_at = now() where team_id = ${teamId} and email = ${email} and accepted_at is null and revoked_at is null`;
  const token = randomBytes(24).toString("base64url");
  const rows = await sql<{ id: string }>`
    insert into team_invites (team_id, email, role, skills, plan_id, token_hash, invited_by, expires_at)
    values (${teamId}, ${email}, ${input.role}, ${cleanSkills(input.skills)}, ${planId}, ${hash(token)}, ${userId}, now() + ${INVITE_DAYS}::int * interval '1 day')
    returning id`;
  const t = await sql<{ name: string }>`select name from teams where id = ${teamId}`;
  await audit(userId, "team.invite", teamId, { invite: rows[0].id });
  return { id: rows[0].id, email, token, teamName: t[0]?.name ?? "" };
}

/**
 * Send an invitation again: a fresh link and a fresh 14 days, with the same role, skills and plan as before. The old link stops working
 * (createInvite replaces it). Works for waiting invitations and for ones that ran out in the last 30 days.
 */
export async function resendInvite(userId: string, teamId: string, inviteId: string): Promise<InviteResult> {
  const sql = await getSql();
  await requireLeader(sql, teamId, userId);
  const r = await sql<{ email: string; role: TeamRole; skills: string[]; plan_id: string | null }>`
    select email, role, skills, plan_id from team_invites
    where id = ${inviteId} and team_id = ${teamId} and accepted_at is null and revoked_at is null`;
  if (!r[0]) throw new Error("That invitation is no longer there. Invite them again.");
  return createInvite(userId, teamId, { email: r[0].email, role: r[0].role, skills: r[0].skills, planId: r[0].plan_id });
}

export async function revokeInvite(userId: string, teamId: string, inviteId: string) {
  const sql = await getSql();
  await requireLeader(sql, teamId, userId);
  await sql`update team_invites set revoked_at = now() where id = ${inviteId} and team_id = ${teamId} and accepted_at is null`;
}

export type InvitePreview =
  | { status: "ok"; teamName: string; email: string; inviter: string }
  | { status: "expired" | "used" | "revoked" | "unknown" };

/** What the invitation page shows before sign-in: the team's name and a masked address. Safe to show to anyone holding the link. */
export async function previewInvite(token: string): Promise<InvitePreview> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return { status: "unknown" };
  const sql = await getSql();
  const r = await sql<{ email: string; team: string; inviter: string | null; accepted_at: string | null; revoked_at: string | null; expired: boolean }>`
    select i.email, t.name as team, p.name as inviter, i.accepted_at, i.revoked_at, (i.expires_at <= now()) as expired
    from team_invites i join teams t on t.id = i.team_id left join profiles p on p.user_id = i.invited_by
    where i.token_hash = ${hash(token)}`;
  const i = r[0];
  if (!i) return { status: "unknown" };
  if (i.accepted_at) return { status: "used" };
  if (i.revoked_at) return { status: "revoked" };
  if (i.expired) return { status: "expired" };
  return { status: "ok", teamName: i.team, email: maskEmail(i.email), inviter: (i.inviter ?? "").trim() };
}

/**
 * Join through an invitation. The signed-in account must be the one with the invited address: the link alone is not enough, so a forwarded
 * email does not hand the place to someone else.
 */
export async function acceptInvite(userId: string, token: string): Promise<{ teamId: string; planId: string | null }> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new Error("This invitation link is not valid.");
  const sql = await getSql();
  const r = await sql<{ id: string; team_id: string; email: string; role: TeamRole; skills: string[]; plan_id: string | null; accepted_at: string | null; revoked_at: string | null; expired: boolean }>`
    select id, team_id, email, role, skills, plan_id, accepted_at, revoked_at, (expires_at <= now()) as expired from team_invites where token_hash = ${hash(token)}`;
  const i = r[0];
  if (!i) throw new Error("This invitation link is not valid.");
  if (i.revoked_at) throw new Error("This invitation was cancelled. Ask the team leader for a new one.");
  if (i.expired) throw new Error("This invitation has expired. Ask the team leader for a new one.");
  const me = await sql<{ email: string; name: string }>`select email, name from profiles where user_id = ${userId}`;
  if ((me[0]?.email ?? "").trim().toLowerCase() !== i.email) {
    throw new Error(`This invitation was sent to ${maskEmail(i.email)}. Sign in with that email address to join.`);
  }
  if (i.accepted_at) {
    // Opening the link a second time while already in the team just takes them there.
    if (await roleIn(sql, i.team_id, userId)) return { teamId: i.team_id, planId: i.plan_id };
    throw new Error("This invitation was already used.");
  }
  await sql`insert into team_members (team_id, user_id, role, skills) values (${i.team_id}, ${userId}, ${i.role}, ${i.skills ?? []}) on conflict (team_id, user_id) do nothing`;
  await sql`update team_invites set accepted_at = now() where id = ${i.id}`;
  await audit(userId, "team.join", i.team_id, { invite: i.id });
  // The team's leaders hear that someone joined (they can switch this off on the account page).
  const leaders = await sql<{ user_id: string }>`select user_id from team_members where team_id = ${i.team_id} and role = 'leader' and user_id <> ${userId}`;
  if (leaders.length) {
    const t = await sql<{ name: string }>`select name from teams where id = ${i.team_id}`;
    void notifyUsers(leaders.map((l) => l.user_id), { kind: "team_joined", team: t[0]?.name ?? "", who: (me[0]?.name ?? "").trim() || "Someone new" });
  }
  return { teamId: i.team_id, planId: i.plan_id };
}

// ── plans in a team, and the task board ──────────────────────────────────────

/** Put one of my own saved plans in a team I belong to (or take it out again with null). */
export async function setPlanTeam(userId: string, planId: string, teamId: string | null) {
  const sql = await getSql();
  if (teamId && !(await roleIn(sql, teamId, userId))) throw new Error("Team not found");
  const rows = await sql<{ id: string }>`update plans set team_id = ${teamId} where id = ${planId} and user_id = ${userId} returning id`;
  if (!rows[0]) throw new Error("Plan not found");
  // A plan that moves to another team (or out of one) starts its board again: the old team's assignments must not follow it.
  await sql`update plan_tasks set assignee_id = null, updated_at = now() where plan_id = ${planId}`;
}

function tasksOf(data: Json): Task[] {
  try {
    const d = data as { answers?: Answers; siteName?: string };
    if (!d?.answers) return [];
    const plan = buildPlan(d.answers, d.siteName ?? "");
    return plan.ready ? plan.tasks : [];
  } catch {
    return [];
  }
}

export type BoardTask = { id: string; group: string; label: string; detail?: string; assignee: string | null; done: boolean; doneBy: string | null; doneAt: string | null };

async function openPlan(sql: Sql, userId: string, planId: string) {
  const p = await sql<{ id: string; user_id: string; team_id: string | null; name: string; data: Json }>`select id, user_id, team_id, name, data from plans where id = ${planId}`;
  const plan = p[0];
  if (!plan) return null;
  let role: TeamRole | null = plan.team_id ? await roleIn(sql, plan.team_id, userId) : null;
  // The person who saved a plan always has full say over it, even if they are no longer in its team.
  if (plan.user_id === userId) role = "leader";
  if (!role) return null;
  return { plan, role };
}

/** The task board of a plan: its tasks (computed from the plan's own answers), who has each one, and who can be given one. */
export async function getBoard(userId: string, planId: string) {
  const sql = await getSql();
  const got = await openPlan(sql, userId, planId);
  if (!got) return null;
  const { plan, role } = got;
  const state = await sql<{ task_id: string; assignee_id: string | null; done: boolean; done_by: string | null; done_at: string | null }>`
    select task_id, assignee_id, done, done_by, done_at from plan_tasks where plan_id = ${planId}`;
  const byId = new Map(state.map((s) => [s.task_id, s]));
  const tasks: BoardTask[] = tasksOf(plan.data).map((t) => {
    const s = byId.get(t.id);
    return { id: t.id, group: t.group, label: t.label, detail: t.detail, assignee: s?.assignee_id ?? null, done: s?.done ?? false, doneBy: s?.done_by ?? null, doneAt: s?.done_at ?? null };
  });
  const people = plan.team_id
    ? await sql<{ user_id: string; role: TeamRole; skills: string[]; name: string | null; email: string | null }>`
        select m.user_id, m.role, m.skills, p.name, p.email from team_members m left join profiles p on p.user_id = m.user_id where m.team_id = ${plan.team_id} order by m.joined_at`
    : await sql<{ user_id: string; role: TeamRole; skills: string[]; name: string | null; email: string | null }>`
        select p.user_id, 'leader'::text as role, '{}'::text[] as skills, p.name, p.email from profiles p where p.user_id = ${plan.user_id}`;
  const team = plan.team_id ? (await sql<{ id: string; name: string }>`select id, name from teams where id = ${plan.team_id}`)[0] ?? null : null;
  return {
    plan: { id: plan.id, name: plan.name, ownerId: plan.user_id },
    team,
    role,
    you: userId,
    people: people.map((m) => ({ userId: m.user_id, name: (m.name ?? "").trim() || (m.email ? maskEmail(m.email) : "Member"), role: m.role, skills: m.skills ?? [] })),
    tasks,
  };
}

async function knownTask(plan: { data: Json }, taskId: string) {
  if (!TASK_ID.test(taskId) || !tasksOf(plan.data).some((t) => t.id === taskId)) throw new Error("That task is not in this plan.");
}

/** A leader gives a task to a team member, or takes it back (null). */
export async function assignTask(userId: string, planId: string, taskId: string, assignee: string | null) {
  const sql = await getSql();
  const got = await openPlan(sql, userId, planId);
  if (!got) throw new Error("Plan not found");
  if (!canAssign(got.role)) throw new Error("Only a team leader can give tasks to people. You can take a task that has nobody yet.");
  await knownTask(got.plan, taskId);
  if (assignee) {
    const ok = got.plan.team_id
      ? await roleIn(sql, got.plan.team_id, assignee)
      : assignee === got.plan.user_id
        ? "leader"
        : null;
    if (!ok) throw new Error("That person is not in this team.");
  }
  await sql`
    insert into plan_tasks (plan_id, task_id, assignee_id) values (${planId}, ${taskId}, ${assignee})
    on conflict (plan_id, task_id) do update set assignee_id = ${assignee}, updated_at = now()`;
}

/** Anyone in the team can take a task nobody has. The check is in the update itself, so two people cannot both win. */
export async function claimTask(userId: string, planId: string, taskId: string) {
  const sql = await getSql();
  const got = await openPlan(sql, userId, planId);
  if (!got) throw new Error("Plan not found");
  await knownTask(got.plan, taskId);
  await sql`insert into plan_tasks (plan_id, task_id) values (${planId}, ${taskId}) on conflict (plan_id, task_id) do nothing`;
  const rows = await sql<{ task_id: string }>`
    update plan_tasks set assignee_id = ${userId}, updated_at = now() where plan_id = ${planId} and task_id = ${taskId} and assignee_id is null returning task_id`;
  if (rows[0]) return;
  const now = await sql<{ assignee_id: string | null }>`select assignee_id from plan_tasks where plan_id = ${planId} and task_id = ${taskId}`;
  // Taking a task you already have is fine; taking one that someone else has is not.
  if (!canClaim({ assignee: now[0]?.assignee_id ?? null }) && now[0]?.assignee_id !== userId) throw new Error("Someone already has that task.");
}

/** Tick or untick a task: a leader can, and so can the person it was given to. */
export async function setTaskDone(userId: string, planId: string, taskId: string, done: boolean) {
  const sql = await getSql();
  const got = await openPlan(sql, userId, planId);
  if (!got) throw new Error("Plan not found");
  await knownTask(got.plan, taskId);
  const cur = await sql<{ assignee_id: string | null }>`select assignee_id from plan_tasks where plan_id = ${planId} and task_id = ${taskId}`;
  if (!canTick({ role: got.role, userId, assignee: cur[0]?.assignee_id ?? null })) {
    throw new Error("Only the person who has this task, or a team leader, can tick it.");
  }
  await sql`
    insert into plan_tasks (plan_id, task_id, done, done_by, done_at) values (${planId}, ${taskId}, ${done}, ${done ? userId : null}, ${done ? new Date().toISOString() : null})
    on conflict (plan_id, task_id) do update set done = ${done}, done_by = ${done ? userId : null}, done_at = ${done ? new Date().toISOString() : null}, updated_at = now()`;
}

/** The plans of mine that are not in a team yet, to offer in "Add a plan to this team". */
export async function myLoosePlans(userId: string) {
  const sql = await getSql();
  return sql<{ id: string; name: string; updated_at: string }>`select id, name, updated_at from plans where user_id = ${userId} and team_id is null order by updated_at desc limit 50`;
}

// ── stations in a team ───────────────────────────────────────────────────────

/** My stations that can be shared with a team (all of them: moving one to this team takes it out of any other). */
export async function myStationsForTeam(userId: string, teamId: string) {
  const sql = await getSql();
  if (!(await roleIn(sql, teamId, userId))) throw new Error("Team not found");
  return sql<{ id: string; name: string }>`select id, name from stations where owner_id = ${userId} and (team_id is null or team_id <> ${teamId}) order by name limit 100`;
}

/** The owner shares a station with a team they belong to. Teammates can look at it; only the owner changes it. */
export async function setStationTeam(userId: string, stationId: string, teamId: string | null) {
  const sql = await getSql();
  if (teamId && !(await roleIn(sql, teamId, userId))) throw new Error("Team not found");
  const rows = await sql<{ id: string }>`update stations set team_id = ${teamId} where id = ${stationId} and owner_id = ${userId} returning id`;
  if (!rows[0]) throw new Error("Station not found");
  await audit(userId, teamId ? "team.station.add" : "team.station.remove", stationId, { team: teamId });
  // The teammates hear about a station that was shared with them (the owner knows).
  if (teamId) {
    const mates = await sql<{ user_id: string }>`select user_id from team_members where team_id = ${teamId} and user_id <> ${userId}`;
    if (mates.length) {
      const info = await sql<{ station: string; team: string }>`select s.name as station, t.name as team from stations s, teams t where s.id = ${stationId} and t.id = ${teamId}`;
      void notifyUsers(mates.map((m) => m.user_id), { kind: "station_shared", team: info[0]?.team ?? "", station: info[0]?.station ?? "", by: await displayName(userId, "A teammate") });
    }
  }
}

/** A leader may take any station out of their team; an owner may always take their own out. */
export async function removeStationFromTeam(userId: string, teamId: string, stationId: string) {
  const sql = await getSql();
  const role = await roleIn(sql, teamId, userId);
  if (!role) throw new Error("Team not found");
  const rows = await sql<{ id: string }>`
    update stations set team_id = null where id = ${stationId} and team_id = ${teamId} and (owner_id = ${userId} or ${role === "leader"}) returning id`;
  if (!rows[0]) throw new Error("Station not found");
  await audit(userId, "team.station.remove", stationId, { team: teamId });
}
