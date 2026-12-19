/**
 * The "something changed" emails. One place that says what each event is called and what the message says. Each goes only to
 * the person it is about, and none can be switched off: they are about security or access. Pure: no I/O (notices.test.ts).
 * Sending is in notify.server.ts.
 *
 * Rules: the message says what happened, who did it when that helps, and what to do if it was not expected. Names are
 * cleaned and escaped by noticeMail. Nothing secret ever goes in (no passwords, keys or links that sign anyone in).
 */
import { cleanName, noticeMail, type AuthMail } from "./messages.ts";

export type NoticeEvent =
  // Administrator rights
  | { kind: "admin_granted"; by: string }
  | { kind: "admin_removed"; by: string }
  // The account
  | { kind: "suspended" }
  | { kind: "restored" }
  | { kind: "two_factor_reset" }
  | { kind: "two_factor_on" }
  | { kind: "two_factor_off" }
  // Teams
  | { kind: "team_removed"; team: string; by: string }
  | { kind: "team_role"; team: string; role: "leader" | "member" }
  // Stations
  | { kind: "key_rotated"; station: string; by: string | null };

export type NoticeKind = NoticeEvent["kind"];

const AFTER = "If this was not expected, please tell us through the contact page.";

export function noticeFor(e: NoticeEvent, name: string | null | undefined, origin?: string): AuthMail {
  const site = origin ? origin.replace(/\/+$/, "") : "";
  const at = (path: string) => (site ? `${site}${path}` : undefined);
  const c = (s: string) => cleanName(s) || "someone";
  const mail = (subject: string, paragraphs: string[], extra: { path?: string; button?: string; note?: string } = {}) =>
    noticeMail({ name, subject, paragraphs, link: extra.path ? at(extra.path) : undefined, button: extra.button, note: extra.note ?? AFTER, origin });

  switch (e.kind) {
    case "admin_granted":
      return mail("You are now an administrator on OpenIoTwx", [
        `${c(e.by)} gave your OpenIoTwx account administrator rights.`,
        "An administrator can open the admin console, see every station and answer support messages. With that comes care: other people's data is private, and the console records what you do.",
        "Administrators must use two-step sign-in. If you have not turned it on yet, do that first. Until then the console stays closed to you.",
      ], { path: "/account", button: "Open my account" });
    case "admin_removed":
      return mail("Your administrator rights were removed", [
        `${c(e.by)} removed the administrator rights from your OpenIoTwx account.`,
        "You can still use your own account, stations and plans as before. The admin console is closed to you now.",
      ]);
    case "suspended":
      return mail("Your OpenIoTwx account was suspended", [
        "An administrator suspended your OpenIoTwx account and signed you out everywhere. Your stations and data are kept, but you cannot sign in until the suspension is lifted.",
        "If you think this is a mistake, write to us through the contact page and we will look at it.",
      ], { note: "" });
    case "restored":
      return mail("Your OpenIoTwx account is active again", [
        "An administrator lifted the suspension on your OpenIoTwx account. You can sign in again.",
      ], { path: "/login", button: "Sign in" });
    case "two_factor_reset":
      return mail("Two-step sign-in was reset on your account", [
        "An administrator turned off two-step sign-in for your OpenIoTwx account, usually because a phone and its backup codes were lost, and signed you out everywhere.",
        "Sign in with your password, then set two-step sign-in up again on your account page.",
      ], { path: "/account", button: "Open my account" });
    case "two_factor_on":
      return mail("Two-step sign-in is on", [
        "Two-step sign-in is now turned on for your OpenIoTwx account. From now on you need a code from your authenticator app, as well as your password, to sign in.",
        "Keep your backup codes somewhere safe.",
      ]);
    case "two_factor_off":
      return mail("Two-step sign-in was turned off", [
        "Two-step sign-in was turned off for your OpenIoTwx account. Your password alone can sign in now.",
      ], { note: "If you did not do this, change your password right away and tell us through the contact page." });
    case "team_removed":
      return mail("You were removed from a team", [
        `${c(e.by)} removed you from the team "${c(e.team)}". Your own plans and stations stay yours, and they are no longer shared with that team.`,
      ]);
    case "team_role":
      return mail("Your role in a team changed", [
        e.role === "leader"
          ? `You are now a leader of the team "${c(e.team)}". You can invite people, change roles and manage the team's plans and stations.`
          : `You are now a member of the team "${c(e.team)}". You can still see its plans and stations and take tasks.`,
      ], { path: "/teams", button: "Open my teams" });
    case "key_rotated":
      return mail("A station key was replaced", [
        e.by
          ? `${c(e.by)} replaced the key of your station "${c(e.station)}".`
          : `The key of your station "${c(e.station)}" was replaced.`,
        "The old key stopped working. The station sends no data until it is given the new key: flash it again or enter the new key on the Pi gateway.",
      ], { path: "/account", button: "Open my stations" });
  }
}
