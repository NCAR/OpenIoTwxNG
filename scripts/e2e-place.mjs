#!/usr/bin/env node
/**
 * Place and name carried from the plan, and place suggestions while typing. The outside place service is answered by the test
 * itself (so it never depends on the internet), and checks that:
 *   - typing in "Where is it?" on the plan pages lists places letter by letter, and choosing one sets the point,
 *   - the flasher starts from what the plan already holds (the place's name and where it is), editable,
 *   - the flasher's own place box also suggests places, and a new station is registered with its place.
 *
 *   node scripts/e2e-place.mjs [baseUrl]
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

const PLACES = [
  { name: "Boulder", admin1: "Colorado", country: "United States", latitude: 40.01499, longitude: -105.27055, elevation: 1624, postcodes: ["80301"] },
  { name: "Boulder", admin1: "Montana", country: "United States", latitude: 46.23659, longitude: -112.12083, elevation: 1496, postcodes: ["59632"] },
];

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => !/ViewTransition|Transition was aborted/.test(e.message) && errors.push(e.message));
const asked = [];
await ctx.route("**/geocoding-api.open-meteo.com/**", (route) => {
  asked.push(new URL(route.request().url()).searchParams.get("name"));
  route.fulfill({ json: { results: PLACES } });
});
await ctx.route("**/tile.openstreetmap.org/**", (route) =>
  route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg==", "base64") }),
);
await ctx.route("**/api.open-meteo.com/v1/elevation**", (route) => route.fulfill({ json: { elevation: [1624] } }));

