/**
 * Sends the "something changed on your account" emails (auth/notices.ts) to the one person they are about. Server-only.
 *
 * Sending never gets in the way: every function here swallows its own errors (and logs them), does nothing when the
 * site has no mail server, and callers do not wait for it (`void notifyUser(...)`). The change itself has already happened.
 * Optional notices (noticePref) are skipped for people who switched them off on the account page.
 */
import { getSql } from "@/lib/db";
import { deliver, mailEnabled } from "@/lib/mail.server";
import { describeDevice } from "@/lib/auth/device";
import { noticeFor, noticePref, type NoticeEvent } from "@/lib/auth/notices";

function siteOrigin(): string | undefined {
  try {
    return new URL(process.env.BETTER_AUTH_URL ?? "").origin;
  } catch {
    return undefined;
  }
}

/** Email one address. Never throws. */
export async function notifyAddress(to: { email: string; name?: string | null }, event: NoticeEvent): Promise<void> {
  try {
    if (!mailEnabled() || !to.email) return;
    const message = noticeFor(event, to.name, siteOrigin());
    const r = await deliver({ to: to.email, ...message });
    if (!r.ok) console.error(`[notice] the "${event.kind}" email could not be sent: ${r.error}`);
  } catch (e) {
    console.error(`[notice] the "${event.kind}" email failed: ${e instanceof Error ? e.message : e}`);
  }
}

type Who = { email: string; name: string; notify_team: boolean; notify_silent: boolean; notify_signin: boolean };

/** Email an account holder by user id, unless the notice is optional and they switched it off. Never throws. */
export async function notifyUser(userId: string, event: NoticeEvent): Promise<void> {
  try {
    if (!mailEnabled()) return;
    const sql = await getSql();
    const rows = await sql<Who>`select email, name, notify_team, notify_silent, notify_signin from profiles where user_id = ${userId} and not suspended`;
    const who = rows[0];
    if (!who) return;
    const pref = noticePref(event.kind);
    if (pref && !who[pref]) return;
    await notifyAddress(who, event);
  } catch (e) {
    console.error(`[notice] the "${event.kind}" email failed: ${e instanceof Error ? e.message : e}`);
  }
}

/** The same notice to several people (a team's members), a few at a time. Never throws. */
export async function notifyUsers(userIds: string[], event: NoticeEvent): Promise<void> {
  for (const id of [...new Set(userIds)].slice(0, 50)) await notifyUser(id, event);
}

/** The display name of an account, for "<name> removed you ...". Falls back to a plain word, never to an email address. */
export async function displayName(userId: string, fallback = "An administrator"): Promise<string> {
  try {
    const sql = await getSql();
    const rows = await sql<{ name: string }>`select name from profiles where user_id = ${userId}`;
    return (rows[0]?.name ?? "").trim() || fallback;
  } catch {
    return fallback;
  }
}

/**
 * A session was just created (someone signed in or signed up). The first device an account ever signs in from is only
 * remembered. A kind of browser and system we have not seen for this account is remembered and, for people who asked for it,
 * emailed about. Never throws.
 */
export async function noteSignIn(session: { userId: string; userAgent?: string | null; ipAddress?: string | null }): Promise<void> {
  try {
    const sql = await getSql();
    const device = describeDevice(session.userAgent);
    const had = await sql<{ n: number }>`select count(*)::int as n from known_devices where user_id = ${session.userId}`;
    const row = await sql<{ fresh: boolean }>`
      insert into known_devices (user_id, device) values (${session.userId}, ${device})
      on conflict (user_id, device) do update set last_seen = now()
      returning (xmax = 0) as fresh`;
    if (!row[0]?.fresh || !(had[0]?.n > 0)) return;
    const address = (session.ipAddress ?? "").replace(/[^0-9a-fA-F:.]/g, "").slice(0, 45) || null;
    await notifyUser(session.userId, { kind: "new_device", device, when: new Date().toUTCString(), address });
  } catch (e) {
    console.error(`[notice] sign-in check skipped: ${e instanceof Error ? e.message : e}`);
  }
}
