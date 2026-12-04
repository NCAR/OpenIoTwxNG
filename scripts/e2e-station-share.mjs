#!/usr/bin/env node
/**
 * A view-only link for a station, for as long as the owner wants:
 *   - a private station is not visible to a stranger; with the owner's link (and QR code) it is, without signing in, and read-only,
 *   - Stop sharing closes the link at once; Share again opens the same link; "Make a new link" replaces it (the old one stops working),
 *   - the secret in the link is not part of anything a stranger can read about the station.
 *
 *   node scripts/e2e-station-share.mjs [baseUrl]
 */
import { chromium } from "playwright";

const base = process.argv[2] ?? "http://localhost:8080";
const stamp = Date.now();
let failed = false;
const ok = (m) => console.log("ok  ", m);
const bad = (m) => {
  failed = true;
  console.error("FAIL:", m);
};
const expect = (c, m) => (c ? ok(m) : bad(m));

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const owner = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await owner.newPage();
const stranger = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const sp = await stranger.newPage();
const errors = [];
page.on("pageerror", (e) => !/ViewTransition|Transition was aborted/.test(e.message) && errors.push(e.message));
sp.on("pageerror", (e) => !/ViewTransition|Transition was aborted/.test(e.message) && errors.push(e.message));

const NAME = `Share roof ${stamp}`;
const sees = async (url) => {
  await sp.goto(url, { waitUntil: "domcontentloaded" });
  const found = sp.getByRole("heading", { name: NAME });
  const gone = sp.getByRole("heading", { name: "Station not found" });
  await Promise.race([found.waitFor({ timeout: 20000 }), gone.waitFor({ timeout: 20000 })]);
  return (await found.count()) > 0;
};

try {
  await page.goto(`${base}/login?next=/account`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /sign up/i }).click();
  await page.getByLabel("Name").fill("Share Owner");
  await page.getByLabel("Email").fill(`sshare-${stamp}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("correct-horse-battery");
  await page.getByLabel("Confirm password").fill("correct-horse-battery");
  await page.getByRole("button", { name: /^create account$/i }).click();
  await page.waitForURL((u) => u.pathname === "/account");

  const made = await page.evaluate(async (name) => (await fetch("/api/flasher/station", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) })).json(), NAME);
  const slug = made.slug;
  await fetch(`${base}/api/ingest`, { method: "POST", headers: { "x-api-key": made.key, "content-type": "application/json" }, body: JSON.stringify({ values: { temp_c: 21.5 } }) });
  await page.waitForTimeout(2500);

  // ── private, so a stranger cannot see it ──
  expect(!(await sees(`${base}/stations/${slug}`)), "a private station is not visible to a stranger");

  // ── the owner makes the link ──
  await page.goto(`${base}/stations/${slug}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Share a view-only link" }).waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Create a view-only link" }).click();
  const input = page.getByLabel("Share link");
  await input.waitFor({ timeout: 15000 });
  const link = await input.inputValue();
  expect(link.startsWith(`${base}/stations/${slug}?share=`) && link.split("share=")[1].length >= 20, `the owner gets a link with a secret in it (${link.replace(/share=.+/, "share=…")})`);
  await page.getByRole("img", { name: /QR code that opens the station/ }).waitFor({ timeout: 10000 });
  ok("and a QR code for it");

  // ── a stranger with the link sees it, read-only ──
  expect(await sees(link), "someone with the link sees the station without signing in");
  expect((await sp.getByRole("button", { name: /Delete station|New API key|Flash a board/ }).count()) === 0, "and has no owner controls");
  expect((await sp.getByText("Download this data").count()) === 0, "and no data download buttons (those are for public stations)");
  expect(!(await sees(`${base}/stations/${slug}?share=${"x".repeat(22)}`)), "a made-up secret does not open it");
  expect(!(await sees(`${base}/stations/${slug}`)), "and the address without the secret still does not");

  // ── the secret is not in what a stranger can read about the station ──
  const secret = link.split("share=")[1];
  const publicJson = await (await fetch(`${base}/api/v1/data/${slug}.json`)).text().catch(() => "");
  const html = await sp.content();
  expect(!publicJson.includes(secret), "the secret is not in the public data files");
  expect((html.match(new RegExp(secret, "g")) ?? []).length <= 3, "and only appears in the address the stranger already has");

  // ── stop, start, renew ──
  await page.getByRole("button", { name: "Stop sharing this station" }).click();
  await page.getByText("Sharing is off", { exact: true }).waitFor({ timeout: 10000 });
  expect(!(await sees(link)), "Stop sharing closes the link at once");
  await page.getByRole("button", { name: "Share this station", exact: true }).click();
  await page.getByLabel("Share link").waitFor({ timeout: 10000 });
  expect((await page.getByLabel("Share link").inputValue()) === link, "Share again turns on the same link");
  expect(await sees(link), "and it opens again");
  await page.getByRole("button", { name: /Make a new link/ }).click();
  await page.waitForFunction((old) => document.querySelector('input[aria-label="Share link"]')?.value !== old, link, { timeout: 10000 });
  const link2 = await page.getByLabel("Share link").inputValue();
  expect(link2 !== link, "a new link replaces the old one");
  expect(!(await sees(link)), "the old link stops working");
  expect(await sees(link2), "and the new one works");

  expect(errors.length === 0, `no page errors (${errors.join(" | ")})`);
} catch (e) {
  bad(`unexpected error: ${e instanceof Error ? e.stack : e}`);
} finally {
  await browser.close();
}
console.log(failed ? "\nSome checks FAILED" : "\nAll station sharing checks passed");
process.exit(failed ? 1 : 0);
