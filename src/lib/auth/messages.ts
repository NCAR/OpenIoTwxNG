/**
 * The two emails an account gets: "confirm your email address" and "reset your password".
 * Plain functions with no I/O (messages.test.ts). Each returns a subject, a plain-text body and a small HTML body.
 *
 * What goes in: the person's name (escaped, never in the subject), the link, and how long it works. What stays out:
 * anything else about the account. The links carry the secret, so they are never logged (see server.ts).
 */
export type AuthMail = { subject: string; text: string; html: string };

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** A name that is safe on one line: no control characters, no newlines, not absurdly long. */
export function cleanName(name: string | null | undefined): string {
  // eslint-disable-next-line no-control-regex
  return String(name ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 60);
}

/** Only web links may go into a message; anything else (javascript:, data:) is refused. */
export function safeLink(url: string): string {
  const u = new URL(url);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Not a web link");
  return u.href;
}

const hello = (name: string) => (name ? `Hi ${name},` : "Hello,");
const helloHtml = (name: string) => (name ? `Hi ${esc(name)},` : "Hello,");

const duration = (minutes: number) => (minutes % 60 === 0 ? `${minutes / 60} hour${minutes === 60 ? "" : "s"}` : `${minutes} minutes`);

// Where the site lives, for the logo and links in the signature. Taken from the message's own link when it has one.
const LIVE_SITE = "https://openiotwx.k8s.ucar.edu";
function originOf(url?: string): string {
  try {
    return url ? new URL(safeLink(url)).origin : LIVE_SITE;
  } catch {
    return LIVE_SITE;
  }
}

const ADDRESS = ["NCAR Mesa Lab", "1850 Table Mesa Drive", "Boulder, CO 80305"];

