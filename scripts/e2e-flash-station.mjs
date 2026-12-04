#!/usr/bin/env node
/**
 * "Flash a board for this station": one secret, no copying. In a real browser against a FRESH server
 * (the first account becomes super-admin), checks that:
 *   - the station page button makes a new key and opens the flasher with the station already filled in,
 *   - the flasher defaults to HTTPS upload to this site, with the key and device id set and never shown,
 *   - the message built for the board carries the upload settings,
 *   - the key works for an upload shaped like the Atom Lite's (and the reading shows on the station),
 *   - flashing again makes another key: the first one then stops working, the new one works.
 *
 *   node scripts/e2e-flash-station.mjs [baseUrl]        (the site and the flasher are served by the same server)
 */
import { chromium } from "playwright";

const base = process.argv[2] ?? "http://localhost:8080";
const stamp = Date.now();
const PASSWORD = "correct-horse-battery";
let failed = false;
const ok = (m) => console.log("ok  ", m);
const bad = (m) => {
  failed = true;
  console.error("FAIL:", m);
};
const expect = (c, m) => (c ? ok(m) : bad(m));

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const errors = [];
const ctx = await browser.newContext();
const page = await ctx.newPage();
page.on("pageerror", (e) => !/ViewTransition|Transition was aborted/.test(e.message) && errors.push(e.message));

const upload = (key, values) =>
  fetch(`${base}/api/ingest`, { method: "POST", headers: { "x-api-key": key, "content-type": "application/json" }, body: JSON.stringify({ values }) });
const savedSetup = async () => JSON.parse(await page.evaluate(() => sessionStorage.getItem("iotwx_setup")));

