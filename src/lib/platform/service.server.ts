/** Platform data access (server-only). Every function here is called behind a middleware that has already verified the caller. */
import { randomBytes } from "node:crypto";
import { getSql } from "@/lib/db";
import { decideRole, emailList, isProduction, requireStaffTwoFactor, requireVerifiedEmail, staffRoleApplies } from "@/lib/security/policy";
import { notifyAddress, notifyUser, displayName } from "@/lib/notify.server";
import { forgetKeys, ingestStats } from "./ingest.server";
import { newStationKey, slugify } from "./keys.server";
import { RANGES, type Range } from "./metrics";

export type Role = "user" | "admin" | "superadmin";
export type Profile = {
  userId: string;
  email: string;
  name: string;
  /** The role that counts right now. A staff role without two-step sign-in (when required) counts as "user". */
  role: Role;
  suspended: boolean;
  /** The role stored for the account, whether or not it counts yet. */
  staffRole: Role;
  /** Has this person turned on two-step sign-in (an authenticator app)? */
  twoFactorEnabled: boolean;
  /** Holds a staff role that is waiting for two-step sign-in: the console and staff powers stay off until they enrol. */
  twoFactorRequired: boolean;
  /** Staff must keep two-step sign-in on (so the page does not offer to turn it off). */
  twoFactorMandatory: boolean;
  /** Has the person followed the link in the confirmation email? */
  emailVerified: boolean;
  /** Not confirmed yet, and the site can send the email: they may sign in but cannot register stations (docs/EMAIL.md). */
  emailLimited: boolean;
  /** Which optional emails this person wants (the account page's "Emails" card). Security emails are always sent. */
  notify: NotifyPrefs;
};

export type NotifyPrefs = { team: boolean; silent: boolean; signin: boolean };

export async function setNotifyPrefs(userId: string, p: NotifyPrefs): Promise<NotifyPrefs> {
  const sql = await getSql();
  await sql`update profiles set notify_team = ${p.team}, notify_silent = ${p.silent}, notify_signin = ${p.signin} where user_id = ${userId}`;
  return p;
}

/** What an account that has not confirmed its email address is told when it tries to register a station. */
export const EMAIL_NOT_CONFIRMED =
  "Confirm your email address first. We sent you a link when you signed up; you can have another sent from your account page.";

/** Throws the message above for a limited account. Call before anything that registers a station. */
export function assertEmailConfirmed(profile: Pick<Profile, "emailLimited">): void {
  if (profile.emailLimited) throw new Error(EMAIL_NOT_CONFIRMED);
}

/** Anyone above a plain user: may use the admin console. */
export const isStaff = (role: Role) => role !== "user";

/**
 * Create the caller's profile on first sight and resolve their role (the rules are in security/policy.ts).
 * Production: nobody is made an administrator here by being first or by typing an address; an administrator
 * is made on purpose with scripts/make-admin.mjs, and the SUPERADMIN_EMAILS / ADMIN_EMAILS lists only count for
 * an address that has been verified. Development keeps the old conveniences, so a fresh checkout still works.
 * An account can be promoted from here but never demoted; demotion is done in the console by a super-admin.
 */
export async function ensureProfile(userId: string): Promise<Profile> {
  const sql = await getSql();
  const users = await sql<{ email: string; name: string; emailVerified: boolean | null; twoFactorEnabled: boolean | null }>`select email, name, "emailVerified", "twoFactorEnabled" from "user" where id = ${userId}`;
  const u = users[0];
  if (!u) throw new Error("Unknown user");
  const production = isProduction(process.env);
  const superEmails = emailList(process.env.SUPERADMIN_EMAILS);
  const adminEmails = emailList(process.env.ADMIN_EMAILS);
  // Everything except the "first account" rule is decided here. That one is decided inside the insert, so two
  // people registering at the same moment cannot both be first.
  const decided = decideRole({ email: u.email, emailVerified: Boolean(u.emailVerified), superEmails, adminEmails, production, staffExists: true });
  const firstAccountMayLead = !production && superEmails.length === 0 && adminEmails.length === 0;
  await sql`
    insert into profiles (user_id, email, name, role)
    values (${userId}, ${u.email}, ${u.name},
      case when ${decided}::text = 'superadmin' then 'superadmin'
           when ${decided}::text = 'admin' then 'admin'
           when ${firstAccountMayLead} and not exists (select 1 from profiles where role <> 'user') then 'superadmin'
           else 'user' end)
    on conflict (user_id) do nothing`;
  if (decided === "superadmin") await sql`update profiles set role = 'superadmin' where user_id = ${userId} and role <> 'superadmin'`;
  else if (decided === "admin") await sql`update profiles set role = 'admin' where user_id = ${userId} and role = 'user'`;
  const rows = await sql<{ user_id: string; email: string; name: string; role: Role; suspended: boolean; notify_team: boolean; notify_silent: boolean; notify_signin: boolean }>`
    select user_id, email, name, role, suspended, notify_team, notify_silent, notify_signin from profiles where user_id = ${userId}`;
  const p = rows[0];
  // A staff role only counts once the person has enrolled in two-step sign-in (when that is required). Until then they
  // are an ordinary user everywhere, so the role cannot be used with a password alone; they can still enrol.
  const enrolled = Boolean(u.twoFactorEnabled);
  const applies = staffRoleApplies(p.role, enrolled, requireStaffTwoFactor(process.env));
  return {
    userId: p.user_id,
    email: p.email,
    name: p.name,
    role: applies ? p.role : "user",
    suspended: p.suspended,
    staffRole: p.role,
    twoFactorEnabled: enrolled,
    twoFactorRequired: !applies,
    twoFactorMandatory: p.role !== "user" && requireStaffTwoFactor(process.env),
    emailVerified: Boolean(u.emailVerified),
    emailLimited: requireVerifiedEmail(process.env) && !u.emailVerified,
    notify: { team: p.notify_team, silent: p.notify_silent, signin: p.notify_signin },
  };
}

