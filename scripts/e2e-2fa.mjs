#!/usr/bin/env node
/**
 * Two-step sign-in check, in a real browser: an administrator is held back until they enrol, enrolling works (QR code,
 * key, confirmation code, backup codes), signing in then needs the code (or a backup code, once), and an administrator
 * can reset someone who lost their phone. The authenticator is played by this script, with the same algorithm an app
 * uses (RFC 6238: HMAC-SHA1, 6 digits, 30 seconds).
 *
 * Run against a FRESH database with the requirement switched on (the first account becomes the super-admin):
 *
 *   SUPERADMIN_EMAILS= ADMIN_EMAILS= REQUIRE_STAFF_2FA=1 PGLITE_DIR=memory BETTER_AUTH_URL=http://localhost:8097 npx vite dev --port 8097
 * (the two empty lists matter if your .env names administrators: the first account is only the super-admin when they are empty)
 *   node scripts/e2e-2fa.mjs http://localhost:8097
 *
 * Against a PRODUCTION build on a real Postgres (see e2e-security.mjs for how to start one), set DATABASE_URL too: the first
 * account is then promoted with scripts/make-admin.mjs instead of being the super-admin by being first.
 *
 * It waits for a new 30-second period between uses of the same code, so it takes about two minutes.
 */
import { spawnSync } from "node:child_process";
import { chromium } from "playwright";
import { codeFor } from "./e2e-totp.mjs";

const base = process.argv[2] ?? "http://localhost:8097";
const stamp = Date.now();
const PASSWORD = "correct-horse-battery";
const people = { boss: `boss-${stamp}@example.com`, bea: `bea-${stamp}@example.com` };
let failed = false;
const ok = (m) => console.log("ok  ", m);
const bad = (m) => {
  failed = true;
  console.error("FAIL:", m);
};
const expect = (cond, m) => (cond ? ok(m) : bad(m));

// ── browser helpers ──────────────────────────────────────────────────────────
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

const status = (page) => page.getByTestId("two-factor-status");

/** Turn on two-step sign-in from the account page. Returns the key and the backup codes. */
async function enrol(page) {
  await page.getByRole("button", { name: "Turn on two-step sign-in" }).click();
  await page.getByLabel("Password", { exact: true }).fill("not-the-password");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("alert").getByText("That password isn't right.").waitFor({ timeout: 15000 });
  ok("enrolling asks for the password and refuses a wrong one");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("totp-secret").waitFor({ timeout: 15000 });
  const secret = (await page.getByTestId("totp-secret").innerText()).replace(/\s/g, "");
  expect(/^[A-Z2-7]{16,}$/.test(secret), `the setup screen shows a base32 key (${secret.length} characters)`);
  await page.getByTestId("totp-qr").waitFor();
  const modules = await page.getByTestId("totp-qr").locator("path").getAttribute("d");
  expect((modules ?? "").length > 500, "the QR code is drawn (it has hundreds of modules)");

  await page.getByLabel("6-digit code from the app").fill("000000");
  await page.getByRole("button", { name: "Turn on", exact: true }).click();
  await page.getByRole("alert").getByText("didn't work").waitFor({ timeout: 15000 });
  ok("a wrong confirmation code does not turn it on");

  await page.getByLabel("6-digit code from the app").fill(await codeFor(secret));
  await page.getByRole("button", { name: "Turn on", exact: true }).click();
  await page.getByTestId("backup-codes").waitFor({ timeout: 15000 });
  const codes = await page.getByTestId("backup-codes").locator("li").allInnerTexts();
  expect(codes.length === 10 && new Set(codes).size === 10, "ten different backup codes are shown");
  expect(await page.getByRole("button", { name: "Done" }).isDisabled(), "Done stays off until the codes are marked as saved");
  await page.getByLabel(/I have saved these codes/).check();
  await page.getByRole("button", { name: "Done" }).click();
  await status(page).filter({ hasText: "On" }).waitFor({ timeout: 15000 });
  return { secret, codes };
}