try {
  // ── an account and a station ──
  const email = `flash-${stamp}@example.com`;
  await page.goto(`${base}/login?next=/account`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /create an account/i }).click();
  await page.getByLabel("Name").fill("Flash Owner");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: /^create account$/i }).click();
  await page.waitForURL((u) => u.pathname === "/account");
  await page.getByRole("heading", { name: "Flash Owner" }).waitFor();

  const NAME = `Atom roof ${stamp}`;
  await page.getByText("Add a station by hand").click();
  await page.getByLabel("New station name").fill(NAME);
  await page.getByRole("button", { name: "Add station" }).click();
  const firstKey = (await page.locator("pre").first().innerText()).trim();
  await page.goto(`${base}/account`, { waitUntil: "networkidle" });
  await page.getByRole("link", { name: new RegExp(NAME) }).first().click();
  await page.waitForURL(/\/stations\//);
  const stationUrl = page.url();
  const slug = new URL(stationUrl).pathname.split("/").pop();
  expect(firstKey.startsWith("iotwx_"), "station registered, with its first key");

  // ── the button: new key, straight to the flasher ──
  await page.getByRole("button", { name: "Flash a board for this station" }).click();
  await page.waitForURL((u) => u.pathname.endsWith("/flash-wizard/index.html"), { timeout: 20000 });
  await page.waitForLoadState("networkidle");
  expect(new URL(page.url()).searchParams.get("device") === "esp32", "the flasher opens on the Atom Lite path");
  expect(!page.url().includes("iotwx_"), "the key is not in the address");

  expect((await page.locator("#esp_dest").inputValue()) === "https", "it is set to HTTPS upload to this site");
  expect((await page.locator("#esp_id").inputValue()) === slug.slice(0, 47), `the device id is the station (${slug})`);
  const key2 = await page.locator("#esp_up_key").inputValue();
  expect(key2.startsWith("iotwx_") && key2 !== firstKey, "the station key is filled in, and it is a new one");
  expect((await page.locator("#esp_up_host").inputValue()) === new URL(base).host, "the site address is this site");
  expect(await page.locator("#esp_up_key").getAttribute("type") === "password", "the key box hides the key");

  // ── only Wi-Fi is left to type ──
  await page.locator("#esp_wifi_ssid").fill("Test Network");
  await page.locator("#configForm button[type=submit]").first().click();
  await page.waitForURL((u) => u.pathname.endsWith("/flash.html"), { timeout: 15000 });
  const cfg = (await savedSetup()).config;
  expect(cfg.up_mode === "https" && cfg.up_key === key2 && cfg.up_path === "/api/ingest", "the settings reach the flashing page");
  const summary = (await page.locator(".config-email").first().innerText()).replace(/\s+/g, " ");
  expect(/HTTPS upload to/.test(summary) && !summary.includes(key2), `the summary never shows the key (${summary})`);

  // ── the first key was replaced; the new one works for an upload shaped like the Atom's ──
  const old = await upload(firstKey, { bme680_temperature: 20.5 });
  expect(old.status === 401, `the key from before the button no longer works (${old.status})`);
  const atom = await upload(key2, { bme680_temperature: 23.4, bme680_relative_humidity: 41, bme680_pressure: 835.2 });
  expect(atom.status === 202, `an upload with the new key is accepted (${atom.status})`);

  await page.waitForTimeout(2500); // uploads are written in batches, once a second
  await page.goto(stationUrl, { waitUntil: "networkidle" });
  await page.getByText(/23\.4/).first().waitFor({ timeout: 15000 }).then(
    () => ok("the reading shows on the station page"),
    () => bad("the reading did not show on the station page"),
  );

  // ── flashing again: the site asks first, then makes another key ──
  await page.getByRole("button", { name: "Flash a board for this station" }).click();
  await page.getByRole("button", { name: "Continue" }).waitFor({ timeout: 8000 }).then(
    () => ok("a station that has already sent data asks before replacing its key"),
    () => bad("expected a confirmation before replacing a key that is in use"),
  );
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL((u) => u.pathname.endsWith("/flash-wizard/index.html"), { timeout: 20000 });
  await page.waitForLoadState("networkidle");
  const key3 = await page.locator("#esp_up_key").inputValue();
  expect(key3.startsWith("iotwx_") && key3 !== key2, "another new key");
  expect((await upload(key2, { bme680_temperature: 1 })).status === 401, "the second key stopped working");
  expect((await upload(key3, { bme680_temperature: 24 })).status === 202, "the third key works");

  // ── step 1 of the wizard: name the station, then the flasher opens ready for it ──
  await page.goto(`${base}/configure?link=wifi`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Configure your station" }).waitFor();
  const NAME2 = `Pole top ${stamp}`;
  await page.getByLabel("Station name").fill(NAME2);
  await page.getByRole("button", { name: "Continue to the flasher" }).click();
  await page.waitForURL((u) => u.pathname.endsWith("/flash-wizard/index.html"), { timeout: 20000 });
  await page.waitForLoadState("networkidle");
  const setup2 = await savedSetup();
  const slug2 = setup2.station;
  expect(typeof slug2 === "string" && slug2 !== slug && /pole-top/.test(slug2), `the new station was made from its name (${slug2})`);
  expect(!page.url().includes("iotwx_"), "the key is not in the address");
  expect((await page.locator("#esp_id").inputValue()) === slug2.slice(0, 47), "the device id is the new station");
  const keyNew = await page.locator("#esp_up_key").inputValue();
  expect(keyNew.startsWith("iotwx_") && (await page.locator("#esp_dest").inputValue()) === "https", "the key and HTTPS upload are already set");
  expect(await page.locator("#espLocSection").isHidden(), "no location to type: the station already has its place");
  await page.locator("#esp_wifi_ssid").fill("Test Network");
  await page.locator("#configForm button[type=submit]").first().click();
  await page.waitForURL((u) => u.pathname.endsWith("/flash.html"), { timeout: 15000 });
  expect((await savedSetup()).station === slug2, "the station stays attached through to the flashing page");
  const nextHref = await page.locator('a.btn-primary:has-text("Next: Deploy and Publish")').getAttribute("href");
  expect(nextHref === `/deploy?station=${encodeURIComponent(slug2)}`, `Next opens Deploy and Publish on this station (${nextHref})`);
  expect((await upload(keyNew, { bme680_temperature: 19.25, wifi_rssi: -51 })).status === 202, "the board's first upload is accepted");
  await page.waitForTimeout(2500);
  await page.locator('a.btn-primary:has-text("Next: Deploy and Publish")').click();
  await page.waitForURL((u) => u.pathname === "/deploy", { timeout: 15000 });
  await page.getByText(/^Reporting\./).first().waitFor({ timeout: 20000 }).then(
    () => ok("Deploy and Publish shows the station as reporting, with nothing to copy first"),
    () => bad("Deploy and Publish did not show the station as reporting"),
  );
  expect(await page.getByRole("heading", { name: "1. Check that it is reporting" }).isVisible(), "step 1 there is a check, not a key to make");
  expect(await page.getByRole("button", { name: /Make a key and show settings/ }).isHidden(), "the key button is folded away under 'Other ways to send data'");

  // ── a station you already have: pick it from the link, no name to type, a confirmation before the key is replaced ──
  await page.goto(`${base}/configure?station=${slug}`, { waitUntil: "networkidle" });
  expect(await page.getByLabel("Station name").count() === 0, "an existing station needs no new name");
  await page.getByRole("button", { name: "Continue to the flasher" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL((u) => u.pathname.endsWith("/flash-wizard/index.html"), { timeout: 20000 });
  await page.waitForLoadState("networkidle");
  const key4 = await page.locator("#esp_up_key").inputValue();
  expect(key4.startsWith("iotwx_") && key4 !== key3, "an existing station gets a new key for the flasher");
  expect((await upload(key3, { bme680_temperature: 2 })).status === 401, "and its previous key stopped working");

  expect(errors.length === 0, `no page errors (${errors.join(" | ")})`);
} catch (e) {
  bad(`unexpected error: ${e instanceof Error ? e.stack : e}`);
} finally {
  await browser.close();
}
console.log(failed ? "\nSome checks FAILED" : "\nAll flash-station checks passed");
process.exit(failed ? 1 : 0);
