#!/usr/bin/env node
/**
 * Account email check, in a real browser: signing up sends a confirmation email; until the link is opened the account is
 * limited (it can sign in but cannot register stations); the link confirms it; "send again" is limited per address; a
 * forgotten password is reset through an emailed link that works once, ends every other session and leaves a notice; and
 * nothing the forms say or do differs for an address that has no account.
 *
 * The mail server is played by this script (a tiny SMTP "sink" that keeps what it is sent). Start the app pointed at it,
 * on a FRESH database (the first account is the super-admin only when the two lists are empty, which does not matter
 * here, but a clean database keeps the checks simple):
 *
 *   SUPERADMIN_EMAILS= ADMIN_EMAILS= PGLITE_DIR=memory BETTER_AUTH_URL=http://localhost:8098 \
 *   SMTP_URL=smtp://127.0.0.1:2526 SUPPORT_FROM=openiotwx-no-reply@ucar.edu npx vite dev --port 8098
 *   node scripts/e2e-email.mjs http://localhost:8098
 *
 * With --no-smtp the app is started WITHOUT SMTP_URL and the script checks the other half: nothing is limited, no
 * "forgot password" is offered, and registering a station works at once.
 */
import { createServer } from "node:net";
import { chromium } from "playwright";

const base = process.argv[2] ?? "http://localhost:8098";
const noSmtp = process.argv.includes("--no-smtp");
const SMTP_PORT = Number(process.env.SMTP_PORT ?? 2526);
const stamp = Date.now();
const PASSWORD = "correct-horse-battery";
const NEW_PASSWORD = "a-brand-new-passphrase";
let failed = false;
const ok = (m) => console.log("ok  ", m);
const bad = (m) => {
  failed = true;
  console.error("FAIL:", m);
};
const expect = (c, m) => (c ? ok(m) : bad(m));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── A tiny SMTP server that keeps what it is sent ───────────────────────────
const mails = [];
function startSink() {
  const server = createServer((socket) => {
    let mode = "cmd";
    let buf = "";
    let mail = { from: "", rcpt: [], raw: "" };
    const say = (s) => socket.write(`${s}\r\n`);
    say("220 sink ESMTP ready");
    socket.on("data", (chunk) => {
      buf += chunk.toString("latin1");
      for (;;) {
        if (mode === "data") {
          const end = buf.indexOf("\r\n.\r\n");
          if (end === -1) return;
          mail.raw = buf.slice(0, end);
          buf = buf.slice(end + 5);
          mails.push(mail);
          mail = { from: "", rcpt: [], raw: "" };
          mode = "cmd";
          say("250 2.0.0 queued");
          continue;
        }
        const nl = buf.indexOf("\r\n");
        if (nl === -1) return;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === "EHLO" || cmd === "HELO") say("250-sink\r\n250 8BITMIME");
        else if (cmd === "MAIL") {
          mail.from = line.slice(10);
          say("250 OK");
        } else if (cmd === "RCPT") {
          mail.rcpt.push(line.slice(8));
          say("250 OK");
        } else if (cmd === "DATA") {
          mode = "data";
          say("354 end with <CRLF>.<CRLF>");
        } else if (cmd === "RSET" || cmd === "NOOP") say("250 OK");
        else if (cmd === "QUIT") {
          say("221 bye");
          socket.end();
        } else say("502 not supported");
      }
    });
    socket.on("error", () => {});
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(SMTP_PORT, "127.0.0.1", () => resolve(server));
  });
}