/** The same signature on every message: the NSF NCAR logo, the project, its address, and the support page. */
function signatureHtml(origin: string): string {
  const o = esc(origin);
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:28px;border-top:1px solid #d5dce6;padding-top:16px;width:100%">
<tr><td style="font-size:13px;line-height:1.5;color:#5b6b69">
<img src="${o}/email/nsf-ncar.png" width="200" height="59" alt="NSF NCAR, operated by UCAR" style="display:block;border:0;margin-bottom:10px">
<strong style="color:#1b2b2a">OpenIoTwx</strong><br>
<a href="${o}" style="color:#1649c9">${o.replace(/^https?:\/\//, "")}</a><br>
${ADDRESS.map(esc).join("<br>")}<br>
<span style="display:block;margin-top:8px">Any questions? <a href="${o}/contact" style="color:#1649c9">Contact support</a>.</span>
</td></tr></table>`;
}

function signatureText(origin: string): string {
  return `OpenIoTwx
${origin}
${ADDRESS.join(", ")}
Any questions? Contact support: ${origin}/contact
`;
}

function frame(bodyHtml: string, link: string, button: string, note = ""): string {
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:32rem;margin:0;padding:16px;color:#1b2b2a">
${bodyHtml}
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#1649c9;color:#ffffff;padding:12px 22px;border-radius:999px;text-decoration:none;display:inline-block">${esc(button)}</a></p>
<p style="font-size:13px;color:#5b6b69">Or paste this address into your browser:<br><span style="word-break:break-all">${esc(link)}</span></p>
${note ? `<p style="font-size:13px;color:#5b6b69">${esc(note)}</p>\n` : ""}${signatureHtml(originOf(link))}
</div>`;
}

export function verificationMail(i: { name?: string | null; url: string; minutes: number }): AuthMail {
  const name = cleanName(i.name);
  const link = safeLink(i.url);
  const valid = duration(i.minutes);
  return {
    subject: "Confirm your email address for OpenIoTwx",
    text: `${hello(name)}

Thanks for creating an OpenIoTwx account. Please confirm that this is your email address by opening this link (it works for ${valid}):

${link}

Until you do, you can sign in and plan your system, but you cannot register stations.

If you did not create an account, you can ignore this message. Nothing happens unless the link is opened.

${signatureText(originOf(link))}`,
    html: frame(
      `<p>${helloHtml(name)}</p>
<p>Thanks for creating an OpenIoTwx account. Please confirm that this is your email address. The link works for ${esc(valid)}.</p>
<p>Until you do, you can sign in and plan your system, but you cannot register stations.</p>`,
      link,
      "Confirm my email address",
      "If you did not create an account, ignore this message. Nothing happens unless the link is opened."),
  };
}

export function resetMail(i: { name?: string | null; url: string; minutes: number }): AuthMail {
  const name = cleanName(i.name);
  const link = safeLink(i.url);
  const valid = duration(i.minutes);
  return {
    subject: "Reset your OpenIoTwx password",
    text: `${hello(name)}

Someone asked to reset the password of your OpenIoTwx account. To choose a new one, open this link (it works once, for ${valid}):

${link}

If you did not ask for this, ignore this message: your password has not changed and nobody can use the link without this email.
Setting a new password signs you out everywhere. If your account uses two-step sign-in, that stays on.

${signatureText(originOf(link))}`,
    html: frame(
      `<p>${helloHtml(name)}</p>
<p>Someone asked to reset the password of your OpenIoTwx account. To choose a new one, use the button below. The link works once, for ${esc(valid)}.</p>
<p>Setting a new password signs you out everywhere. If your account uses two-step sign-in, that stays on.</p>`,
      link,
      "Choose a new password",
      "If you did not ask for this, ignore this message: your password has not changed."),
  };
}

/** After a password was reset: a notice with no secret link in it, so a stolen mailbox cannot use it for anything. */
export function passwordChangedMail(i: { name?: string | null }): AuthMail {
  const name = cleanName(i.name);
  return {
    subject: "Your OpenIoTwx password was changed",
    text: `${hello(name)}

The password of your OpenIoTwx account was just changed using a reset link, and every session was signed out.

If that was you, there is nothing to do. If it was not, use "Forgot your password?" on the sign-in page to choose a new one right away, and tell us through the contact page.

${signatureText(originOf())}`,
    html: `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:32rem;margin:0;padding:16px;color:#1b2b2a">
<p>${helloHtml(name)}</p>
<p>The password of your OpenIoTwx account was just changed using a reset link, and every session was signed out.</p>
<p>If that was you, there is nothing to do. If it was not, use "Forgot your password?" on the sign-in page to choose a new one right away, and tell us through the contact page.</p>
${signatureHtml(originOf())}
</div>`,
  };
}

/**
 * An invitation to join a team. Names go in escaped and never in the subject; the team name is cleaned like a name. The link is the only
 * secret in it. Nothing in the message says what the team's plans contain.
 */
export function teamInviteMail(i: { inviter?: string | null; team: string; url: string; days: number }): AuthMail {
  const inviter = cleanName(i.inviter);
  const team = cleanName(i.team) || "a team";
  const link = safeLink(i.url);
  const who = inviter || "Someone";
  return {
    subject: "You are invited to a team on OpenIoTwx",
    text: `Hello,

${who} invited you to join the team "${team}" on OpenIoTwx, to plan and set up a weather station together.

Open this link, sign in (or create an account) with this email address, and you are in. It works once, for ${i.days} days:

${link}

If you were not expecting this, ignore this message. Nothing happens unless the link is opened.

${signatureText(originOf(link))}`,
    html: frame(
      `<p>Hello,</p>
<p>${esc(who)} invited you to join the team <strong>${esc(team)}</strong> on OpenIoTwx, to plan and set up a weather station together.</p>
<p>Use the button, sign in (or create an account) with this email address, and you are in. The link works once, for ${i.days} days.</p>`,
      link,
      "Join the team",
      "If you were not expecting this, ignore this message. Nothing happens unless the link is opened."),
  };
}

/**
 * An answer from the support team to someone who wrote through the contact page. The admin's text goes in as plain text (escaped, line breaks
 * kept), then the person's own message quoted underneath so the thread reads on its own, then the same signature as every other message.
 */
export function supportReplyMail(i: { name?: string | null; body: string; original: string; topic: string; sent?: string; origin?: string }): AuthMail {
  const name = cleanName(i.name);
  const origin = originOf(i.origin);
  const body = i.body.trim();
  const original = i.original.trim();
  const when = i.sent ? new Date(i.sent).toUTCString() : "";
  const quote = original.split("\n").map((l) => `> ${l}`).join("\n");
  const topic = cleanName(i.topic) || "your message";
  return {
    subject: `Re: ${topic}`.slice(0, 120),
    text: `${hello(name)}

${body}

${when ? `On ${when} you wrote:` : "You wrote:"}
${quote}

${signatureText(origin)}`,
    html: `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:32rem;margin:0;padding:16px;color:#1b2b2a">
<p>${helloHtml(name)}</p>
<div style="white-space:pre-wrap">${esc(body)}</div>
<div style="margin:24px 0 0;padding:8px 14px;border-left:3px solid #c5d0e6;color:#5b6b69;font-size:13px">
<p style="margin:0 0 4px">${when ? `On ${esc(when)} you wrote:` : "You wrote:"}</p>
<div style="white-space:pre-wrap">${esc(original)}</div>
</div>
${signatureHtml(origin)}
</div>`,
  };
}

/**
 * A plain notice: some paragraphs, and optionally one button. Used for the "something changed on your account" emails
 * (see notices.ts). Paragraphs are plain text: escaped here, never trusted as HTML. The subject is kept to one clean line.
 */
export function noticeMail(i: { name?: string | null; subject: string; paragraphs: string[]; link?: string; button?: string; note?: string; origin?: string }): AuthMail {
  const name = cleanName(i.name);
  const link = i.link ? safeLink(i.link) : "";
  const origin = originOf(i.origin ?? link);
  const paragraphs = i.paragraphs.map((p) => p.trim()).filter(Boolean);
  // eslint-disable-next-line no-control-regex
  const subject = i.subject.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 120);
  const textLink = link && i.button ? `${i.button}: ${link}\n\n` : "";
  const textNote = i.note ? `${i.note}\n\n` : "";
  const button = link && i.button
    ? `<p style="margin:24px 0"><a href="${esc(link)}" style="background:#1649c9;color:#ffffff;padding:12px 22px;border-radius:999px;text-decoration:none;display:inline-block">${esc(i.button)}</a></p>\n`
    : "";
  return {
    subject,
    text: `${hello(name)}

${paragraphs.join("\n\n")}

${textLink}${textNote}${signatureText(origin)}`,
    html: `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:32rem;margin:0;padding:16px;color:#1b2b2a">
<p>${helloHtml(name)}</p>
${paragraphs.map((p) => `<p>${esc(p)}</p>`).join("\n")}
${button}${i.note ? `<p style="font-size:13px;color:#5b6b69">${esc(i.note)}</p>\n` : ""}${signatureHtml(origin)}
</div>`,
  };
}
