#!/usr/bin/env node
/**
 * The road from the survey to the forecast, saved progress, and the chat's approved answers.
 *   - the plan page shows ten steps; the site ticks what it can see, the person ticks the rest,
 *   - the ticks survive a reload, are kept with the saved plan in the account, and come back when that plan is opened,
 *   - the chat knows where the person is: "ok I did this, what should I do next?" ticks the step and says what follows,
 *   - "what is GDEX?" gets the approved answer (GDEX's own words) with a link to its page; a question it has no answer for gets none, not a guess.
 *
 *   node scripts/e2e-roadmap.mjs [baseUrl]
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

const DRAFT = JSON.stringify({
  answers: { intent: "watch", place: "urban", power: "outlet", link: "wifi", measures: ["air", "rain"], sharp: false, count: 1, surprises: [], who: [], progress: [], gaps: [], resources: [], sharing: null, gdex: false, location: { lat: 40.015, lon: -105.27, label: "Boulder" } },
  step: "place", checks: {}, goals: [{ id: "g1", text: "See the first reading" }], goalLog: [], goalsTouched: true, siteName: `Road ${stamp}`, startedAt: "", roadmap: {},
});

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const errors = [];
const newPage = async (ctx) => {
  const p = await ctx.newPage();
  p.on("pageerror", (e) => !/ViewTransition|Transition was aborted/.test(e.message) && errors.push(e.message));
  return p;
};
const openChat = async (p) => {
  await p.getByRole("button", { name: "Chat to plan your station" }).click();
  return p.getByRole("dialog", { name: /Plan your station by chatting/ });
};
const state = (page, step) => page.locator(`[data-step="${step}"]`).getAttribute("data-state");
const say = async (dlg, text) => {
  await dlg.getByLabel("Your answer").fill(text);
  await dlg.getByLabel("Your answer").press("Enter");
};

try {
  // ── someone signed out: the approved answers need no account ──
  const guest = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const gp = await newPage(guest);
  await gp.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await gp.waitForTimeout(1500);
  let dlg = await openChat(gp);
  await dlg.getByText(/Let's plan your station together/).waitFor({ timeout: 10000 });
  await say(dlg, "what is GDEX");
  await dlg.getByText(/NSF NCAR's Findable, Accessible, Interoperable, and Reusable \(FAIR\) and CoreTrustSeal certified data commons for Earth System Science/).waitFor({ timeout: 10000 });
  ok("\"what is GDEX\" gets GDEX's own description of itself");
  const more = dlg.getByRole("group", { name: "Suggestions" }).getByRole("button", { name: /Read more: About GDEX/ });
  await more.waitFor({ timeout: 10000 });
  const [popup] = await Promise.all([gp.context().waitForEvent("page"), more.click()]);
  expect(popup.url().startsWith("https://gdex.ucar.edu/about-gdex"), `with a button that opens the source in a new tab (${popup.url().slice(0, 40)})`);
  await popup.close();
  expect((await dlg.getByText(/When you're ready, we carry on with the plan/).count()) >= 1, "and it carries on with the planning question afterwards");
  await say(dlg, "what is a frobnicator");
  await dlg.getByText(/I don't have an approved answer for that, and I would rather not guess/).waitFor({ timeout: 10000 });
  ok("a \"what is ...\" it has no approved answer for says so, and does not guess");
  await say(dlg, "who can use GDEX?");
  await dlg.getByText(/accessible to US researchers through a range of allocations opportunities/).waitFor({ timeout: 10000 });
  ok("neighbouring questions have their own approved answers");
  await guest.close();

  // ── an account, a ready plan, the road ──
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await newPage(ctx);
  await page.goto(`${base}/login?next=/account`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /sign up/i }).click();
  await page.getByLabel("Name").fill("Road Owner");
  await page.getByLabel("Email").fill(`road-${stamp}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("correct-horse-battery");
  await page.getByLabel("Confirm password").fill("correct-horse-battery");
  await page.getByRole("button", { name: /^create account$/i }).click();
  await page.waitForURL((u) => u.pathname === "/account");
  await page.evaluate((d) => localStorage.setItem("openiotwx-draft-v3", d), DRAFT);
  await page.goto(`${base}/plan`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("roadmap").waitFor({ timeout: 20000 });
  expect((await page.locator("[data-testid=roadmap] li").count()) === 10, "the plan page shows the ten steps");
  expect((await state(page, "survey")) === "done" && (await state(page, "plan")) === "done", "the survey and the plan are ticked by the site");
  expect((await state(page, "purchase")) === "next", "and the person is at step 3, order the parts");
  expect((await page.locator("[data-step=gdex]").innerText()).includes("optional"), "the GDEX step is marked optional");

  // tick by hand
  await page.getByLabel("Order the parts: done").check();
  expect((await state(page, "purchase")) === "done" && (await state(page, "print")) === "next", "ticking a step moves the person to the next");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByTestId("roadmap").waitFor({ timeout: 20000 });
  expect((await state(page, "purchase")) === "done", "the tick is still there after a reload");

  // saved with the plan
  await page.getByRole("button", { name: "Save plan", exact: true }).click();
  await page.getByRole("button", { name: "Save another plan" }).waitFor({ timeout: 15000 });
  await page.getByLabel("Print the housing: done").check();
  await page.waitForTimeout(2500); // the progress is saved a moment after the tick
  await page.evaluate(() => { localStorage.removeItem("openiotwx-draft-v3"); sessionStorage.clear(); });
  await page.goto(`${base}/account`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Open", exact: true }).first().click();
  await page.waitForURL((u) => u.pathname === "/plan", { timeout: 10000 });
  await page.getByTestId("roadmap").waitFor({ timeout: 20000 });
  expect((await state(page, "purchase")) === "done" && (await state(page, "print")) === "done" && (await state(page, "assemble")) === "next", "opened from the account on a clean device, the plan brings its progress back");

  // ── the chat knows where they are ──
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2000);
  dlg = await openChat(page);
  await dlg.getByText(/You're on step 5 of 10 of the road to your data: put the parts in the housing/).waitFor({ timeout: 15000 });
  ok("opened, the chat says which step they are on");
  await dlg.getByRole("group", { name: "Suggestions" }).getByRole("button", { name: "Walk me through it" }).click();
  await dlg.getByText(/Put the board and sensors into the housing as the assembly guide shows/).waitFor({ timeout: 10000 });
  ok("and Walk me through it gives the guide for that step");
  await say(dlg, "ok I did this, what should I do next?");
  await dlg.getByText(/Nice, put the parts in the housing is done/).waitFor({ timeout: 10000 });
  await dlg.getByText(/step 6 of 10: Flash the microcontroller/).waitFor({ timeout: 10000 });
  ok("\"ok I did this, what should I do next?\" ticks the step and says what follows");
  await dlg.getByRole("group", { name: "Suggestions" }).getByRole("button", { name: "Open the flasher" }).waitFor({ timeout: 10000 });
  ok("with a button to the right place");
  await say(dlg, "I flashed the board");
  await dlg.getByText(/Nice, flash the microcontroller is done/).waitFor({ timeout: 10000 });
  await say(dlg, "where am I?");
  await dlg.getByText(/Here is where you are:/).waitFor({ timeout: 10000 });
  await dlg.getByText(/Next: Deploy and Publish./).waitFor({ timeout: 10000 }); // the end of the message, once it has been typed out
  const rows = await dlg.locator(".whitespace-pre-line").last().innerText();
  expect(/✓ 5\. Put the parts in the housing/.test(rows) && /✓ 6\. Flash the microcontroller/.test(rows) && /○ 7\. Deploy and Publish/.test(rows), "\"where am I?\" lists the steps with what is done");
  await page.goto(`${base}/plan`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("roadmap").waitFor({ timeout: 20000 });
  expect((await state(page, "assemble")) === "done" && (await state(page, "flash")) === "done" && (await state(page, "deploy")) === "next", "what the chat ticked shows on the plan page");

  expect(errors.length === 0, `no page errors (${errors.join(" | ")})`);
} catch (e) {
  bad(`unexpected error: ${e instanceof Error ? e.stack : e}`);
} finally {
  await browser.close();
}
console.log(failed ? "\nSome checks FAILED" : "\nAll roadmap checks passed");
process.exit(failed ? 1 : 0);
