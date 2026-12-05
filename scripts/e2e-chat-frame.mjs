#!/usr/bin/env node
/**
 * The chat stays with the person.
 *   - it does not close when it takes someone to a page, and it is open, with the same conversation, on the next page,
 *   - the flasher (a plain page of its own) has the chat too, in a frame in its corner, and it is the same conversation,
 *   - what the chat does in the flasher (take you to a page) moves the whole page, and the chat is still open there,
 *   - one person's flasher settings (their station key), chat and plan are not shown to the next person on the same tab and device.
 *
 *   node scripts/e2e-chat-frame.mjs [baseUrl]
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
const errors = [];
const watch = (p) => p.on("pageerror", (e) => !/ViewTransition|Transition was aborted/.test(e.message) && errors.push(e.message));
const signUp = async (page, label) => {
  await page.goto(`${base}/login?next=/account`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /sign up/i }).click();
  await page.getByLabel("Name").fill(label);
  await page.getByLabel("Email").fill(`${label.toLowerCase().replace(/\W+/g, "")}-${stamp}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("correct-horse-battery");
  await page.getByLabel("Confirm password").fill("correct-horse-battery");
  await page.getByRole("button", { name: /^create account$/i }).click();
  await page.waitForURL((u) => u.pathname === "/account");
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  watch(page);

  // ── it stays open when it takes someone to a page ──
  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Chat to plan your station" }).click();
  let dlg = page.getByRole("dialog", { name: /Plan your station by chatting/ });
  await dlg.getByText(/Let's plan your station together/).waitFor({ timeout: 10000 });
  await dlg.getByLabel("Your answer").fill("take me to the map");
  await dlg.getByLabel("Your answer").press("Enter");
  await page.waitForURL((u) => u.pathname === "/map", { timeout: 10000 });
  await page.waitForTimeout(1800);
  expect(await dlg.isVisible(), "the chat is still open after it takes you to a page");
  expect((await dlg.innerText()).includes("Opening the network map"), "with the conversation still in it");
  await dlg.getByText(/This is the network map./).waitFor({ timeout: 10000 });
  ok("and it says what the page is for, not the planning question it was on");
  expect((await dlg.getByText("A place and the people there").count()) === 0, "the planning choices are not repeated on the new page");

  // ── a page load (the flasher) keeps it open, in a frame, with the same conversation ──
  await page.goto(`${base}/flash-wizard/index.html?device=esp32&link=wifi`, { waitUntil: "domcontentloaded" });
  const frame = page.locator("iframe#iotwx-chat");
  await frame.waitFor({ timeout: 15000 });
  const inFrame = page.frameLocator("iframe#iotwx-chat");
  const fdlg = inFrame.getByRole("dialog", { name: /Plan your station by chatting/ });
  await fdlg.waitFor({ timeout: 20000 });
  ok("in the flasher the chat is there, open where it was left");
  expect((await fdlg.innerText()).includes("Opening the network map"), "and it is the same conversation");
  const box = await frame.boundingBox();
  expect(box && box.width > 400 && box.height > 400, `the frame is as big as the open chat (${Math.round(box.width)}x${Math.round(box.height)})`);
  // the rest of the flasher stays usable around it
  await page.locator("#esp_wifi_ssid").fill("Frame Wi-Fi");
  expect((await page.locator("#esp_wifi_ssid").inputValue()) === "Frame Wi-Fi", "and the flasher page is still usable");

  // close it: the frame shrinks to the button, and stays closed on the next page
  await fdlg.getByRole("button", { name: "Close the chat" }).click();
  await page.waitForFunction(() => document.getElementById("iotwx-chat").getBoundingClientRect().width < 120, null, { timeout: 8000 });
  ok("closed, the frame shrinks to just the button");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("iframe#iotwx-chat").waitFor();
  await inFrame.getByRole("button", { name: "Chat to plan your station" }).waitFor({ timeout: 15000 });
  ok("and it stays closed on the next page");

  // ask it to take you somewhere from the flasher
  await page.waitForTimeout(1500); // the frame is a page of its own: let it finish starting before the button is pressed
  await inFrame.getByRole("button", { name: "Chat to plan your station" }).click();
  await fdlg.waitFor({ timeout: 10000 });
  await fdlg.getByLabel("Your answer").fill("I want analysis");
  await fdlg.getByLabel("Your answer").press("Enter");
  await page.waitForURL((u) => u.pathname === "/analysis", { timeout: 15000 });
  await page.waitForTimeout(1800);
  dlg = page.getByRole("dialog", { name: /Plan your station by chatting/ });
  await dlg.waitFor({ timeout: 15000 });
  expect((await dlg.innerText()).includes("Opening Analysis"), "from the flasher, \"I want analysis\" moves the whole page and the chat is open there with the conversation");

  // ── "I need to flash my device": the flasher opens and the chat says how it goes there ──
  await page.evaluate(() => { sessionStorage.removeItem("iotwx_chat_v1"); localStorage.removeItem("openiotwx-draft-v3"); });
  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Chat to plan your station" }).click();
  dlg = page.getByRole("dialog", { name: /Plan your station by chatting/ });
  await dlg.getByText(/Let's plan your station together/).waitFor({ timeout: 10000 });
  await dlg.getByLabel("Your answer").fill("I need to flash my device");
  await dlg.getByLabel("Your answer").press("Enter");
  await page.waitForURL((u) => u.pathname.endsWith("/flash-wizard/index.html"), { timeout: 15000 });
  const flasherChat = page.frameLocator("iframe#iotwx-chat").getByRole("dialog", { name: /Plan your station by chatting/ });
  await flasherChat.getByText(/You're in the flasher. Here's how it goes:/).waitFor({ timeout: 20000 });
  ok("in the flasher the chat gives the steps for flashing");
  expect((await flasherChat.getByText("A place and the people there").count()) === 0, "and does not repeat the planning choices");
  const flashed = flasherChat.getByRole("group", { name: "Suggestions" }).getByRole("button", { name: "I've flashed the board" });
  await flashed.waitFor({ timeout: 15000 });
  await flashed.click();
  await flasherChat.getByText(/Nice, flash the microcontroller is done./).waitFor({ timeout: 10000 });
  await flasherChat.getByText(/step 1 of 10: Answer the survey/).waitFor({ timeout: 10000 });
  const ticked = await page.evaluate(() => JSON.parse(localStorage.getItem("openiotwx-draft-v3") || "{}").roadmap);
  expect(ticked && ticked.flash === true, "I've flashed the board ticks the step on the road and says what comes next");

  // ── one person's settings are not the next person's ──
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx2.newPage();
  watch(a);
  await signUp(a, "Person A");
  const made = await a.evaluate(async () => (await fetch("/api/flasher/station", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "A's station" }) })).json());
  await a.evaluate(({ slug, key }) => {
    sessionStorage.setItem("iotwx_setup", JSON.stringify({ device: "esp32", station: slug, config: { id: slug, up_mode: "https", up_key: key } }));
    localStorage.setItem("openiotwx-draft-v3", JSON.stringify({ answers: { intent: "watch", place: "urban", power: "outlet", link: "wifi", measures: ["air"], sharp: false, count: 1, surprises: [], who: [], progress: [], gaps: [], resources: [], sharing: null, gdex: false, location: { lat: 33, lon: -111, label: "Tempe" } }, step: "place", checks: {}, goals: [], goalLog: [], goalsTouched: false, siteName: "A's private place", startedAt: "", roadmap: {} }));
  }, { slug: made.slug, key: made.key });
  await a.reload({ waitUntil: "domcontentloaded" });
  await a.waitForTimeout(1500);
  await a.getByRole("button", { name: "Sign out" }).first().click().catch(() => undefined);
  await a.waitForFunction(() => sessionStorage.getItem("iotwx_setup") === null, null, { timeout: 15000 }).catch(() => undefined);
  const afterOut = await a.evaluate(() => ({ setup: sessionStorage.getItem("iotwx_setup"), planId: localStorage.getItem("openiotwx-plan-id") }));
  expect(afterOut.setup === null, "signing out forgets the flasher settings (and the station key in them)");

  // person B signs up in the same tab, with A's settings put back as if the sign-out had not cleared them
  await a.evaluate(({ slug, key }) => sessionStorage.setItem("iotwx_setup", JSON.stringify({ device: "esp32", station: slug, config: { id: slug, up_mode: "https", up_key: key } })), { slug: made.slug, key: made.key });
  await signUp(a, "Person B");
  await a.goto(`${base}/flash-wizard/index.html?device=esp32&link=wifi`, { waitUntil: "domcontentloaded" });
  await a.locator("#stationBox").waitFor({ state: "visible", timeout: 15000 });
  await a.waitForTimeout(800);
  const seen = await a.evaluate(() => ({
    status: document.getElementById("stationStatus").textContent,
    key: document.getElementById("esp_up_key").value,
    setup: sessionStorage.getItem("iotwx_setup"),
    draft: localStorage.getItem("openiotwx-draft-v3"),
  }));
  expect(!seen.status.includes(made.slug) && !seen.status.includes("is ready"), `a new person is not shown someone else's station (${JSON.stringify(seen.status)})`);
  expect(seen.key === "", "nor their station key");
  expect(!(seen.setup ?? "").includes(made.key), "and the key is no longer kept in the tab");
  expect(!(seen.draft ?? "").includes("A's private place"), "nor their plan: a different person signing in on the same device starts clean");

  expect(errors.length === 0, `no page errors (${errors.join(" | ")})`);
} catch (e) {
  bad(`unexpected error: ${e instanceof Error ? e.stack : e}`);
} finally {
  await browser.close();
}
console.log(failed ? "\nSome checks FAILED" : "\nAll chat frame checks passed");
process.exit(failed ? 1 : 0);