try {
  // ── "Where is it?" suggests places while typing ──
  await page.goto(`${base}/analysis`, { waitUntil: "domcontentloaded" });
  const box = page.locator("#site-location");
  await box.waitFor();
  await page.waitForTimeout(1200); // let the page finish starting
  await box.fill("");
  await box.pressSequentially("bould", { delay: 60 });
  const options = page.getByRole("option");
  await options.first().waitFor({ timeout: 8000 });
  expect((await options.count()) === 2 && (await options.first().innerText()).includes("Boulder, Colorado, United States"), "typing letters lists places in a dropdown");
  expect((await options.first().innerText()).includes("80301"), "with the postal code beside each");
  expect(asked.length >= 1 && asked.every((q) => q.length >= 2), `the service is asked for what was typed (${asked.join(", ")})`);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.getByText("Boulder, Colorado, United States").first().waitFor({ timeout: 8000 });
  ok("choosing one sets the place (the page switches to that place's profile)");
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem("openiotwx-draft-v3")).answers.location);
  expect(Math.abs(draft.lat - 40.01499) < 1e-4 && Math.abs(draft.lon + 105.27055) < 1e-4 && draft.label === "Boulder, Colorado, United States", `and the point is kept with the plan (${draft.lat}, ${draft.lon})`);
  expect((await page.getByRole("option").count()) === 0, "and the list closes");

  // ── an account, and a plan with a place already in it ──
  await page.goto(`${base}/login?next=/account`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /sign up/i }).click();
  await page.getByLabel("Name").fill("Place Owner");
  await page.getByLabel("Email").fill(`place-${stamp}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("correct-horse-battery");
  await page.getByLabel("Confirm password").fill("correct-horse-battery");
  await page.getByRole("button", { name: /^create account$/i }).click();
  await page.waitForURL((u) => u.pathname === "/account");

  await page.evaluate(() =>
    localStorage.setItem(
      "openiotwx-draft-v3",
      JSON.stringify({ answers: { location: { lat: 40.015, lon: -105.27, label: "NCAR Spot, Boulder" } }, siteName: "NCAR Spot", step: 0, checks: {}, goals: [], goalLog: [], goalsTouched: false, startedAt: "" }),
    ),
  );
  await page.goto(`${base}/flash-wizard/index.html?device=esp32&link=wifi&from=plan`, { waitUntil: "domcontentloaded" });
  await page.locator("#stationBox").waitFor({ state: "visible", timeout: 10000 });
  expect((await page.locator("#stationName").inputValue()) === "NCAR Spot", "the flasher starts from the plan's name for the place");
  expect((await page.locator("#stationPlace").count()) === 0, "the station block does not ask for the place a second time");
  expect((await page.locator("#esp_search").inputValue()) === "NCAR Spot, Boulder" && Math.abs(Number(await page.locator("#esp_latitude").inputValue()) - 40.015) < 1e-4, "the one Station Location section starts from where the plan says it is");
  await page.locator("#esp_map.leaflet-container").waitFor({ timeout: 10000 });
  await page.locator("#esp_map .leaflet-marker-icon").waitFor({ timeout: 10000 });
  ok("it has a map, with the pin already on that place");

  // the person can change both: the name, and the place (by search or by the map)
  await page.locator("#stationName").fill(`NCAR Spot ${stamp}`);
  await page.locator("#esp_search").fill("");
  await page.locator("#esp_search").pressSequentially("bould", { delay: 60 });
  const fopt = page.locator("#esp_search ~ .dd-list .dd-opt");
  await fopt.first().waitFor({ timeout: 8000 });
  expect((await fopt.count()) === 2, "the place search suggests places while typing");
  await fopt.nth(1).click();
  expect(Math.abs(Number(await page.locator("#esp_latitude").inputValue()) - 46.23659) < 1e-4, "choosing one fills the numbers");
  const pinBefore = await page.locator("#esp_map .leaflet-marker-icon").boundingBox();
  await page.locator("#esp_map").click({ position: { x: 120, y: 80 } });
  await page.waitForFunction((before) => Math.abs(Number(document.getElementById("esp_latitude").value) - before) > 0.0001, 46.23659, { timeout: 8000 });
  const pinnedLat = Number(await page.locator("#esp_latitude").inputValue());
  const pinnedLon = Number(await page.locator("#esp_longitude").inputValue());
  const pinAfter = await page.locator("#esp_map .leaflet-marker-icon").boundingBox();
  expect(Math.abs(pinAfter.x - pinBefore.x) > 5 || Math.abs(pinAfter.y - pinBefore.y) > 5, "clicking the map drops the pin there");
  ok(`and sets the numbers from it (${pinnedLat.toFixed(4)}, ${pinnedLon.toFixed(4)})`);

  await page.locator("#stationGo").click();
  await page.locator("#stationStatus.ok").waitFor({ timeout: 15000 });
  const slug = await page.locator("#esp_id").inputValue();
  await page.goto(`${base}/stations/${slug}`, { waitUntil: "networkidle" });
  const lat = await page.locator('input[placeholder="39.9784"]').first().inputValue();
  const lon = await page.locator('input[placeholder="-105.2749"]').first().inputValue();
  expect(Math.abs(Number(lat) - pinnedLat) < 0.001 && Math.abs(Number(lon) - pinnedLon) < 0.001, `the new station was registered with the place pinned on the map (${lat}, ${lon})`);

  // ── the plan's own place, left alone, goes through as it is ──
  await page.goto(`${base}/flash-wizard/index.html?device=esp32&link=wifi&from=plan`, { waitUntil: "domcontentloaded" });
  await page.locator("#stationBox").waitFor({ state: "visible", timeout: 10000 });
  await page.locator("#stationName").fill(`Plan place ${stamp}`);
  await page.locator("#stationGo").click();
  await page.locator("#stationStatus.ok").waitFor({ timeout: 15000 });
  const slug2 = await page.locator("#esp_id").inputValue();
  await page.goto(`${base}/stations/${slug2}`, { waitUntil: "networkidle" });
  const lat2 = await page.locator('input[placeholder="39.9784"]').first().inputValue();
  const elev2 = await page.locator('input[placeholder="1830"]').first().inputValue();
  expect(Math.abs(Number(lat2) - 40.015) < 0.001 && elev2 === "1624", `the plan's place is used as it is, with its elevation (${lat2}, ${elev2} m)`);

  // ── moving the pin after the station is registered: it is updated when the Wi-Fi step is submitted ──
  await page.goto(`${base}/flash-wizard/index.html?device=esp32&link=wifi&from=plan`, { waitUntil: "domcontentloaded" });
  await page.locator("#stationBox").waitFor({ state: "visible", timeout: 10000 });
  await page.locator("#stationName").fill(`Moved pin ${stamp}`);
  await page.locator("#stationGo").click();
  await page.locator("#stationStatus.ok").waitFor({ timeout: 15000 });
  const slug3 = await page.locator("#esp_id").inputValue();
  await page.locator("#esp_map").click({ position: { x: 380, y: 170 } });
  await page.waitForFunction(() => Math.abs(Number(document.getElementById("esp_latitude").value) - 40.015) > 0.0001, null, { timeout: 8000 });
  const movedLat = Number(await page.locator("#esp_latitude").inputValue());
  await page.locator("#esp_wifi_ssid").fill("Test Network");
  await page.locator('#configForm button[type=submit]').first().click();
  await page.waitForURL((u) => u.pathname.endsWith("/flash.html"), { timeout: 15000 });
  await page.waitForTimeout(1500);
  const check = await page.evaluate(async (slug) => {
    const r = await fetch("/api/flasher/station");
    return r.ok ? (await r.json()).stations.length : -1;
  }, slug3);
  await page.goto(`${base}/stations/${slug3}`, { waitUntil: "networkidle" });
  const lat3 = Number(await page.locator('input[placeholder="39.9784"]').first().inputValue());
  expect(check > 0 && Math.abs(lat3 - movedLat) < 0.001, `a place changed after registering is saved with the station when you continue (${lat3.toFixed(4)})`);

  expect(errors.length === 0, `no page errors (${errors.join(" | ")})`);
} catch (e) {
  bad(`unexpected error: ${e instanceof Error ? e.stack : e}`);
} finally {
  await browser.close();
}
console.log(failed ? "\nSome checks FAILED" : "\nAll place checks passed");
process.exit(failed ? 1 : 0);
