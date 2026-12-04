#!/usr/bin/env node
/**
 * The flasher's broker settings (secure websocket + login), in a real browser. Checks that:
 *   - a plain broker still produces exactly the message it always did (no new keys),
 *   - the secure option switches the port to 443, is saved, shows in the summary, and produces the new keys,
 *   - bad input is refused with a message (a password without a user name, a path without "/", a websocket on Ethernet),
 *   - the message stays inside the board's 2048-byte limit and the board's per-field limits.
 * The message itself is built by buildEsp32ProvisioningConfig in flash.html; its source is read from the served page and run
 * here, so it is the shipped code that is tested.
 *
 * The flasher is a static page, so any static server will do:
 *   (cd public && python -m http.server 8101)      node scripts/e2e-flasher-broker.mjs http://localhost:8101
 */
import { chromium } from "playwright";

const base = process.argv[2] ?? "http://localhost:8101";
let failed = false;
const ok = (m) => console.log("ok  ", m);
const bad = (m) => {
  failed = true;
  console.error("FAIL:", m);
};
const expect = (c, m) => (c ? ok(m) : bad(m));

// ── the shipped message builder, taken from flash.html ──────────────────────
const html = await (await fetch(`${base}/flash-wizard/flash.html`)).text();
const start = html.indexOf("function buildEsp32ProvisioningConfig(");
if (start < 0) throw new Error("buildEsp32ProvisioningConfig not found in flash.html");
let depth = 0;
let end = -1;
for (let i = html.indexOf("{", start); i < html.length; i++) {
  if (html[i] === "{") depth++;
  if (html[i] === "}" && --depth === 0) {
    end = i + 1;
    break;
  }
}
const build = new Function(`${html.slice(start, end)}; return buildEsp32ProvisioningConfig;`)();

const OLD_KEYS = [
  "iotwx_id", "iotwx_topic", "iotwx_wifi_ssid", "iotwx_wifi_pwd", "iotwx_mq_ip", "iotwx_mq_port", "iotwx_use_wifi",
  "iotwx_publish_interval", "iotwx_reset_interval", "iotwx_timezone", "iotwx_gpio_config", "iotwx_max_frequency",
  "iotwx_aspiration_spinup_time", "iotwx_sensor", "iotwx_local_config",
].sort();
const bytes = (s) => new TextEncoder().encode(s).byteLength;

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => !/ViewTransition|Transition was aborted/.test(e.message) && errors.push(e.message));