export async function audit(actor: string | null, action: string, target: string | null, detail: object = {}) {
  const sql = await getSql();
  await sql`insert into audit_log (actor_id, action, target, detail) values (${actor}, ${action}, ${target}, ${JSON.stringify(detail)}::jsonb)`;
}

// ── plans ────────────────────────────────────────────────────────────────────

export type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

export type PlanRow = {
  id: string;
  /** The short id used in the share link (/p/<public_id>) and printed under the QR code. */
  public_id: string | null;
  /** The link and QR code only work while this is true. */
  share_enabled: boolean;
  name: string;
  config_id: string | null;
  station_count: number;
  updated_at: string;
};

export async function listPlans(userId: string) {
  const sql = await getSql();
  return sql<PlanRow>`select id, public_id, share_enabled, name, config_id, station_count, updated_at from plans where user_id = ${userId} order by updated_at desc limit 100`;
}

export async function getPlan(userId: string, id: string) {
  const sql = await getSql();
  const rows = await sql<PlanRow & { data: Json }>`select id, public_id, share_enabled, name, config_id, station_count, data, updated_at from plans where id = ${id} and user_id = ${userId}`;
  return rows[0] ?? null;
}

/** A plan its owner has shared, found by its short id. No account needed. Plans that are not shared (or do not exist) look the same: null. */
export async function getSharedPlan(publicId: string) {
  const sql = await getSql();
  const rows = await sql<{ public_id: string; name: string; config_id: string | null; station_count: number; data: Json; updated_at: string }>`
    select public_id, name, config_id, station_count, data, updated_at from plans where public_id = ${publicId} and share_enabled`;
  return rows[0] ?? null;
}

/**
 * Save how far along the road a plan's owner is (the steps they ticked), inside the plan's own data. This does not change the plan's words and does not
 * make a new plan. Returns false when the plan is not the caller's.
 */
export async function savePlanProgress(userId: string, id: string, roadmap: Record<string, boolean>) {
  const sql = await getSql();
  const clean: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(roadmap)) if (v === true && /^[a-z]{2,20}$/.test(k)) clean[k] = true;
  const rows = await sql<{ id: string }>`
    update plans set data = jsonb_set(data, '{roadmap}', ${JSON.stringify(clean)}::jsonb, true)
    where id = ${id} and user_id = ${userId} returning id`;
  return rows.length > 0;
}

/** Turn a plan's share link and QR code on or off. Returns the new setting, or null when the plan is not the caller's. */
export async function setPlanSharing(userId: string, id: string, enabled: boolean) {
  const sql = await getSql();
  const rows = await sql<{ share_enabled: boolean }>`update plans set share_enabled = ${enabled} where id = ${id} and user_id = ${userId} returning share_enabled`;
  return rows[0]?.share_enabled ?? null;
}

/**
 * Save a plan. Without `id` this makes a NEW saved plan (its own id, link and QR code), private until its owner shares it, so saving again
 * keeps the earlier ones. With `id` it overwrites that plan (kept for callers that really want an update). Returns the plan's id and its short public id.
 */
export async function savePlan(
  userId: string,
  input: { id?: string; name: string; configId: string | null; stationCount: number; data: unknown },
) {
  const sql = await getSql();
  const json = JSON.stringify(input.data);
  if (input.id) {
    const rows = await sql<{ id: string; public_id: string }>`
      update plans set name = ${input.name}, config_id = ${input.configId}, station_count = ${input.stationCount},
        data = ${json}::jsonb, updated_at = now()
      where id = ${input.id} and user_id = ${userId} returning id, public_id`;
    if (rows[0]) return { id: rows[0].id, publicId: rows[0].public_id };
  }
  // The short id is random; in the unlikely case it is taken, the unique index refuses it and a new one is drawn.
  for (let attempt = 0; attempt < 5; attempt++) {
    const publicId = randomBytes(6).toString("hex");
    try {
      const rows = await sql<{ id: string }>`
        insert into plans (user_id, name, config_id, station_count, data, public_id, share_enabled)
        values (${userId}, ${input.name}, ${input.configId}, ${input.stationCount}, ${json}::jsonb, ${publicId}, false) returning id`;
      return { id: rows[0].id, publicId };
    } catch (err) {
      if (attempt === 4 || !/plans_public_id_idx|duplicate key/i.test(String((err as Error)?.message))) throw err;
    }
  }
  throw new Error("Could not save the plan");
}

export async function deletePlan(userId: string, id: string) {
  const sql = await getSql();
  await sql`delete from plans where id = ${id} and user_id = ${userId}`;
}

// ── stations ─────────────────────────────────────────────────────────────────

export const STATION_COLS = `id, owner_id, plan_id, slug, name, description, latitude, longitude, elevation_m,
  config_id, link, expected_metrics, status, is_public, api_key_hint, rate_limit_per_min,
  last_seen_at, last_values, created_at, chords_id, strict_metrics, source, remote, ncar_network, ncar_joined_at, gateway_id,
  gdex_consent, gdex_steward, gdex_license, gdex_consent_at, ncar_withheld, gdex_withheld`;

