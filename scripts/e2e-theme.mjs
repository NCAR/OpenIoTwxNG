#!/usr/bin/env node
/**
 * Dark mode: the small lever left of the logo is hidden until the pointer is on the logo; clicking it switches the whole site
 * to dark (white backgrounds become very dark blue, dark text becomes white), keeps the choice, and the phone menu has the same switch.
 *
 *   node scripts/e2e-theme.mjs [baseUrl]
 */
import { chromium } from "playwright";

const base = process.argv[2] ?? "http://localhost:8080";
let failed = false;
const ok = (m) => console.log("ok  ", m);
const bad = (m) => { failed = true; console.error("FAIL:", m); };
const expect = (c, m) => (c ? ok(m) : bad(m));

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
const errors = [];
page.on("pageerror", (e) => !/ViewTransition|Transition was aborted/.test(e.message) && errors.push(e.message));
const attr = () => page.evaluate(() => document.documentElement.getAttribute("data-theme"));
const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const opacity = () => page.locator('[role="switch"][aria-label="Dark mode"]').first().evaluate((e) => Number(getComputedStyle(e).opacity));

try {
  await page.goto(`${base}/login`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: /sign in/i }).waitFor();
  expect((await attr()) === null && (await bg()) === "rgb(255, 255, 255)", "light by default, on a white page");
  expect((await opacity()) === 0, "the lever is hidden until the pointer is on the logo");
  const box = await page.locator('[role="switch"][aria-label="Dark mode"]').boundingBox();
  expect(box && box.width <= 16 && box.height <= 32, `and it is small and narrow (${box && Math.round(box.width)}x${box && Math.round(box.height)})`);

  await page.locator("header a[aria-label='OpenIoTwx home']").hover();
  let seen = 0;
  for (let i = 0; i < 40 && seen <= 0.95; i++) { await page.waitForTimeout(100); seen = await opacity(); } // the page may still be starting up
  expect(seen > 0.95, "it appears when the pointer is on the logo");

  // Moving from the logo over to the lever never loses the hover (no flicker between the two).
  const logo = await page.locator("header a[aria-label='OpenIoTwx home']").boundingBox();
  const zone = await page.locator('[data-testid="theme-zone"]').boundingBox();
  let steady = true;
  for (let x = Math.round(logo.x + 10); x >= Math.round(zone.x + 1); x -= 3) {
    await page.mouse.move(x, logo.y + 16);
    await page.waitForTimeout(100);
    if ((await opacity()) < 0.95) steady = false;
  }
  expect(steady, "it stays shown while the pointer moves between the logo and the lever");
  await page.mouse.move(zone.x + 4, logo.y + 16);
  await page.waitForTimeout(300);
  await page.getByRole("switch", { name: "Dark mode" }).click();
  await page.waitForTimeout(700);
  // After a click (the lever keeps focus) it must still hide once the pointer leaves.
  await page.mouse.move(700, 500);
  await page.waitForTimeout(1500);
  expect((await opacity()) === 0, "after clicking it, the lever hides again when the pointer leaves");
  await page.locator("header a[aria-label='OpenIoTwx home']").hover();
  await page.waitForTimeout(500);
  expect((await attr()) === "dark" && (await page.evaluate(() => localStorage.getItem("iotwx_theme"))) === "dark", "clicking it turns dark mode on and remembers it");
  const dark = await bg();
  const [r, g, b] = dark.match(/\d+/g).map(Number);
  expect(r < 12 && g < 16 && b < 32, `the page background is very dark (${dark})`);
  const ink = await page.evaluate(() => getComputedStyle(document.querySelector("h1")).color);
  const [hr, hg, hb] = ink.match(/\d+/g).map(Number);
  expect(hr > 200 && hg > 200 && hb > 200, `and the heading text is white (${ink})`);

  await page.reload({ waitUntil: "domcontentloaded" });
  expect((await attr()) === "dark", "it is still dark after reloading (set before the page paints)");

  await page.mouse.move(640, 500);
  await page.locator("header a[aria-label='OpenIoTwx home']").hover();
  await page.waitForTimeout(500);
  await page.getByRole("switch", { name: "Dark mode" }).click();
  await page.waitForTimeout(700);
  expect((await attr()) === null && (await bg()) === "rgb(255, 255, 255)", "clicking again goes back to the white page");

  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500); // let the page finish loading before using the menu
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("switch", { name: "Dark mode" }).click();
  await page.waitForTimeout(500);
  expect((await attr()) === "dark", "on a phone the menu has the same switch");

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1200);
  await page.mouse.move(700, 500);
  await page.keyboard.press("Tab");
  await page.waitForTimeout(500);
  expect((await opacity()) > 0.95, "with the keyboard, Tab brings the lever into view");

  // The flasher pages follow the same choice, with the same lever.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${base}/flash-wizard/index.html`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => localStorage.setItem("iotwx_theme", "light"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(800);
  const flasherBg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect((await flasherBg()) === "rgb(255, 255, 255)", "the flasher is white when the site is set to light");
  expect((await opacity()) === 0, "the flasher's lever is hidden too");
  await page.locator("header a.site-logo").hover();
  await page.waitForTimeout(600);
  expect((await opacity()) > 0.95, "and appears when the pointer is on the logo");
  await page.getByRole("switch", { name: "Dark mode" }).click();
  await page.waitForTimeout(700);
  const fdark = (await flasherBg()).match(/\d+/g).map(Number);
  expect((await attr()) === "dark" && fdark[0] < 12 && fdark[1] < 16 && fdark[2] < 32, `clicking it makes the flasher very dark (${fdark.join(",")})`);
  await page.mouse.move(700, 500);
  await page.waitForTimeout(1500);
  expect((await opacity()) === 0, "and the lever fades away when the pointer leaves");
  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  expect((await attr()) === "dark", "the main site is dark too (one choice for both)");
  await page.goto(`${base}/flash-wizard/flash.html`, { waitUntil: "domcontentloaded" });
  expect((await attr()) === "dark", "and so is the flashing page");
  await page.evaluate(() => localStorage.setItem("iotwx_theme", "light"));

  expect(errors.length === 0, `no page errors (${errors.join(" | ")})`);
} catch (e) {
  bad(`unexpected error: ${e instanceof Error ? e.stack : e}`);
} finally {
  await browser.close();
}
console.log(failed ? "\nSome checks FAILED" : "\nAll theme checks passed");
process.exit(failed ? 1 : 0);
