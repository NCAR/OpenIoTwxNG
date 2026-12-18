/**
 * Outgoing email (server-only): the one place that knows how to reach the mail server. The contact page and the account
 * emails (confirm your address, reset your password) both send through it.
 *
 * Settings, all optional:
 *   SMTP_URL     everything in one, e.g. smtp://vdir.ucar.edu:25 (smtps:// for port 465; user:password@ when it needs a login)
 *               SMTP_URL=json: builds each message and sends it nowhere (for tests and trying things out)
 *   SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_SECURE   the same, split up
 *   SUPPORT_FROM the From address (defaults to the SMTP user, or no-reply@<the site's host>)
 *
 * With neither SMTP_URL nor SMTP_HOST email is simply off: nothing throws, callers are told it was not sent.
 */
import nodemailer from "nodemailer";
import { mailConfigured } from "@/lib/security/policy";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type SmtpOptions = Parameters<typeof nodemailer.createTransport>[0];

export function smtpOptions(): SmtpOptions | null {
  const url = (process.env.SMTP_URL ?? "").trim();
  const timeouts = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 };
  if (url === "json:") return { jsonTransport: true } as unknown as SmtpOptions;
  if (url) return { url, ...timeouts } as unknown as SmtpOptions;
  const host = (process.env.SMTP_HOST ?? "").trim();
  if (!host) return null;
  const port = Number(process.env.SMTP_PORT) || 587;
  const user = (process.env.SMTP_USER ?? "").trim();
  return {
    host,
    port,
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "1" || process.env.SMTP_SECURE === "true" : port === 465,
    ...(user ? { auth: { user, pass: process.env.SMTP_PASS ?? "" } } : {}),
    ...timeouts,
  } as unknown as SmtpOptions;
}

/** Can this server send email at all? */
export const mailEnabled = (): boolean => mailConfigured(process.env);

export function fromAddress(): string {
  const set = (process.env.SUPPORT_FROM ?? "").trim();
  if (set) return set;
  const user = (process.env.SMTP_USER ?? "").trim();
  if (EMAIL.test(user)) return user;
  try {
    return `no-reply@${new URL(process.env.BETTER_AUTH_URL ?? "http://localhost").hostname}`;
  } catch {
    return "no-reply@localhost";
  }
}

export type Outgoing = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Where an answer to this email should go (the From address is a no-reply one). */
  replyTo?: string;
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
};

/** Send one message. Never throws: the result says whether it was handed to the mail server. */
export async function deliver(m: Outgoing): Promise<{ ok: boolean; error: string }> {
  const options = smtpOptions();
  if (!options) return { ok: false, error: "SMTP is not configured (set SMTP_URL or SMTP_HOST)." };
  try {
    const transport = nodemailer.createTransport(options);
    await transport.sendMail({
      from: fromAddress(),
      to: m.to,
      subject: m.subject,
      text: m.text,
      ...(m.html ? { html: m.html } : {}),
      ...(m.replyTo ? { replyTo: m.replyTo } : {}),
      ...(m.attachments?.length ? { attachments: m.attachments } : {}),
    });
    transport.close();
    return { ok: true, error: "" };
  } catch (e) {
    return { ok: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 300) };
  }
}