export type StationRow = {
  id: string;
  owner_id: string;
  plan_id: string | null;
  slug: string;
  name: string;
  description: string;
  latitude: number | null;
  longitude: number | null;
  elevation_m: number | null;
  config_id: string | null;
  link: string | null;
  expected_metrics: string[];
  status: "active" | "disabled";
  is_public: boolean;
  api_key_hint: string;
  rate_limit_per_min: number;
  last_seen_at: string | null;
  last_values: Record<string, { v: number; t: string }>;
  created_at: string;
  chords_id: number;
  ncar_network: boolean;
  ncar_joined_at: string | null;
  gateway_id: string | null;
  /** GDEX release consent: only stations in the NCAR network with a named steward are ever packaged. */
  gdex_consent: boolean;
  /** Variables the owner does not share with the NCAR network (public files, the map and GDEX leave them out). */
  ncar_withheld: string[];
  /** Variables the owner does not share with GDEX, on top of those withheld from NCAR. */
  gdex_withheld: string[];
  gdex_steward: string;
  gdex_license: string;
  gdex_consent_at: string | null;
  strict_metrics: boolean;
  source: "device" | "chords";
  remote: {
    portal: string;
    instrumentId: number;
    lastSync?: string | null;
    nextSync?: string | null;
    everyMin?: number;
    lastError?: string | null;
  } | null;
};

export async function listStations(ownerId: string) {
  const sql = await getSql();
  return sql.query<StationRow>(`select ${STATION_COLS} from stations where owner_id = $1 order by created_at desc`, [ownerId]);
}

export async function listPublicStations() {
  const sql = await getSql();
  return sql.query<StationRow>(
    `select ${STATION_COLS} from stations where is_public and status = 'active' order by last_seen_at desc nulls last limit 200`,
  );
}

/** A station the viewer may see: owner, admin, or anyone when it is public. */
export async function getStationFor(slug: string, viewer: { userId: string; role: Role } | null, shareToken?: string | null) {
  const sql = await getSql();
  const rows = await sql.query<StationRow>(`select ${STATION_COLS} from stations where slug = $1`, [slug]);
  const s = rows[0];
  if (!s) return null;
  const allowed = s.is_public || (viewer && (viewer.role === "admin" || viewer.userId === s.owner_id));
  if (allowed) return s;
  if (viewer && (await isTeammateOfStation(s.id, viewer.userId))) return s;
  // A private station can still be seen through its owner's view-only link: the right secret, with sharing switched on.
  if (shareToken && shareToken.length >= 16 && shareToken.length <= 64) {
    const hit = await sql.query<{ id: string }>("select id from stations where id = $1 and share_enabled and share_token = $2", [s.id, shareToken]);
    if (hit[0]) return s;
  }
  return null;
}

/** Is the viewer in the team this station was shared with? Teammates may look; only the owner changes anything. */
export async function isTeammateOfStation(stationId: string, userId: string) {
  const sql = await getSql();
  const r = await sql.query<{ ok: number }>(
    "select 1 as ok from stations s join team_members m on m.team_id = s.team_id where s.id = $1 and m.user_id = $2",
    [stationId, userId],
  );
  return Boolean(r[0]);
}

/** Is this viewer seeing the station only because they hold its view-only link (not as its owner, an admin, or because it is public)? */
export function viaShareLinkOnly(s: Pick<StationRow, "is_public" | "owner_id">, viewer: { userId: string; role: Role } | null) {
  return !s.is_public && !(viewer && (viewer.role === "admin" || viewer.userId === s.owner_id));
}

/** The owner's view of a station's share link: on or off, and the secret to put in the link. */
export async function getStationSharing(actor: { userId: string; role: Role }, id: string) {
  const sql = await getSql();
  const rows = await sql<{ share_enabled: boolean; share_token: string | null }>`
    select share_enabled, share_token from stations where id = ${id} and (${isStaff(actor.role)} or owner_id = ${actor.userId})`;
  if (!rows[0]) throw new Error("Station not found");
  return { enabled: rows[0].share_enabled, token: rows[0].share_token };
}

/**
 * Turn a station's view-only link on or off. Turning it on makes the secret the first time; `renew` makes a new one (the old link stops
 * working at once). Turning it off keeps the secret, so turning it on again gives the same link, unless a new one is asked for.
 */
export async function setStationSharing(actor: { userId: string; role: Role }, id: string, input: { enabled: boolean; renew?: boolean }) {
  const sql = await getSql();
  const current = await getStationSharing(actor, id);
  const token = input.enabled && (!current.token || input.renew) ? randomBytes(16).toString("base64url") : current.token;
  await sql`update stations set share_enabled = ${input.enabled}, share_token = ${token} where id = ${id}`;
  await audit(actor.userId, input.enabled ? (input.renew ? "station.share_renew" : "station.share_on") : "station.share_off", id);
  return { enabled: input.enabled, token };
}

export type NewStation = {
  name: string;
  description?: string;
  planId?: string | null;
  configId?: string | null;
  link?: string | null;
  expectedMetrics?: string[];
  latitude?: number | null;
  longitude?: number | null;
  elevation?: number | null;
  ncarNetwork?: boolean;
};

