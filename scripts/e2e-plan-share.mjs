#!/usr/bin/env node
/**
 * Saved plans, many of them, each shareable by a short id, a link and a QR code that anyone can open.
 *   - Save plan makes a plan; "Save another plan" makes a second one (it does not replace the first). Each has its own id.
 *   - The plan page shows the link and a QR code; the QR code is a real picture that decodes to the link.
 *   - Someone who is not signed in (a fresh browser) opens the link and sees the plan; a made-up id says it is not available.
 *   - "Stop sharing" closes the link for everyone; "Share again" opens it.
 *   - "Bring the stations online" (the NCAR network choice and Register) sits after the flasher part, not at the top.
 *
 *   node scripts/e2e-plan-share.mjs [baseUrl]
 */
import { chromium } from "playwright";
import QRCode from "qrcode";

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
const errors = [];
page.on("pageerror", (e) => !/ViewTransition|Transition was aborted/.test(e.message) && errors.push(e.message));

const DRAFT = (name) =>
  JSON.stringify({
    answers: {
      intent: "watch", place: "urban", power: "outlet", link: "wifi", measures: ["air", "rain"], sharp: false, count: 1,
      surprises: [], who: [], progress: [], gaps: [], resources: [], sharing: null, gdex: false,
      location: { lat: 40.015, lon: -105.27, label: "Boulder, Colorado" },
    },
    step: "place", checks: {}, goals: [{ id: "g1", text: "See the first reading within a day" }], goalLog: [], goalsTouched: true, siteName: name, startedAt: "",
  });