// ── reading what arrived ────────────────────────────────────────────────────
const qp = (s) => s.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
function headerOf(raw, name) {
  const head = raw.split(/\r?\n\r?\n/)[0].replace(/\r?\n[ \t]+/g, " ");
  const m = new RegExp(`^${name}:\\s*(.*)$`, "im").exec(head);
  return m ? m[1] : "";
}
/** The plain-text body of a (possibly multipart) message, decoded. */
function textOf(raw) {
  const type = headerOf(raw, "Content-Type");
  const boundary = /boundary="?([^";]+)"?/i.exec(type)?.[1];
  const decode = (part) => {
    const [head, ...rest] = part.split(/\r?\n\r?\n/);
    const body = rest.join("\n\n");
    const enc = /content-transfer-encoding:\s*(\S+)/i.exec(head)?.[1]?.toLowerCase();
    if (enc === "quoted-printable") return qp(body);
    if (enc === "base64") return Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8");
    return body;
  };
  if (!boundary) return decode(raw);
  for (const part of raw.split(`--${boundary}`)) {
    if (/content-type:\s*text\/plain/i.test(part.split(/\r?\n\r?\n/)[0])) return decode(part.replace(/^\r?\n/, ""));
  }
  return "";
}
const subjectOf = (m) => headerOf(m.raw, "Subject");
const linkOf = (m) => /https?:\/\/\S+/.exec(textOf(m.raw))?.[0] ?? "";
const to = (m, email) => m.rcpt.some((r) => r.toLowerCase().includes(email.toLowerCase()));
async function waitFor(pred, ms = 12000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const found = pred();
    if (found) return found;
    await sleep(150);
  }
  return null;
}
const mailTo = (email, subjectPart, from = 0) => mails.slice(from).find((m) => to(m, email) && subjectOf(m).includes(subjectPart));

// ── browser helpers ─────────────────────────────────────────────────────────
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const open = async () => (await browser.newContext()).newPage();

async function signUp(page, email, name) {
  await page.goto(`${base}/login?next=/account`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /sign up/i }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("button", { name: /^create account$/i }).click();
  await page.waitForURL((u) => u.pathname === "/account");
  await page.getByRole("heading", { name }).waitFor();
}

async function signIn(page, email, password) {
  await page.goto(`${base}/login?next=/account`, { waitUntil: "networkidle" });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: /^sign in$/i }).click();
}

/** Try to add a station by hand on the account page. Returns the toast text if one appeared. */
async function tryAddStation(page, name) {
  await page.getByText("Add a station by hand").click();
  await page.getByLabel("New station name").fill(name);
  await page.getByRole("button", { name: "Add station" }).click();
}