const form = `${base}/flash-wizard/index.html?device=esp32&link=wifi`;
async function fill({ mode = "plain", port, user = "", pwd = "", path, wifi = "1" } = {}) {
  // The form refills itself from the previous run's saved settings; start from an empty session each time.
  await page.goto(form, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(form, { waitUntil: "domcontentloaded" });
  await page.locator("#esp_id").fill("m5atom/esp32/e2e");
  await page.locator("#esp_topic").fill("sensors/atom-01");
  await page.locator("#esp_use_wifi").selectOption(wifi);
  if (wifi === "1") await page.locator("#esp_wifi_ssid").fill("Test Network");
  await page.locator("#esp_mq_ip").fill("openiotwx.k8s.ucar.edu");
  await page.locator("#esp_mq_mode").selectOption(mode);
  if (port) await page.locator("#esp_mq_port").fill(port);
  if (path !== undefined) await page.locator("#esp_mq_path").fill(path);
  if (user) await page.locator("#esp_mq_user").fill(user);
  if (pwd) await page.locator("#esp_mq_pwd").fill(pwd);
}
const submit = () => page.locator("#configForm button[type=submit]").first().click();
const savedConfig = async () => JSON.parse(await page.evaluate(() => sessionStorage.getItem("iotwx_setup"))).config;

try {
  // ── a plain broker: nothing changes ──
  await fill({ port: "1883" });
  await submit();
  await page.waitForURL((u) => u.pathname.endsWith("/flash.html"), { timeout: 15000 });
  const plain = await savedConfig();
  expect(!Object.keys(plain).some((k) => k.startsWith("mq_") && !["mq_ip", "mq_port"].includes(k)), "a plain broker saves no websocket or login settings");
  const plainMsg = build(plain);
  expect(JSON.stringify(Object.keys(plainMsg.document).sort()) === JSON.stringify(OLD_KEYS), "its message has exactly the keys it always had");
  expect(plainMsg.document.iotwx_mq_port === "1883", "port 1883");

  // ── the secure option ──
  await page.goto(form, { waitUntil: "domcontentloaded" });
  await page.locator("#esp_mq_mode").selectOption("wss");
  expect((await page.locator("#esp_mq_port").inputValue()) === "443", "choosing the secure websocket switches the port from 1883 to 443");
  await page.locator("#esp_mq_mode").selectOption("plain");
  expect((await page.locator("#esp_mq_port").inputValue()) === "1883", "and back to plain switches it back");
  await page.locator("#esp_mq_port").fill("8443");
  await page.locator("#esp_mq_mode").selectOption("wss");
  expect((await page.locator("#esp_mq_port").inputValue()) === "8443", "a port you typed yourself is left alone");

  await fill({ mode: "wss", user: "atom-01", pwd: "a-long-test-password-0123456789" });
  await submit();
  await page.waitForURL((u) => u.pathname.endsWith("/flash.html"), { timeout: 15000 });
  const secure = await savedConfig();
  expect(secure.mq_ws === "1" && secure.mq_tls === "1" && secure.mq_path === "/mqtt" && secure.mq_user === "atom-01", "the secure settings are saved");
  const summary = (await page.locator(".config-email").first().innerText()).replace(/\s+/g, " ");
  expect(/wss:\/\/openiotwx\.k8s\.ucar\.edu:443\/mqtt/.test(summary) && /login atom-01/.test(summary), `the summary shows the secure address and the login (${summary})`);
  expect(!summary.includes("a-long-test-password"), "the summary never shows the password");
  const msg = build(secure);
  const d = msg.document;
  expect(d.iotwx_mq_ws === "1" && d.iotwx_mq_tls === "1" && d.iotwx_mq_path === "/mqtt" && d.iotwx_mq_user === "atom-01" && d.iotwx_mq_pwd.startsWith("a-long-test"), "the message sent to the board has the new settings");
  const extra = Object.keys(d).filter((k) => !OLD_KEYS.includes(k)).sort();
  expect(JSON.stringify(extra) === JSON.stringify(["iotwx_mq_path", "iotwx_mq_pwd", "iotwx_mq_tls", "iotwx_mq_user", "iotwx_mq_ws"]), "and nothing else was added");
  expect(bytes(msg.command) <= 2048, `it fits the board's 2048-byte limit (${bytes(msg.command)} bytes)`);
  expect(d.iotwx_mq_user.length <= 31 && d.iotwx_mq_pwd.length <= 63 && d.iotwx_mq_path.length <= 63 && d.iotwx_mq_path.startsWith("/"), "and the board's per-field limits");

  // ── bad input is refused with a message, and the page stays put ──
  const refused = async (what, opts, text) => {
    await fill(opts);
    await submit();
    await page.getByText(text).first().waitFor({ timeout: 8000 }).then(
      () => ok(`${what}: refused with "${text}"`),
      () => bad(`${what}: expected the message "${text}"`),
    );
    expect(new URL(page.url()).pathname.endsWith("/index.html"), `${what}: the page stays on the form`);
  };
  await refused("a password without a user name", { mode: "wss", pwd: "secret-without-user" }, "needs a broker user name");
  await refused("a path without a leading slash", { mode: "wss", path: "mqtt", user: "atom-01" }, 'must start with "/"');
  await refused("a secure websocket on Ethernet", { mode: "wss", user: "atom-01", wifi: "0" }, "needs Wi-Fi");
  // The boxes stop typing at the board's limits, so an over-long value cannot get as far as a message.
  await fill({ mode: "wss", user: "u".repeat(40), pwd: "p".repeat(80), path: "/" + "x".repeat(80) });
  const lens = await page.evaluate(() => ["esp_mq_user", "esp_mq_pwd", "esp_mq_path"].map((id) => document.getElementById(id).value.length));
  expect(lens[0] === 31 && lens[1] === 63 && lens[2] === 63, `the boxes stop at 31, 63 and 63 characters (${lens.join(", ")})`);

  expect(errors.length === 0, `no page errors (${errors.join(" | ")})`);
} catch (e) {
  bad(`unexpected error: ${e instanceof Error ? e.stack : e}`);
} finally {
  await browser.close();
}
console.log(failed ? "\nSome checks FAILED" : "\nAll flasher broker checks passed");
process.exit(failed ? 1 : 0);