try {
  // ── an account and a ready plan ──
  await page.goto(`${base}/login?next=/account`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /sign up/i }).click();
  await page.getByLabel("Name").fill("Plan Owner");
  await page.getByLabel("Email").fill(`plans-${stamp}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("correct-horse-battery");
  await page.getByLabel("Confirm password").fill("correct-horse-battery");
  await page.getByRole("button", { name: /^create account$/i }).click();
  await page.waitForURL((u) => u.pathname === "/account");
  await page.evaluate((d) => localStorage.setItem("openiotwx-draft-v3", d), DRAFT(`Roof ${stamp}`));
  await page.goto(`${base}/plan`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Save this plan, and share it with anyone" }).waitFor({ timeout: 20000 });

  // ── where the registering part sits ──
  const order = await page.evaluate(() => {
    const y = (sel) => document.querySelector(sel)?.getBoundingClientRect().top + window.scrollY;
    const heading = (text) => [...document.querySelectorAll("h2")].find((h) => h.textContent.includes(text));
    const top = (h) => (h ? h.getBoundingClientRect().top + window.scrollY : null);
    return { save: top(heading("Save this plan")), flash: y("#flash"), online: top(heading("online")) };
  });
  expect(order.online !== null && order.flash !== null && order.online > order.flash, "Bring the station online (NCAR network, Register) comes after the flasher part");
  expect(order.save < order.flash, "and saving the plan stays near the top");
  expect((await page.getByRole("button", { name: /^Register \d+ station/ }).count()) === 1, "with its Register button there");

  // ── save, then save another ──
  await page.getByRole("button", { name: "Save plan", exact: true }).click();
  await page.getByRole("button", { name: "Save another plan" }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(800);
  expect((await page.locator('[data-testid="plan-share"]').count()) === 0, "Save plan saves it privately: no link or QR code appears by itself");
  await page.getByRole("button", { name: "Share plan", exact: true }).click();
  await page.getByTestId("plan-share").waitFor({ timeout: 15000 });
  const id1 = (await page.getByTestId("plan-public-id").innerText()).trim();
  expect(/^[a-f0-9]{12}$/.test(id1), `the first plan has its own short id (${id1})`);
  const link1 = await page.getByLabel("Share link").inputValue();
  expect(link1 === `${base}/p/${id1}`, `and a link (${link1})`);
  const qr = page.getByRole("img", { name: /QR code that opens the plan/ });
  await qr.waitFor({ timeout: 10000 });
  const src = await qr.getAttribute("src");
  expect(src.startsWith("data:image/png;base64,") && src.length > 800, "and a QR code picture");
  // Read the picture's squares back and compare them with the code a QR library makes for that exact link.
  const want = QRCode.create(link1, { errorCorrectionLevel: "M" }).modules;
  const same = await page.evaluate(
    async ({ src, size, data }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      const scale = img.naturalWidth / (size + 4);
      let wrong = 0;
      for (let r = 0; r < size; r++)
        for (let col = 0; col < size; col++) {
          const px = g.getImageData(Math.floor((col + 2.5) * scale), Math.floor((r + 2.5) * scale), 1, 1).data;
          const dark = px[0] + px[1] + px[2] < 384;
          if (dark !== Boolean(data[r * size + col])) wrong++;
        }
      return wrong;
    },
    { src, size: want.size, data: Array.from(want.data) },
  );
  expect(same === 0, `the QR code in the picture is the code for exactly that link (${same} squares differ)`);
  expect((await page.getByRole("link", { name: /Download QR code/ }).getAttribute("download")) === `plan-${id1}.png`, "that can be downloaded");

  await page.getByRole("button", { name: "Save another plan" }).waitFor();
  ok("the button now says Save another plan");
  await page.evaluate((d) => localStorage.setItem("openiotwx-draft-v3", d), DRAFT(`Roof two ${stamp}`));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /^Save (another )?plan$/ }).click();
  await page.getByRole("button", { name: "Save another plan" }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(600);
  expect(await page.locator('[data-testid="plan-share"]').evaluateAll((els) => els.filter((e) => !e.closest("[inert]")).length) === 0, "a second Save does not open or turn on sharing either");
  await page.getByRole("button", { name: "Share plan", exact: true }).click();
  await page.waitForFunction(() => { const e = document.querySelector('[data-testid="plan-share"]'); return Boolean(e && !e.closest("[inert]")); }, null, { timeout: 15000 });
  const id2 = (await page.getByTestId("plan-public-id").innerText()).trim();
  expect(id2 !== id1 && /^[a-f0-9]{12}$/.test(id2), `a second save is a second plan with another id (${id2})`);

  // ── the Share plan button ──
  const shareBtn = page.getByRole("button", { name: "Share plan", exact: true });
  await shareBtn.click();
  await page.locator('[inert] [data-testid="plan-share"]').waitFor({ state: "attached", timeout: 5000 });
  ok("Share plan hides the link again when nothing has changed (no new save)");
  await shareBtn.click();
  await page.waitForFunction(() => { const e = document.querySelector('[data-testid="plan-share"]'); return Boolean(e && !e.closest("[inert]")); }, null, { timeout: 5000 });
  expect((await page.getByTestId("plan-public-id").innerText()).trim() === id2, "and shows it again, for the same plan");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Save this plan, and share it with anyone" }).waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Share plan", exact: true }).click();
  await page.getByTestId("plan-share").waitFor({ state: "visible", timeout: 15000 });
  const id3 = (await page.getByTestId("plan-public-id").innerText()).trim();
  expect(/^[a-f0-9]{12}$/.test(id3) && id3 !== id2, `Share plan on a draft that was not saved yet saves it first, as a new plan (${id3})`);

  // ── Copy share link (in the side bar): saves the plan if needed, turns sharing on, and copies the short link ──
  await owner.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Save this plan, and share it with anyone" }).waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Copy share link" }).click();
  await page.waitForFunction(async () => /\/p\/[a-f0-9]{12}$/.test(await navigator.clipboard.readText().catch(() => "")), null, { timeout: 20000 });
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.startsWith(`${base}/p/`), `Copy share link copies the plan's short link (${copied})`);
  const guest = await browser.newContext();
  const gp = await guest.newPage();
  await gp.goto(copied, { waitUntil: "domcontentloaded" });
  await gp.getByRole("heading", { name: `Roof two ${stamp}` }).waitFor({ timeout: 20000 });
  ok("and that link opens for someone who is not signed in (pressing the button is what turned sharing on)");
  await guest.close();
  expect((await page.getByRole("button", { name: "Share plan", exact: true }).locator("svg").count()) === 1, "the Share plan button has the share icon");

  // ── the price bar is not locked in place ──
  const bar = await page.evaluate(() => {
    const el = document.querySelector("aside");
    const c = getComputedStyle(el);
    return { position: c.position, overflowY: c.overflowY, maxHeight: c.maxHeight, top: c.top };
  });
  expect(bar.position === "static" && bar.overflowY === "visible" && bar.maxHeight === "none", `the side bar with the prices is not locked: it scrolls with the page like everything else (${bar.position}, ${bar.overflowY})`);

  await page.goto(`${base}/account`, { waitUntil: "networkidle" });
  const rows = page.locator("section", { has: page.getByRole("heading", { name: "My saved plans" }) }).locator("li");
  expect((await rows.count()) === 4, "My saved plans lists all of them, none was replaced");
  const texts = await rows.allInnerTexts();
  expect([id1, id2, id3].every((id) => texts.some((t) => t.includes(id))), "each row shows its id");

  // Opening one plan's link leaves the others as they are.
  const shareButtons = page.getByRole("button", { name: /^Share$/ });
  await shareButtons.nth(0).click();
  await shareButtons.nth(1).click();
  await page.waitForTimeout(700);
  expect((await page.locator('[data-testid="plan-share"]').evaluateAll((els) => els.filter((e) => !e.closest("[inert]")).length)) === 2, "opening the Share part of a second plan does not close the first");

  // ── a stranger, signed out, opens the link ──
  const stranger = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const sp = await stranger.newPage();
  await sp.goto(link1, { waitUntil: "domcontentloaded" });
  await sp.getByRole("heading", { name: `Roof ${stamp}` }).waitFor({ timeout: 20000 });
  expect((await sp.getByText(`id ${id1}`).count()) >= 1 || (await sp.getByText(id1).count()) >= 1, "someone who is not signed in opens the link and sees the plan");
  expect(await sp.getByRole("button", { name: "Open in the planner" }).isVisible(), "and can take a copy into their own planner");
  expect((await sp.getByRole("heading", { name: "Checklist" }).count()) === 1, "with the checklist");
  await sp.goto(`${base}/p/aaaaaaaaaaaa`, { waitUntil: "domcontentloaded" });
  await sp.getByRole("heading", { name: "This plan is not available" }).waitFor({ timeout: 15000 });
  ok("an id that is not a plan says so");
  await sp.goto(`${base}/p/not-an-id`, { waitUntil: "domcontentloaded" });
  await sp.getByRole("heading", { name: "This plan is not available" }).waitFor({ timeout: 15000 });
  ok("and so does one that is not even an id");

  // ── stop sharing ──
  await page.goto(`${base}/account`, { waitUntil: "networkidle" });
  const row1 = page.locator("li", { hasText: id1 });
  await row1.getByRole("button", { name: /^Share/ }).click();
  await row1.getByRole("button", { name: "Stop sharing this plan" }).click();
  await row1.getByText("Sharing is off", { exact: true }).waitFor({ timeout: 10000 });
  await sp.goto(link1, { waitUntil: "domcontentloaded" });
  await sp.getByRole("heading", { name: "This plan is not available" }).waitFor({ timeout: 15000 });
  ok("Stop sharing closes the link for everyone");
  await row1.getByRole("button", { name: "Share this plan", exact: true }).click();
  await row1.getByRole("img", { name: /QR code/ }).waitFor({ timeout: 10000 });
  await sp.goto(link1, { waitUntil: "domcontentloaded" });
  await sp.getByRole("heading", { name: `Roof ${stamp}` }).waitFor({ timeout: 20000 });
  ok("and Share this plan opens it again");
  await stranger.close();

  expect(errors.length === 0, `no page errors (${errors.join(" | ")})`);
} catch (e) {
  bad(`unexpected error: ${e instanceof Error ? e.stack : e}`);
} finally {
  await browser.close();
}
console.log(failed ? "\nSome checks FAILED" : "\nAll plan sharing checks passed");
process.exit(failed ? 1 : 0);
