#!/usr/bin/env node
/**
 * The chat knows where the person is, and takes them places:
 *   - "I want analysis" / "I want to flash" opens that place at once (and says so),
 *   - the first thing said when the chat opens is about what the person has done: a board set up in the flasher, a station that is sending,
 *     a plan that is not saved; each with buttons, and "Show me how" opens Deploy and Publish for that station,
 *   - it does not speak first again for the same thing, and nothing is said unasked once the chat is open.
 * No language model is needed: this runs the keyword path (the model only adds paraphrases on top).
 *
 *   node scripts/e2e-chat-assist.mjs [baseUrl]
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
const newPage = async (ctx) => {
  const p = await ctx.newPage();
  p.on("pageerror", (e) => !/ViewTransition|Transition was aborted/.test(e.message) && errors.push(e.message));
  return p;
};
// Opens the chat, unless it is already open (it stays open from page to page, in this tab).
const openChat = async (p) => {
  const dlg = p.getByRole("dialog", { name: /Plan your station by chatting/ });
  const btn = p.getByRole("button", { name: "Chat to plan your station" });
  await Promise.race([dlg.waitFor({ timeout: 4000 }).catch(() => undefined), btn.waitFor({ timeout: 4000 }).catch(() => undefined)]);
  if (!(await dlg.isVisible())) await btn.click();
  return dlg;
};
const botText = async (dlg) => (await dlg.locator(".whitespace-pre-line").allInnerTexts()).join("\n");

try {
  // ── someone with nothing yet: asking to go takes them there ──
  const guest = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const gp = await newPage(guest);
  await gp.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await gp.waitForTimeout(1500);
  let dlg = await openChat(gp);
  await dlg.getByText(/Let's plan your station together/).waitFor({ timeout: 10000 });
  expect(!(await botText(dlg)).includes("Hi! I see"), "with nothing going on, the chat opens with the planning questions, as before");
  await dlg.getByLabel("Your answer").fill("I want analysis");
  await dlg.getByLabel("Your answer").press("Enter");
  await dlg.getByText("Opening Analysis…").waitFor({ timeout: 10000 });
  await gp.waitForURL((u) => u.pathname === "/analysis", { timeout: 10000 });
  ok('"I want analysis" opens Analysis at once, and the chat says so');
  await gp.waitForTimeout(1800);
  dlg = gp.getByRole("dialog", { name: /Plan your station by chatting/ });
  expect(await dlg.isVisible(), "and the chat stays open on the new page");


  expect((await botText(dlg)).includes("Opening Analysis"), "with the conversation still in it");
  await dlg.getByLabel("Your answer").fill("take me to the map");
  await dlg.getByLabel("Your answer").press("Enter");
  await gp.waitForURL((u) => u.pathname === "/map", { timeout: 10000 });
  ok('"take me to the map" opens the map');
  await gp.waitForTimeout(1500);
  dlg = gp.getByRole("dialog", { name: /Plan your station by chatting/ });
  await dlg.getByLabel("Your answer").fill("I want to flash");
  await dlg.getByLabel("Your answer").press("Enter");
  await gp.waitForURL((u) => u.pathname.endsWith("/flash-wizard/index.html"), { timeout: 15000 });
  ok('"I want to flash" opens the flasher');

  // an answer to a planning question is still an answer
  await gp.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await gp.evaluate(() => sessionStorage.clear());
  await gp.reload({ waitUntil: "domcontentloaded" });
  await gp.waitForTimeout(1200);
  dlg = await openChat(gp);
  await dlg.getByText(/Let's plan your station together/).waitFor({ timeout: 10000 });
  await dlg.getByLabel("Your answer").fill("community");
  await dlg.getByLabel("Your answer").press("Enter");
  await dlg.getByText(/Got it/).first().waitFor({ timeout: 10000 });
  expect(new URL(gp.url()).pathname === "/", "the word community, as an answer, is an answer and goes nowhere");
  await guest.close();

  // ── someone signed in who set up a board in the flasher ──
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await newPage(ctx);
  await page.goto(`${base}/login?next=/account`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /sign up/i }).click();
  await page.getByLabel("Name").fill("Chat Owner");
  await page.getByLabel("Email").fill(`chat-${stamp}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("correct-horse-battery");
  await page.getByLabel("Confirm password").fill("correct-horse-battery");
  await page.getByRole("button", { name: /^create account$/i }).click();
  await page.waitForURL((u) => u.pathname === "/account");

  const NAME = `Chat roof ${stamp}`;
  const made = await page.evaluate(async (name) => (await fetch("/api/flasher/station", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) })).json(), NAME);
  await page.evaluate((slug) => sessionStorage.setItem("iotwx_setup", JSON.stringify({ device: "esp32", station: slug, config: { id: slug, up_mode: "https" } })), made.slug);
  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1800);
  dlg = await openChat(page);
  await dlg.getByText(/bring this device online on our system and see its data, right\?/).waitFor({ timeout: 15000 });
  await dlg.getByRole("group", { name: "Suggestions" }).waitFor({ timeout: 15000 }); // the buttons show once the message has been typed out
  const said = await botText(dlg);
  expect(said.includes(NAME) && /If you want, tell me and I'll show you how!/.test(said), "after a board was set up in the flasher, the chat says it can bring it online and see its data, and offers to show how");
  const chips = dlg.getByRole("group", { name: "Suggestions" });
  expect((await chips.getByRole("button").allInnerTexts()).join("|") === "Show me how|Not now|Plan a new station", "with three buttons: Show me how, Not now, Plan a new station");
  expect((await dlg.getByRole("group", { name: "Quick answers" }).count()) === 0, "and the planning questions wait (they are not shown at the same time)");
  await chips.getByRole("button", { name: "Show me how" }).click();
  await dlg.getByText(/Here is how:/).waitFor({ timeout: 10000 });
  await page.waitForURL((u) => u.pathname === "/deploy" && u.searchParams.get("station") === made.slug, { timeout: 10000 });
  ok("Show me how says the steps and opens Deploy and Publish for that station");

  // not said again in this session
  await page.evaluate(() => sessionStorage.removeItem("iotwx_chat_v1")); // a fresh chat window; what was suggested is still remembered
  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);
  dlg = await openChat(page);
  await dlg.getByText(/Let's plan your station together/).waitFor({ timeout: 15000 });
  ok("the same suggestion is not made again in the same session");

  // ── the station is sending: offer to open it ──
  await fetch(`${base}/api/ingest`, { method: "POST", headers: { "x-api-key": made.key, "content-type": "application/json" }, body: JSON.stringify({ values: { temp_c: 20 } }) });
  await page.waitForTimeout(2500);
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);
  dlg = await openChat(page);
  await dlg.getByText(/is sending readings/).waitFor({ timeout: 15000 });
  ok("once the station sends readings, the chat offers to open it");
  await dlg.getByRole("group", { name: "Suggestions" }).getByRole("button", { name: "Open my station" }).click();
  await page.waitForURL((u) => u.pathname === `/stations/${made.slug}`, { timeout: 10000 });
  ok("and Open my station opens it");

  // ── a plan that is not saved ──
  const draft = JSON.stringify({
    answers: { intent: "watch", place: "urban", power: "outlet", link: "wifi", measures: ["air", "rain"], sharp: false, count: 1, surprises: [], who: [], progress: [], gaps: [], resources: [], sharing: null, gdex: false, location: { lat: 40, lon: -105, label: "x" } },
    step: "place", checks: {}, goals: [], goalLog: [], goalsTouched: true, siteName: "Chat plan", startedAt: "",
  });
  await page.evaluate((d) => { sessionStorage.setItem("iotwx_chat_seen", JSON.stringify([]) ); localStorage.setItem("openiotwx-draft-v3", d); }, draft);
  // the station is already sending, so mark that suggestion as made and look at the next one
  await page.evaluate((slug) => { sessionStorage.removeItem("iotwx_chat_v1"); sessionStorage.setItem("iotwx_chat_seen", JSON.stringify([`reporting:${slug}`])); }, made.slug);
  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1800);
  dlg = await openChat(page);
  await dlg.getByText(/You have a plan for "Chat plan"/).waitFor({ timeout: 15000 });
  ok("a complete plan that is not saved gets a suggestion to open, save and share it");
  await dlg.getByRole("group", { name: "Suggestions" }).getByRole("button", { name: "Not now" }).click();
  await dlg.getByText(/No problem\. Tell me where you want to go/).waitFor({ timeout: 10000 });
  await dlg.getByRole("group", { name: "Suggestions" }).getByRole("button", { name: "Plan a new station" }).click();
  await dlg.getByText(/Let's plan your station together/).waitFor({ timeout: 10000 });
  ok("Not now is fine, and Plan a new station starts the questions");

  expect(errors.length === 0, `no page errors (${errors.join(" | ")})`);
} catch (e) {
  bad(`unexpected error: ${e instanceof Error ? e.stack : e}`);
} finally {
  await browser.close();
}
console.log(failed ? "\nSome checks FAILED" : "\nAll chat assistant checks passed");
process.exit(failed ? 1 : 0);
