#!/usr/bin/env node
/**
 * The sharing record: what a station's owner agreed to share with the NCAR research network (and GDEX), and what they kept back.
 *   - the owner sees each variable and chooses which are NOT shared,
 *   - joining the network adds a line to the history with the date, the variables shared and the variables kept back,
 *   - public readers (the station page, the CSV, the CHORDS-style file) do not get what is kept back; the owner still does,
 *   - changing the choice and leaving the network are added to the history too, and nothing is ever removed,
 *   - GDEX only takes what NCAR gets: what is kept back from NCAR is locked off in the GDEX card.
 *
 *   node scripts/e2e-sharing-record.mjs [baseUrl]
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
const owner = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
const page = await owner.newPage();
const stranger = await browser.newContext();
const errors = [];
page.on("pageerror", (e) => !/ViewTransition|Transition was aborted/.test(e.message) && errors.push(e.message));

try {
  await page.goto(`${base}/login?next=/account`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /sign up/i }).click();
  await page.getByLabel("Name").fill("Record Owner");
  await page.getByLabel("Email").fill(`record-${stamp}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("correct-horse-battery");
  await page.getByLabel("Confirm password").fill("correct-horse-battery");
  await page.getByRole("button", { name: /^create account$/i }).click();
  await page.waitForURL((u) => u.pathname === "/account");

  const NAME = `Record roof ${stamp}`;
  const made = await page.evaluate(
    async (name) => (await fetch("/api/flasher/station", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, latitude: 40.015, longitude: -105.27 }) })).json(),
    NAME,
  );
  const slug = made.slug;
  await fetch(`${base}/api/ingest`, { method: "POST", headers: { "x-api-key": made.key, "content-type": "application/json" }, body: JSON.stringify({ values: { temp_c: 21.5, humidity_pct: 44.5, rain_mm: 0.2 } }) });
  await page.waitForTimeout(2500);

  await page.goto(`${base}/stations/${slug}`, { waitUntil: "domcontentloaded" });
  const rec = page.getByTestId("sharing-record");
  await rec.waitFor({ timeout: 20000 });
  const ncar = page.getByTestId("sharing-ncar");
  expect((await ncar.innerText()).includes("Not shared"), "the record starts with NCAR: Not shared");
  expect((await ncar.getByRole("checkbox").count()) === 3, "and lists the station's three variables, each shared unless unticked");

  // ── keep one back, then join ──
  await ncar.getByLabel(/Humidity/i).uncheck();
  await ncar.getByRole("button", { name: "Save my choices" }).click();
  await page.getByText(/applies when the station joins/i).waitFor({ timeout: 10000 });
  ok("a choice made before joining is kept (it applies when the station joins)");
  await page.getByRole("button", { name: "Join the NCAR network" }).click();
  await ncar.getByText(/Shared since/).waitFor({ timeout: 15000 });
  await rec.getByText(/^History \(/).click();
  const history = page.getByTestId("sharing-history");
  const first = history.locator("li").first();
  await first.waitFor({ timeout: 10000 });
  const t1 = await first.innerText();
  expect(/Agreed to share with NCAR research network/.test(t1), "joining adds a line to the history");
  expect(/Shared:.*Air temperature/i.test(t1) && /Shared:.*Rain|Shared:.*rain/i.test(t1) && /Kept back:.*humidity/i.test(t1) && !/Shared:[^\n]*humidity/i.test(t1), `with what was shared and what was kept back (${t1.replace(/\s+/g, " ")})`);
  expect(/\d{4}/.test(t1), "and the date");

  // ── what the public gets ──
  const sp = await stranger.newPage();
  await sp.goto(`${base}/stations/${slug}`, { waitUntil: "domcontentloaded" });
  await sp.getByRole("heading", { name: NAME }).waitFor({ timeout: 20000 });
  await sp.waitForTimeout(800);
  const publicText = await sp.locator("main").innerText();
  expect(/Air temperature/i.test(publicText) && !/Humidity/i.test(publicText), "the public station page shows the shared variables, not the one kept back");
  const csvPublic = await (await fetch(`${base}/api/stations/${slug}/csv?hours=24`)).text();
  expect(csvPublic.includes("temp_c") && !csvPublic.includes("humidity_pct"), "the public CSV leaves it out");
  const csvOwner = await page.evaluate(async (s) => (await fetch(`/api/stations/${s}/csv?hours=24`)).text(), slug);
  expect(csvOwner.includes("humidity_pct"), "the owner's own CSV still has everything");
  const chordsId = await page.evaluate(async (s) => {
    const r = await fetch("/instruments.json");
    const rows = await r.json();
    return (Array.isArray(rows) ? rows : rows.instruments ?? []).find((x) => x.slug === s || x.name === s)?.id ?? null;
  }, slug);
  if (chordsId) {
    const feed = await (await fetch(`${base}/instruments/${chordsId}.csv`)).text();
    expect(!feed.includes("humidity_pct") && feed.includes("temp_c"), "and so does the public CHORDS-style file");
  }

  // ── GDEX takes only what NCAR gets ──
  const gdex = page.getByTestId("sharing-gdex");
  expect((await gdex.innerText()).includes("kept back from NCAR, so not in GDEX"), "the GDEX card shows what NCAR does not get as locked off");
  expect(await gdex.getByLabel(/Humidity/i).isDisabled(), "and it cannot be ticked there");

  // ── change the choice, then leave ──
  await ncar.getByLabel(/Humidity/i).check();
  await ncar.getByRole("button", { name: "Save my choices" }).click();
  await page.getByText(/added to the history/i).waitFor({ timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="sharing-history"] li').length >= 2, null, { timeout: 10000 });
  const t2 = await history.locator("li").first().innerText();
  expect(/Changed what is shared with NCAR research network/.test(t2) && /Shared:.*humidity/i.test(t2), "changing what is shared adds a line of its own");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Leave the network" }).click();
  await page.getByRole("button", { name: "Leave network" }).click().catch(() => undefined);
  await ncar.getByText("Not shared").waitFor({ timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="sharing-history"] li').length >= 3, null, { timeout: 10000 });
  const t3 = (await history.locator("li").first().textContent()) ?? "";
  expect(/Stopped sharing with NCAR research network/.test(t3), "leaving adds a line too");
  expect((await history.locator("li").count()) === 3 && /Agreed to share/.test((await history.locator("li").last().textContent()) ?? ""), "and the first line is still there: nothing is removed");

  expect(errors.length === 0, `no page errors (${errors.join(" | ")})`);
} catch (e) {
  bad(`unexpected error: ${e instanceof Error ? e.stack : e}`);
} finally {
  await browser.close();
}
console.log(failed ? "\nSome checks FAILED" : "\nAll sharing record checks passed");
process.exit(failed ? 1 : 0);