async function passwordStep(page, email, where = "/login") {
  await page.goto(`${base}${where}`, { waitUntil: "networkidle" });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

const codeStep = (page) => page.getByTestId("two-factor-step");
async function giveCode(page, code, { backup = false } = {}) {
  if (backup) await page.getByRole("button", { name: "Use a backup code instead" }).click();
  await page.getByLabel(backup ? "Backup code" : "6-digit code").fill(code);
  await page.getByRole("button", { name: "Continue" }).click();
}

try {
  const boss = await open();
  const bea = await open();

  // ── an administrator is held back until they enrol ──
  await signUp(boss, people.boss, "Boss");
  if (process.env.DATABASE_URL) {
    // A production server: nobody is the super-admin by being first, so promote the account on purpose, then sign in again.
    const made = spawnSync("node", ["scripts/make-admin.mjs", people.boss, "superadmin"], { encoding: "utf8", env: process.env });
    expect(made.status === 0, "(production run) the account is promoted with make-admin.mjs");
    await passwordStep(boss, people.boss);
    await boss.waitForURL((u) => u.pathname === "/account", { timeout: 25000 });
  }
  await status(boss).filter({ hasText: "Required" }).waitFor({ timeout: 15000 });
  ok("the first account is the super-admin, and its page says two-step sign-in is required");
  expect((await boss.getByRole("link", { name: "Admin panel" }).count()) === 0, "no Admin panel link while it is not turned on");
  await boss.goto(`${base}/admin`);
  await boss.getByRole("heading", { name: "Turn on two-step sign-in first" }).waitFor({ timeout: 15000 });
  expect((await boss.getByRole("tab", { name: "users" }).count()) === 0, "the console stays shut: no tabs, no data");
  ok("/admin shows the set-up page instead of the console");
  // The staff sign-in sends an un-enrolled administrator to set it up (it does not sign them out).
  await boss.context().clearCookies();
  await passwordStep(boss, people.boss, "/admin/login");
  await boss.waitForURL((u) => u.pathname === "/account", { timeout: 15000 });
  ok("the staff sign-in sends an administrator without two-step sign-in to the account page");

  // ── enrolling ──
  const bossKey = await enrol(boss);
  await boss.getByRole("link", { name: "Admin panel" }).waitFor({ timeout: 15000 });
  ok("after enrolling, the Admin panel link appears");
  await boss.goto(`${base}/admin`);
  await boss.getByRole("heading", { name: "Network operations" }).waitFor({ timeout: 15000 });
  ok("and the console opens");
  await boss.goto(`${base}/account`);
  expect((await boss.getByRole("button", { name: "Turn off" }).count()) === 0, "an administrator is not offered 'Turn off'");

  // ── signing in now needs the code ──
  await boss.context().clearCookies();
  await passwordStep(boss, people.boss);
  await codeStep(boss).waitFor({ timeout: 15000 });
  ok("a right password for an enrolled account stops at the code step");
  await boss.goto(`${base}/account`);
  await boss.waitForURL((u) => u.pathname === "/login", { timeout: 15000 });
  ok("no session exists yet: the account page sends it back to sign in");

  await passwordStep(boss, people.boss);
  await codeStep(boss).waitFor({ timeout: 15000 });
  await giveCode(boss, "000000");
  await boss.getByRole("alert").waitFor({ timeout: 15000 });
  ok("a wrong code is refused");
  await giveCode(boss, await codeFor(bossKey.secret));
  await boss.waitForURL((u) => u.pathname === "/account", { timeout: 20000 });
  await status(boss).filter({ hasText: "On" }).waitFor();
  ok("the right code signs in");

  // ── a backup code works once ──
  await boss.context().clearCookies();
  await passwordStep(boss, people.boss, "/admin/login");
  await codeStep(boss).waitFor({ timeout: 15000 });
  await giveCode(boss, bossKey.codes[0], { backup: true });
  await boss.getByRole("heading", { name: "Network operations" }).waitFor({ timeout: 20000 });
  ok("a backup code signs in on the staff page and opens the console");
  await boss.context().clearCookies();
  await passwordStep(boss, people.boss, "/admin/login");
  await codeStep(boss).waitFor({ timeout: 15000 });
  await giveCode(boss, bossKey.codes[0], { backup: true });
  await boss.getByRole("alert").getByText(/backup code didn't work/).waitFor({ timeout: 15000 });
  ok("the same backup code is refused the second time");

  // ── a regular user may enrol, and an administrator can reset them ──
  await signUp(bea, people.bea, "Bea");
  await status(bea).filter({ hasText: "Off" }).waitFor();
  expect((await bea.getByRole("link", { name: "Admin panel" }).count()) === 0, "a regular user's page offers two-step sign-in as optional (Off), with no admin link");
  await enrol(bea);
  ok("a regular user can turn it on");
  expect((await bea.getByRole("button", { name: "Turn off" }).count()) === 1, "a regular user can also turn it off again (the button is there)");

  await boss.context().clearCookies();
  await passwordStep(boss, people.boss, "/admin/login");
  await codeStep(boss).waitFor({ timeout: 15000 });
  await giveCode(boss, bossKey.codes[1], { backup: true });
  await boss.getByRole("heading", { name: "Network operations" }).waitFor({ timeout: 20000 });
  await boss.getByRole("tab", { name: "users" }).click();
  const row = boss.locator("li", { hasText: people.bea });
  await row.getByText("2-step").waitFor({ timeout: 15000 });
  ok("the users list shows who has two-step sign-in on");
  await row.getByRole("button", { expanded: false }).click();
  await row.getByRole("button", { name: "Reset two-step sign-in" }).click();
  await boss.getByRole("dialog").getByRole("button").last().click(); // the themed confirm
  await row.getByText("2-step").waitFor({ state: "detached", timeout: 15000 });
  ok("an administrator can reset a user's two-step sign-in");

  await bea.context().clearCookies();
  await passwordStep(bea, people.bea);
  await bea.waitForURL((u) => u.pathname === "/account", { timeout: 20000 });
  await status(bea).filter({ hasText: "Off" }).waitFor();
  ok("after the reset Bea signs in with the password alone, and the card says Off");

  // ── the endpoints refuse anonymous use ──
  const post = (path, body) =>
    fetch(`${base}/api/auth/two-factor/${path}`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify(body) });
  for (const [path, body] of [["enable", { password: PASSWORD }], ["verify-totp", { code: "123456" }], ["generate-backup-codes", { password: PASSWORD }], ["disable", { password: PASSWORD }]]) {
    const r = await post(path, body);
    expect(r.status >= 400 && r.status < 500, `${path} without a session is refused (HTTP ${r.status})`);
  }
} catch (e) {
  bad(e.message);
} finally {
  await browser.close();
}
if (failed) process.exit(1);
console.log("\nTwo-step sign-in: every check passed.");