/** Create stations and return each with its one-time API key. */
export async function createStations(ownerId: string, items: NewStation[]) {
  const sql = await getSql();
  const out: { station: StationRow; apiKey: string }[] = [];
  for (const item of items) {
    const k = newStationKey();
    const rows = await sql.query<StationRow>(
      `insert into stations (owner_id, plan_id, slug, name, description, config_id, link, expected_metrics,
         latitude, longitude, elevation_m, api_key_hash, api_key_hint, ncar_network, ncar_joined_at, is_public)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $14, $11, $12, $13, case when $13::bool then now() end, $13::bool) returning ${STATION_COLS}`,
      [
        ownerId,
        item.planId ?? null,
        slugify(item.name),
        item.name,
        item.description ?? "",
        item.configId ?? null,
        item.link ?? null,
        item.expectedMetrics ?? [],
        item.latitude ?? null,
        item.longitude ?? null,
        k.hash,
        k.hint,
        item.ncarNetwork ?? false,
        item.elevation ?? null,
      ],
    );
    out.push({ station: rows[0], apiKey: k.key });
    if (item.ncarNetwork) await recordSharing(rows[0].id, "ncar", "grant", ownerId);
  }
  await audit(ownerId, "station.create", null, { count: items.length });
  return out;
}

export async function updateStation(
  actor: { userId: string; role: Role },
  id: string,
  patch: {
    name?: string;
    description?: string;
    isPublic?: boolean;
    ncarNetwork?: boolean;
    gatewayId?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    elevation?: number | null;
    status?: "active" | "disabled";
    rateLimitPerMin?: number;
    ownerId?: string;
  },
) {
  const sql = await getSql();
  const admin = isStaff(actor.role);
  const [before] = await sql.query<{ ncar_network: boolean }>("select ncar_network from stations where id = $1", [id]);
  if (patch.isPublic || patch.ncarNetwork) {
    // An imported CHORDS instrument is a private view of someone else's data. It stays in the importer's account.
    const [src] = await sql.query<{ source: string }>("select source from stations where id = $1", [id]);
    if (src?.source === "chords") throw new Error("Imported CHORDS stations stay private. Their data belongs to the portal that publishes it");
  }
  if (patch.ncarNetwork) {
    // The network map and the research hub place a station by its coordinates, so joining needs them.
    const [s] = await sql.query<{ latitude: number | null; longitude: number | null }>(
      "select latitude, longitude from stations where id = $1 and ($2::bool or owner_id = $3)",
      [id, admin, actor.userId],
    );
    const lat = patch.latitude !== undefined ? patch.latitude : s?.latitude;
    const lon = patch.longitude !== undefined ? patch.longitude : s?.longitude;
    if (s && (lat == null || lon == null)) throw new Error("Set the station's location before joining the NCAR network");
  }
  // Owners edit descriptive fields; only admins change status, limits and ownership.
  const rows = await sql.query<{ id: string }>(
    `update stations set
       name = coalesce($3, name),
       description = coalesce($4, description),
       is_public = case when $13::bool then true when $13::bool = false then coalesce($5, false) else coalesce($5, is_public) end,
       ncar_joined_at = case when $13::bool and not ncar_network then now() when $13::bool = false then null else ncar_joined_at end,
       ncar_network = coalesce($13::bool, ncar_network),
       gateway_id = case when $14::bool then nullif($15, '') else gateway_id end,
       latitude = case when $6::bool then $7 else latitude end,
       longitude = case when $6::bool then $8 else longitude end,
       elevation_m = case when $16::bool then $17 else elevation_m end,
       status = case when $2::bool then coalesce($9, status) else status end,
       rate_limit_per_min = case when $2::bool then coalesce($10, rate_limit_per_min) else rate_limit_per_min end,
       owner_id = case when $2::bool then coalesce($11, owner_id) else owner_id end
     where id = $1 and ($2::bool or owner_id = $12) returning id`,
    [
      id,
      admin,
      patch.name ?? null,
      patch.description ?? null,
      patch.isPublic ?? null,
      patch.latitude !== undefined || patch.longitude !== undefined,
      patch.latitude ?? null,
      patch.longitude ?? null,
      patch.status ?? null,
      patch.rateLimitPerMin ?? null,
      patch.ownerId ?? null,
      actor.userId,
      patch.ncarNetwork ?? null,
      patch.gatewayId !== undefined,
      patch.gatewayId ?? null,
      patch.elevation !== undefined,
      patch.elevation ?? null,
    ],
  );
  if (!rows[0]) throw new Error("Station not found");
  forgetKeys();
  await audit(actor.userId, "station.update", id, patch);
  // Who decided what, and when: a change of NCAR membership goes in the sharing record.
  if (before && patch.ncarNetwork !== undefined && patch.ncarNetwork !== before.ncar_network) {
    await recordSharing(id, "ncar", patch.ncarNetwork ? "grant" : "revoke", actor.userId);
  }
}

// ── the sharing record: what an owner agreed to share with NCAR and GDEX, and what they kept back ─────────────────────────

export type SharingProgram = "ncar" | "gdex";

/** Every variable this station has: the ones it is set up for, its latest values, and anything it sent in the last 90 days. */
export async function stationVariableNames(stationId: string): Promise<string[]> {
  const sql = await getSql();
  const [s] = await sql.query<{ expected_metrics: string[] | null; last_values: Record<string, unknown> | null }>(
    "select expected_metrics, last_values from stations where id = $1",
    [stationId],
  );
  const sent = await sql.query<{ metric: string }>("select distinct metric from measurements where station_id = $1 and time > now() - interval '90 days'", [stationId]);
  return [...new Set([...(s?.expected_metrics ?? []), ...Object.keys(s?.last_values ?? {}), ...sent.map((r) => r.metric)])].sort();
}

