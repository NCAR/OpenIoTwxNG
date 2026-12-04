/**
 * An authenticator app for the browser tests: the same algorithm a real app uses (RFC 6238: HMAC-SHA1, 6 digits, 30
 * seconds), plus the clicks that turn two-step sign-in on from the account page.
 *
 * `codeFor` never returns a code from a 30-second period that the same key has already used, and never one from the
 * last few seconds of a period, so a test is not flaky at a boundary and does not depend on how the server treats a
 * repeated code.
 */
import { createHmac } from "node:crypto";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function base32(s) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of s.replace(/[\s=]/g, "").toUpperCase()) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const period = (t) => Math.floor(t / 30000);

export function totpAt(secret, counter) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", base32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, "0");
}

const lastPeriod = new Map();

/** A code from a period this key has not used yet, and not from the last 3 seconds of one. */
export async function codeFor(secret) {
  let p = period(Date.now());
  if ((lastPeriod.get(secret) ?? -1) >= p) {
    await sleep((lastPeriod.get(secret) + 1) * 30000 - Date.now() + 500);
    p = period(Date.now());
  }
  const left = (p + 1) * 30000 - Date.now();
  if (left < 3000) {
    await sleep(left + 500);
    p = period(Date.now());
  }
  lastPeriod.set(secret, p);
  return totpAt(secret, p);
}

/**
 * Turn two-step sign-in on from the signed-in account page, with the right password and a correct code, and keep the
 * backup codes. Returns the key (base32) and the backup codes; throws when a screen does not appear.
 */
export async function enrolQuick(page, password) {
  await page.getByRole("button", { name: "Turn on two-step sign-in" }).click();
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("totp-secret").waitFor({ timeout: 15000 });
  const secret = (await page.getByTestId("totp-secret").innerText()).replace(/\s/g, "");
  await page.getByLabel("6-digit code from the app").fill(await codeFor(secret));
  await page.getByRole("button", { name: "Turn on", exact: true }).click();
  await page.getByTestId("backup-codes").waitFor({ timeout: 15000 });
  const codes = await page.getByTestId("backup-codes").locator("li").allInnerTexts();
  await page.getByLabel(/I have saved these codes/).check();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByTestId("two-factor-status").filter({ hasText: "On" }).waitFor({ timeout: 15000 });
  return { secret, codes };
}