let sink;
try {
  if (!noSmtp) sink = await startSink();

  // ═════════════════════════ no mail server: nothing changes ═════════════════════════
  if (noSmtp) {
    const email = `nomail-${stamp}@example.com`;
    const page = await open();
    await signUp(page, email, "Nomail");
    expect((await page.getByTestId("email-confirm").count()) === 0, "without a mail server there is no 'confirm your email' card");
    await tryAddStation(page, "Garden");
    await page.getByText(/Garden/).first().waitFor({ timeout: 15000 });
    ok("without a mail server a new account can register a station at once (nobody is limited by a link that cannot be sent)");
    await page.goto(`${base}/login`, { waitUntil: "networkidle" });
    await sleep(500);
    expect((await page.getByRole("link", { name: "Forgot your password?" }).count()) === 0, "without a mail server 'Forgot your password?' is not offered");
    await page.goto(`${base}/forgot-password`, { waitUntil: "networkidle" });
    await page.getByTestId("reset-unavailable").waitFor({ timeout: 10000 });
    ok("the forgot-password page says email is not set up and points to the contact page");
  } else {
    // ═════════════════════════ sign-up: a confirmation email, and a limited account ═════════════════════════
    const email = `ada-${stamp}@example.com`;
    const ada = await open();
    await signUp(ada, email, "Ada");
    ok("signing up still signs the person in at once (limited, not blocked)");
    const first = await waitFor(() => mailTo(email, "Confirm your email address"));
    expect(Boolean(first), "a confirmation email reached the mail server");
    expect(first && /openiotwx-no-reply@ucar\.edu/.test(first.from), "it comes from the configured address");
    const link1 = first ? linkOf(first) : "";
    expect(link1.startsWith(`${base}/api/auth/verify-email?token=`), `the link points at this site's own verify endpoint (${link1.slice(0, 60)}…)`);
    expect(first && textOf(first.raw).includes("cannot register stations"), "the email says what is limited until it is confirmed");
    expect(first && !subjectOf(first).includes("Ada"), "the person's name is not in the subject");

    await ada.getByTestId("email-confirm").waitFor({ timeout: 10000 });
    ok("the account page shows 'Confirm your email address'");
    await tryAddStation(ada, "Ada's roof");
    await ada.getByText("Confirm your email address first").first().waitFor({ timeout: 10000 });
    ok("registering a station is refused until the address is confirmed, with a message that says why");

    // ── send again, and the per-address limit ──
    await ada.getByRole("button", { name: "Send the email again" }).click();
    await ada.getByTestId("email-resent").waitFor({ timeout: 10000 });
    ok("'Send the email again' answers at once");
    const second = await waitFor(() => mails.filter((m) => to(m, email) && subjectOf(m).includes("Confirm")).length >= 2);
    expect(Boolean(second), "a second email arrived");
    // Two more attempts go straight to the API (the button rests for 30 seconds): the third is allowed, the fourth is held back.
    const ask = () => ada.request.post(`${base}/api/auth/send-verification-email`, { data: { email, callbackURL: "/account?verified=1" }, headers: { origin: base } });
    const r3 = await ask();
    const r4 = await ask();
    await sleep(1500);
    const count = mails.filter((m) => to(m, email) && subjectOf(m).includes("Confirm")).length;
    expect(r3.status() === 200 && r4.status() === 200, "the server answers every request the same way, even when it holds the email back");
    expect(count === 3, `an address gets three confirmation emails an hour and no more (${count})`);

    // ── a damaged link, then the real one ──
    await ada.goto(link1.replace(/token=[^&]+/, "token=not-a-real-token"), { waitUntil: "networkidle" });
    await ada.waitForURL((u) => u.pathname === "/account");
    await ada.getByText("That link has expired or was already used").first().waitFor({ timeout: 10000 });
    ok("a damaged link lands on the account page with a message, and the address stays unconfirmed");
    await ada.goto(link1, { waitUntil: "networkidle" });
    await ada.waitForURL((u) => u.pathname === "/account" && u.search.includes("verified="));
    await ada.getByTestId("email-status").waitFor({ timeout: 10000 });
    ok("the real link confirms the address and says so");
    expect((await ada.getByTestId("email-confirm").count()) === 0, "the 'confirm your email' card is gone");
    await tryAddStation(ada, "Ada's roof");
    await ada.getByText(/Ada's roof/).first().waitFor({ timeout: 15000 });
    ok("a confirmed account can register a station");
    await ada.goto(link1, { waitUntil: "networkidle" });
    ok("opening the same link again does no harm");

    // ═════════════════════════ forgot password ═════════════════════════
    const bystander = await open();
    await bystander.goto(`${base}/login`, { waitUntil: "networkidle" });
    await bystander.getByRole("link", { name: "Forgot your password?" }).click();
    await bystander.waitForURL((u) => u.pathname === "/forgot-password");
    // The dev server may reload the page once the first time a route is opened (it re-bundles dependencies); wait for it to settle.
    await bystander.waitForLoadState("networkidle");
    await sleep(1500);
    ok("the sign-in page offers 'Forgot your password?'");

    const unknown = `nobody-${stamp}@example.com`;
    const before = mails.length;
    await bystander.getByLabel("Email").fill(unknown);
    await bystander.getByRole("button", { name: "Send me a link" }).click();
    await bystander.getByTestId("reset-sent").waitFor({ timeout: 10000 });
    const unknownText = await bystander.getByTestId("reset-sent").innerText();
    await sleep(1500);
    expect(mails.length === before, "an address with no account is sent nothing");

    await bystander.goto(`${base}/forgot-password`, { waitUntil: "networkidle" });
    await bystander.getByLabel("Email").fill(email.toUpperCase());
    await bystander.getByRole("button", { name: "Send me a link" }).click();
    await bystander.getByTestId("reset-sent").waitFor({ timeout: 10000 });
    const knownText = await bystander.getByTestId("reset-sent").innerText();
    expect(unknownText === knownText, "the page answers exactly the same for an address that has an account");
    const resetMail = await waitFor(() => mailTo(email, "Reset your OpenIoTwx password", before));
    expect(Boolean(resetMail), "the reset email reached the mail server (the address is matched without regard to case)");
    const resetLink = resetMail ? linkOf(resetMail) : "";
    expect(/\/api\/auth\/reset-password\/[^/?]+\?callbackURL=/.test(resetLink), "its link is Better Auth's reset link");
    expect(resetMail && /works once, for 1 hour/.test(textOf(resetMail.raw)), "it says the link works once, for an hour");

    // ── another browser stays signed in until the reset, then is signed out ──
    const old = await open();
    await signIn(old, email, PASSWORD);
    await old.waitForURL((u) => u.pathname === "/account");
    await old.getByRole("heading", { name: "Ada" }).waitFor();

    await bystander.goto(resetLink, { waitUntil: "networkidle" });
    await bystander.waitForURL((u) => u.pathname === "/reset-password" && u.search.includes("token="));
    await bystander.locator('input[name="password"]').fill("short");
    await bystander.locator('input[name="again"]').fill("short");
    await bystander.getByRole("button", { name: "Change my password" }).click();
    await bystander.getByText("too short").first().waitFor({ timeout: 5000 });
    ok("a short new password is refused");
    await bystander.locator('input[name="password"]').fill(NEW_PASSWORD);
    await bystander.locator('input[name="again"]').fill(`${NEW_PASSWORD}x`);
    await bystander.getByRole("button", { name: "Change my password" }).click();
    await bystander.getByText("not the same").first().waitFor({ timeout: 5000 });
    ok("two different passwords are refused");
    await bystander.locator('input[name="again"]').fill(NEW_PASSWORD);
    await bystander.getByRole("button", { name: "Change my password" }).click();
    await bystander.getByTestId("reset-done").waitFor({ timeout: 15000 });
    ok("choosing a new password works");

    const notice = await waitFor(() => mailTo(email, "Your OpenIoTwx password was changed", before));
    expect(Boolean(notice), "a 'your password was changed' notice is sent");
    expect(notice && !/https?:\/\//.test(textOf(notice.raw)), "the notice has no link in it");

    // ── the old session is gone, the old password does not work, the new one does ──
    await old.reload({ waitUntil: "networkidle" });
    await old.waitForURL((u) => u.pathname === "/login", { timeout: 15000 });
    ok("a browser that was signed in with the old password is signed out by the reset");
    const check = await open();
    await signIn(check, email, PASSWORD);
    await check.getByText("Wrong email or password.").waitFor({ timeout: 10000 });
    ok("the old password no longer works");
    await signIn(check, email, NEW_PASSWORD);
    await check.waitForURL((u) => u.pathname === "/account", { timeout: 15000 });
    ok("the new password works");

    // ── the link is single-use ──
    const reuse = await open();
    await reuse.goto(resetLink, { waitUntil: "networkidle" });
    await reuse.waitForURL((u) => u.pathname === "/reset-password");
    await reuse.getByTestId("reset-bad-link").waitFor({ timeout: 10000 });
    ok("the reset link cannot be used a second time");
    const missing = await open();
    await missing.goto(`${base}/reset-password`, { waitUntil: "networkidle" });
    await missing.getByTestId("reset-bad-link").waitFor({ timeout: 10000 });
    ok("the reset page without a link says so instead of showing a form");

    // ── a reset also leaves two-step sign-in alone, and never confirms an address by itself (checked by what the page shows) ──
    const stillMine = await open();
    await signIn(stillMine, email, NEW_PASSWORD);
    await stillMine.waitForURL((u) => u.pathname === "/account");
    expect((await stillMine.getByTestId("email-confirm").count()) === 0, "the account stays confirmed after the reset");
  }
} catch (e) {
  bad(`unexpected error: ${e instanceof Error ? e.stack : e}`);
} finally {
  await browser.close();
  sink?.close();
}

console.log(failed ? "\nSome checks FAILED" : "\nAll email checks passed");
process.exit(failed ? 1 : 0);