/** What is withheld from a program right now. GDEX only takes what is also shared with NCAR, so its list includes the NCAR one. */
export function effectiveWithheld(s: Pick<StationRow, "ncar_withheld" | "gdex_withheld">, program: SharingProgram): string[] {
  const ncar = s.ncar_withheld ?? [];
  return program === "ncar" ? [...ncar] : [...new Set([...ncar, ...(s.gdex_withheld ?? [])])];
}

/**
 * Add a line to the station's sharing record: what the owner did (join, leave, or change which variables are shared), when, and which
 * variables were shared and which were withheld at that moment. Rows are only ever added.
 */
export async function recordSharing(
  stationId: string,
  program: SharingProgram,
  action: "grant" | "revoke" | "scope",
  actorId: string | null,
  extra: { steward?: string; license?: string } = {},
) {
  const sql = await getSql();
  const [s] = await sql.query<StationRow>(`select ${STATION_COLS} from stations where id = $1`, [stationId]);
  if (!s) return;
  const all = await stationVariableNames(stationId);
  const withheld = effectiveWithheld(s, program).filter((v) => all.includes(v) || true);
  const shared = action === "revoke" ? [] : all.filter((v) => !withheld.includes(v));
  await sql.query(
    `insert into data_sharing_log (station_id, program, action, shared_variables, withheld_variables, steward, license, actor_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [stationId, program, action, shared, action === "revoke" ? all : withheld, extra.steward ?? (program === "gdex" ? s.gdex_steward : ""), extra.license ?? (program === "gdex" ? s.gdex_license : ""), actorId],
  );
}

export type SharingLine = {
  id: number;
  program: SharingProgram;
  action: "grant" | "revoke" | "scope";
  at: string;
  shared_variables: string[];
  withheld_variables: string[];
  steward: string;
  license: string;
  actor_id: string | null;
};

/** The owner's view of the record: where each program stands, the variables with their choices, and the whole history. */
export async function getSharingRecord(actor: { userId: string; role: Role }, id: string) {
  const sql = await getSql();
  const [s] = await sql.query<StationRow>(`select ${STATION_COLS} from stations where id = $1 and ($2::bool or owner_id = $3)`, [id, isStaff(actor.role), actor.userId]);
  if (!s) throw new Error("Station not found");
  const variables = await stationVariableNames(id);
  const history = await sql.query<SharingLine>(
    `select id, program, action, at, shared_variables, withheld_variables, steward, license, actor_id
     from data_sharing_log where station_id = $1 order by at desc, id desc limit 200`,
    [id],
  );
  return {
    variables,
    ncar: { on: s.ncar_network, since: s.ncar_joined_at, withheld: s.ncar_withheld ?? [] },
    gdex: { on: s.gdex_consent, since: s.gdex_consent_at, withheld: s.gdex_withheld ?? [], steward: s.gdex_steward, license: s.gdex_license },
    history,
  };
}

/**
 * Choose which variables are NOT shared with a program. The choice is kept even while the program is off (it applies from the moment
 * the station joins); when the program is on, the change goes in the record at once.
 */
export async function setWithheld(actor: { userId: string; role: Role }, id: string, program: SharingProgram, withheld: string[]) {
  const sql = await getSql();
  const [s] = await sql.query<StationRow>(`select ${STATION_COLS} from stations where id = $1 and ($2::bool or owner_id = $3)`, [id, isStaff(actor.role), actor.userId]);
  if (!s) throw new Error("Station not found");
  const clean = [...new Set(withheld.map((v) => v.trim()).filter((v) => /^[A-Za-z0-9_.:-]{1,40}$/.test(v)))].sort();
  const column = program === "ncar" ? "ncar_withheld" : "gdex_withheld";
  await sql.query(`update stations set ${column} = $2 where id = $1`, [id, clean]);
  const on = program === "ncar" ? s.ncar_network : s.gdex_consent;
  if (on) await recordSharing(id, program, "scope", actor.userId);
  // Withholding from NCAR also changes what GDEX gets, so a station in GDEX records that too.
  if (program === "ncar" && s.gdex_consent) await recordSharing(id, "gdex", "scope", actor.userId);
  await audit(actor.userId, `${program}.withheld`, id, { withheld: clean });
  return clean;
}

export async function rotateKey(actor: { userId: string; role: Role }, id: string) {
  const sql = await getSql();
  const k = newStationKey();
  const rows = await sql<{ id: string; name: string; owner_id: string }>`
    update stations set api_key_hash = ${k.hash}, api_key_hint = ${k.hint}
    where id = ${id} and (${isStaff(actor.role)} or owner_id = ${actor.userId}) returning id, name, owner_id`;
  if (!rows[0]) throw new Error("Station not found");
  forgetKeys();
  await audit(actor.userId, "station.rotate_key", id);
  // The old key stopped working, so the owner is told, whoever did it (the owner themselves just get a reminder to flash it).
  void notifyUser(rows[0].owner_id, {
    kind: "key_rotated",
    station: rows[0].name,
    by: rows[0].owner_id === actor.userId ? null : await displayName(actor.userId, "An administrator"),
  });
  return k.key;
}

export async function deleteStation(actor: { userId: string; role: Role }, id: string) {
  const sql = await getSql();
  const rows = await sql<{ id: string; name: string; owner_id: string }>`
    delete from stations where id = ${id} and (${isStaff(actor.role)} or owner_id = ${actor.userId}) returning id, name, owner_id`;
  if (!rows[0]) throw new Error("Station not found");
  await sql`delete from measurements where station_id = ${id}`;
  forgetKeys();
  await audit(actor.userId, "station.delete", id);
  // Only when somebody other than the owner deleted it: the owner needs to know where it went.
  if (rows[0].owner_id !== actor.userId) void notifyUser(rows[0].owner_id, { kind: "station_deleted", station: rows[0].name, by: await displayName(actor.userId, "An administrator") });
}

// ── series ───────────────────────────────────────────────────────────────────

/** Average of one variable over the last few minutes (raw readings). Used for the averaged MRT on the station board. */
export async function recentAverage(stationId: string, metric: string, minutes: number): Promise<{ avg: number | null; n: number }> {
  const sql = await getSql();
  const rows = await sql.query<{ avg: number | null; n: string }>(
    "select avg(value) as avg, count(*)::text as n from measurements where station_id = $1 and metric = $2 and time >= $3",
    [stationId, metric, new Date(Date.now() - minutes * 60_000)],
  );
  return { avg: rows[0]?.avg == null ? null : Number(rows[0].avg), n: Number(rows[0]?.n ?? 0) };
}

/** One variable by the minute (mean per minute), from a time on. For the averaged MRT, which needs the minute-level readings. */
export async function stationMinuteSeries(stationId: string, metric: string, from: Date): Promise<{ t: number; v: number }[]> {
  const sql = await getSql();
  const rows = await sql.query<{ t: string; v: number }>(
    `select (extract(epoch from date_bin('1 minute', time, timestamptz '2000-01-01')) * 1000)::text as t, avg(value) as v
     from measurements where station_id = $1 and metric = $2 and time >= $3 group by 1 order by 1`,
    [stationId, metric, from],
  );
  return rows.map((r) => ({ t: Number(r.t), v: Number(r.v) }));
}

export type SeriesPoint = { t: string; avg: number; min: number; max: number };

/** Pick raw rows for short windows and the hourly rollup for long ones, bucketed so a chart never gets more than ~300 points. */
export async function stationSeries(stationId: string, metric: string, range: Range): Promise<SeriesPoint[]> {
  const sql = await getSql();
  const hours = RANGES[range].hours;
  const from = new Date(Date.now() - hours * 3600_000);
  const bucketSec = Math.max(60, Math.ceil((hours * 3600) / 300 / 60) * 60);
  if (hours <= 48) {
    return sql.query<SeriesPoint>(
      `select date_bin($1::interval, time, timestamptz '2000-01-01') as t,
              avg(value) as avg, min(value) as min, max(value) as max
       from measurements where station_id = $2 and metric = $3 and time >= $4
       group by 1 order by 1`,
      [`${bucketSec} seconds`, stationId, metric, from],
    );
  }
  return sql.query<SeriesPoint>(
    `select date_bin($1::interval, bucket, timestamptz '2000-01-01') as t,
            sum(avg * n) / sum(n) as avg, min(min) as min, max(max) as max
     from measurements_hourly where station_id = $2 and metric = $3 and bucket >= $4
     group by 1 order by 1`,
    [`${Math.max(3600, bucketSec)} seconds`, stationId, metric, from],
  );
}

/** `hide`: variables left out (the ones the owner withholds, when someone other than the owner is reading). */
export async function stationCsv(stationId: string, hours: number, hide: string[] = []): Promise<string> {
  const sql = await getSql();
  const rows = await sql<{ time: string; metric: string; value: number }>`
    select time, metric, value from measurements
    where station_id = ${stationId} and time >= ${new Date(Date.now() - hours * 3600_000)} and not (metric = any(${hide}::text[]))
    order by time desc limit 200000`;
  return ["time,metric,value", ...rows.map((r) => `${new Date(r.time).toISOString()},${r.metric},${r.value}`)].join("\n");
}

// ── admin ────────────────────────────────────────────────────────────────────

export async function adminOverview() {
  const sql = await getSql();
  const [counts] = await sql<{
    stations: number;
    active: number;
    online: number;
    users: number;
    plans: number;
    rows_24h: number;
    rows_total: number;
  }>`
    select
      (select count(*) from stations) as stations,
      (select count(*) from stations where status = 'active') as active,
      (select count(*) from stations where last_seen_at > now() - interval '15 minutes') as online,
      (select count(*) from profiles) as users,
      (select count(*) from plans) as plans,
      (select count(*) from measurements where time > now() - interval '24 hours') as rows_24h,
      (select count(*) from measurements) as rows_total`;
  const timescale = (await sql<{ n: number }>`select count(*) as n from pg_extension where extname = 'timescaledb'`)[0].n > 0;
  const audit = await sql<{ id: number; at: string; actor_id: string | null; action: string; target: string | null }>`
    select id, at, actor_id, action, target from audit_log order by at desc limit 15`;
  return { ...counts, timescale, ingest: ingestStats(), audit };
}

export async function adminStations(q: string, status: string, limit: number, offset: number) {
  const sql = await getSql();
  return sql.query<StationRow & { owner_email: string | null }>(
    `select ${STATION_COLS.split(",").map((c) => `s.${c.trim()}`).join(", ")}, p.email as owner_email
     from stations s left join profiles p on p.user_id = s.owner_id
     where ($1 = '' or s.name ilike '%' || $1 || '%' or s.slug ilike '%' || $1 || '%' or p.email ilike '%' || $1 || '%')
       and ($2 = '' or s.status = $2)
     order by s.created_at desc limit $3 offset $4`,
    [q, status, limit, offset],
  );
}

export async function adminUsers() {
  const sql = await getSql();
  return sql<{ user_id: string; email: string; name: string; role: Role; suspended: boolean; created_at: string; stations: number; plans: number; two_factor: boolean }>`
    select p.user_id, p.email, p.name, p.role, p.suspended, p.created_at,
      coalesce((select u."twoFactorEnabled" from "user" u where u.id = p.user_id), false) as two_factor,
      (select count(*) from stations s where s.owner_id = p.user_id) as stations,
      (select count(*) from plans l where l.user_id = p.user_id) as plans
    from profiles p order by p.created_at desc limit 500`;
}

// ── user management ──────────────────────────────────────────────────────────

export type UserAction =
  | "suspend"
  | "restore"
  | "make_admin"
  | "remove_admin"
  | "revoke_sessions"
  | "reset_password"
  | "reset_2fa"
  | "delete";

/**
 * Who may act on whom. Admins manage plain users. Only a super-admin touches
 * admins. Nobody manages themselves here, and super-admins are managed only
 * through the environment (SUPERADMIN_EMAILS), so the last one can't be removed.
 */
async function manageable(actor: { userId: string; role: Role }, userId: string) {
  if (userId === actor.userId) throw new Error("You can't change your own account from the console");
  const sql = await getSql();
  const rows = await sql<{ user_id: string; email: string; name: string; role: Role }>`select user_id, email, name, role from profiles where user_id = ${userId}`;
  const t = rows[0];
  if (!t) throw new Error("User not found");
  if (t.role === "superadmin") throw new Error("Super-admins can't be changed from the console");
  if (t.role === "admin" && actor.role !== "superadmin") throw new Error("Only a super-admin can manage administrators");
  return t;
}

export async function adminUserAction(
  actor: { userId: string; role: Role },
  userId: string,
  action: UserAction,
): Promise<{ tempPassword?: string }> {
  const sql = await getSql();
  const t = await manageable(actor, userId);
  let out: { tempPassword?: string } = {};
  switch (action) {
    case "suspend":
      await sql`update profiles set suspended = true where user_id = ${userId}`;
      await sql`delete from "session" where "userId" = ${userId}`;
      break;
    case "restore":
      await sql`update profiles set suspended = false where user_id = ${userId}`;
      break;
    case "make_admin":
    case "remove_admin":
      if (actor.role !== "superadmin") throw new Error("Only a super-admin can change roles");
      await sql`update profiles set role = ${action === "make_admin" ? "admin" : "user"} where user_id = ${userId}`;
      break;
    case "revoke_sessions":
      await sql`delete from "session" where "userId" = ${userId}`;
      break;
    case "reset_password": {
      const { randomBytes } = await import("node:crypto");
      const { auth } = await import("@/lib/auth/server");
      const temp = randomBytes(9).toString("base64url");
      const ctx = await auth.$context;
      const hash = await ctx.password.hash(temp);
      const done = await sql<{ id: string }>`update "account" set password = ${hash} where "userId" = ${userId} and "providerId" = 'credential' returning id`;
      if (!done[0]) throw new Error("This person signs in another way and has no password to reset");
      await sql`delete from "session" where "userId" = ${userId}`;
      out = { tempPassword: temp };
      break;
    }
    case "reset_2fa":
      // For someone who lost their phone and their backup codes: turn their second step off so they can sign in with
      // the password and enrol again. An administrator who is reset cannot act as one until they enrol again.
      await sql`delete from "twoFactor" where "userId" = ${userId}`;
      await sql`update "user" set "twoFactorEnabled" = false where id = ${userId}`;
      await sql`delete from "session" where "userId" = ${userId}`;
      break;
    case "delete":
      await sql`delete from measurements where station_id in (select id from stations where owner_id = ${userId})`;
      await sql`delete from stations where owner_id = ${userId}`;
      await sql`delete from plans where user_id = ${userId}`;
      await sql`delete from known_devices where user_id = ${userId}`;
      await sql`delete from profiles where user_id = ${userId}`;
      await sql`delete from "user" where id = ${userId}`; // sessions + accounts cascade
      forgetKeys();
      break;
  }
  await audit(actor.userId, `user.${action}`, userId, { email: t.email });
  // Tell the person it happened to (never anyone else, and never holding up the action: see notify.server.ts).
  const person = { email: t.email, name: t.name };
  if (action === "make_admin" && t.role === "user") void notifyAddress(person, { kind: "admin_granted", by: await displayName(actor.userId, "A super-admin") });
  else if (action === "remove_admin" && t.role === "admin") void notifyAddress(person, { kind: "admin_removed", by: await displayName(actor.userId, "A super-admin") });
  else if (action === "suspend") void notifyAddress(person, { kind: "suspended" });
  else if (action === "restore") void notifyAddress(person, { kind: "restored" });
  else if (action === "reset_2fa") void notifyAddress(person, { kind: "two_factor_reset" });
  return out;
}

export async function adminUserDetail(userId: string) {
  const sql = await getSql();
  const stations = await sql<{ slug: string; name: string; status: string; last_seen_at: string | null }>`
    select slug, name, status, last_seen_at from stations where owner_id = ${userId} order by created_at desc limit 50`;
  const plans = await sql<{ id: string; name: string; updated_at: string }>`
    select id, name, updated_at from plans where user_id = ${userId} order by updated_at desc limit 50`;
  const sessions = await sql<{ n: number }>`select count(*) as n from "session" where "userId" = ${userId} and "expiresAt" > now()`;
  return { stations, plans, activeSessions: sessions[0].n };
}

// ── network map ──────────────────────────────────────────────────────────────

export type MapStation = {
  slug: string;
  name: string;
  latitude: number;
  longitude: number;
  elevation_m: number | null;
  state: "online" | "delayed" | "offline" | "waiting";
  last_seen_at: string | null;
  ncar: boolean;
  mine: boolean;
  source: "device" | "chords";
  remote: { portal: string; instrumentId: number } | null;
  values: Record<string, { v: number; t: string }>;
};

const ONLINE_MS = 15 * 60_000;
const DELAYED_MS = 6 * 3600_000;

export function stationState(lastSeen: string | null, now = Date.now()): MapStation["state"] {
  if (!lastSeen) return "waiting";
  const age = now - new Date(lastSeen).getTime();
  return age <= ONLINE_MS ? "online" : age <= DELAYED_MS ? "delayed" : "offline";
}

/**
 * Everything the map may draw for this viewer: shared stations, plus the viewer's own.
 * Coordinates are published as given, so owners should place a station where they are happy to show it.
 */
export async function mapStations(viewer: { userId: string; role: Role } | null): Promise<MapStation[]> {
  const sql = await getSql();
  const rows = await sql.query<StationRow>(
    `select ${STATION_COLS} from stations
     where latitude is not null and longitude is not null and status = 'active'
       and (is_public or ($1::text is not null and owner_id = $1))
     order by last_seen_at desc nulls last limit 2000`,
    [viewer?.userId ?? null],
  );
  const now = Date.now();
  return rows.map((s) => ({
    slug: s.slug,
    name: s.name,
    latitude: s.latitude as number,
    longitude: s.longitude as number,
    elevation_m: s.elevation_m,
    state: stationState(s.last_seen_at, now),
    last_seen_at: s.last_seen_at,
    ncar: s.ncar_network,
    mine: Boolean(viewer && s.owner_id === viewer.userId),
    source: s.source,
    remote: s.remote ? { portal: s.remote.portal, instrumentId: s.remote.instrumentId } : null,
    // Someone else's station shows only the variables its owner shares with the network; the owner sees all of their own.
    values: viewer && s.owner_id === viewer.userId ? (s.last_values ?? {}) : Object.fromEntries(Object.entries(s.last_values ?? {}).filter(([k]) => !(s.ncar_withheld ?? []).includes(k))),
  }));
}

/** A station's position, as reported by the device itself (gateway position packets). */
export async function setStationPosition(
  stationId: string,
  p: { latitude?: number; longitude?: number; elevation?: number },
) {
  const sql = await getSql();
  await sql.query(
    `update stations set latitude = coalesce($2, latitude), longitude = coalesce($3, longitude),
       elevation_m = coalesce($4, elevation_m) where id = $1`,
    [stationId, p.latitude ?? null, p.longitude ?? null, p.elevation ?? null],
  );
}

// ── database console (admin) ─────────────────────────────────────────────────

/** Tables staff may browse. Secret columns (key hashes, remote keys) are never selected. */
export const BROWSABLE: Record<string, { columns: string[]; order: string }> = {
  stations: {
    columns: ["slug", "name", "owner_id", "status", "is_public", "ncar_network", "latitude", "longitude", "source", "last_seen_at", "created_at"],
    order: "created_at desc",
  },
  profiles: { columns: ["email", "name", "role", "suspended", "created_at"], order: "created_at desc" },
  plans: { columns: ["name", "user_id", "config_id", "station_count", "updated_at"], order: "updated_at desc" },
  measurements: { columns: ["time", "station_id", "metric", "value"], order: "time desc" },
  audit_log: { columns: ["at", "actor_id", "action", "target"], order: "at desc" },
  variables: { columns: ["shortname", "name", "units", "category", "builtin"], order: "shortname asc" },
  forecast_runs: { columns: ["id", "station_id", "status", "backend", "lead_hours", "created_at"], order: "created_at desc" },
  credit_forecasts: { columns: ["station_id", "variable", "init_time", "valid_time", "value"], order: "valid_time desc" },
  data_consent: { columns: ["owner_id", "station_id", "steward", "scope", "gdex", "recorded_at"], order: "recorded_at desc" },
  collective_members: { columns: ["name", "area", "offers", "created_at"], order: "created_at desc" },
};

export async function adminDatabase() {
  const sql = await getSql();
  const tables: { name: string; rows: number }[] = [];
  for (const name of Object.keys(BROWSABLE)) {
    try {
      const [r] = await sql.query<{ n: number }>(`select count(*)::int as n from ${name}`);
      tables.push({ name, rows: r.n });
    } catch {
      /* a table from a migration that has not run yet */
    }
  }
  const [size] = await sql.query<{ bytes: number }>(`select pg_database_size(current_database())::float8 as bytes`).catch(() => [{ bytes: 0 }]);
  const [range] = await sql.query<{ first: string | null; last: string | null }>(
    `select min(time) as first, max(time) as last from measurements`,
  );
  const [ver] = await sql.query<{ v: string }>(`select version() as v`);
  return { tables, bytes: size?.bytes ?? 0, first: range?.first ?? null, last: range?.last ?? null, version: ver.v };
}

export async function adminTableRows(table: string, limit: number, offset: number) {
  const t = BROWSABLE[table];
  if (!t) throw new Error("Unknown table");
  const sql = await getSql();
  const rows = await sql.query<Record<string, unknown>>(
    `select ${t.columns.join(", ")} from ${table} order by ${t.order} limit $1 offset $2`,
    [Math.min(Math.max(limit, 1), 500), Math.max(offset, 0)],
  );
  // Everything crosses the wire as display text, so dates, arrays and booleans all render the same way.
  const show = (v: unknown): string =>
    v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.join(", ") : String(v);
  return {
    columns: t.columns,
    rows: rows.map((r) => Object.fromEntries(t.columns.map((c) => [c, show(r[c])])) as Record<string, string>),
  };
}
