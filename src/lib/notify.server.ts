/**
 * Sends the "something changed on your account" emails (auth/notices.ts) to the one person they are about. Server-only.
 *
 * Sending never gets in the way: every function here swallows its own errors (and logs them), does nothing when the
 * site has no mail server, and callers do not wait for it (`void notifyUser(...)`). The change itself has already happened.
 */
import { getSql } from "@/lib/db";
import { deliver, mailEnabled } from "@/lib/mail.server";
import { noticeFor, type NoticeEvent } from "@/lib/auth/notices";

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

/** Email an account holder by user id. Never throws. */
export async function notifyUser(userId: string, event: NoticeEvent): Promise<void> {
  try {
    if (!mailEnabled()) return;
    const sql = await getSql();
    const rows = await sql<{ email: string; name: string }>`select email, name from profiles where user_id = ${userId}`;
    if (rows[0]) await notifyAddress(rows[0], event);
  } catch (e) {
    console.error(`[notice] the "${event.kind}" email failed: ${e instanceof Error ? e.message : e}`);
  }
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
