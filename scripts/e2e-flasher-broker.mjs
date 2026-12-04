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
// Device ID, topic, destination and site address live under the form's "Advanced" section, which starts closed.
const openAdvanced = async () => {
  if (!(await page.locator("#espAdvSection").isVisible())) await page.locator("#espAdvToggle").click();
};
async function fill({ mode = "plain", port, user = "", pwd = "", path, wifi = "1", dest = "mqtt", key = "", upHost, upPath, topic = "sensors/atom-01", id = "m5atom/esp32/e2e" } = {}) {
  // The form refills itself from the previous run's saved settings; start from an empty session each time.
  await page.goto(form, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(form, { waitUntil: "domcontentloaded" });
  await openAdvanced();
  await page.locator("#esp_dest").selectOption(dest);
  if (id) await page.locator("#esp_id").fill(id);
  if (topic) await page.locator("#esp_topic").fill(topic);
  await page.locator("#esp_use_wifi").selectOption(wifi);
  if (wifi === "1") await page.locator("#esp_wifi_ssid").fill("Test Network");
  if (dest === "https") {
    if (key) await page.locator("#esp_up_key").fill(key);
    if (upHost !== undefined) await page.locator("#esp_up_host").fill(upHost);
    if (upPath !== undefined) await page.locator("#esp_up_path").fill(upPath);
    return;
  }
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
  await openAdvanced();
  await page.locator("#esp_dest").selectOption("mqtt");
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

  // ── HTTPS upload to this site: the default ──
  await page.goto(form, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(form, { waitUntil: "domcontentloaded" });
  expect((await page.locator("#esp_dest").inputValue()) === "https", "HTTPS upload to this site is the default");
  expect(await page.locator("#mqttSection").isHidden(), "and the broker settings are out of the way");
  expect(await page.locator("#esp_dest").isHidden() && await page.locator("#esp_id").isHidden() && await page.locator("#esp_up_host").isHidden() && await page.locator("#esp32Dropzone").isHidden(), "the destination, device id, site address and config.json drop area are all hidden under Advanced");
  expect(await page.locator("#esp_up_key").isHidden() && await page.locator("#esp_wifi_ssid").isVisible(), "only the Wi-Fi settings are on show: the station key is under Advanced too");
  const host = new URL(base).host;
  expect((await page.locator("#esp_up_host").inputValue()) === host, `the site address is the site the page is served from (${host})`);
  expect((await page.locator("#espUpWarn").evaluate((e) => getComputedStyle(e).display === "none")) === (host === "openiotwx.k8s.ucar.edu"), "the warning about another address shows only for another address");

  const KEY = "iotwx_" + "A".repeat(32);
  await fill({ dest: "https", key: KEY, topic: "", upHost: "openiotwx.k8s.ucar.edu" });
  await submit();
  await page.waitForURL((u) => u.pathname.endsWith("/flash.html"), { timeout: 15000 });
  const up = await savedConfig();
  expect(up.up_mode === "https" && up.up_host === "openiotwx.k8s.ucar.edu" && up.up_path === "/api/ingest" && up.up_key === KEY, "the HTTPS settings are saved");
  expect(!Object.keys(up).some((k) => k.startsWith("mq_") && !["mq_ip", "mq_port"].includes(k)), "no broker login or websocket settings are kept with it");
  expect(up.topic === "sensors/m5atom/esp32/e2e" && up.mq_port === "443", `the topic is made from the device id when left empty (${up.topic})`);
  const upSummary = (await page.locator(".config-email").first().innerText()).replace(/\s+/g, " ");
  expect(/HTTPS upload to openiotwx\.k8s\.ucar\.edu\/api\/ingest/.test(upSummary) && !upSummary.includes(KEY), `the summary names the destination and never shows the key (${upSummary})`);
  const um = build(up);
  const ud = um.document;
  expect(ud.iotwx_up === "https" && ud.iotwx_up_host === "openiotwx.k8s.ucar.edu" && ud.iotwx_up_path === "/api/ingest" && ud.iotwx_up_key === KEY, "the message sent to the board has the upload settings");
  const upExtra = Object.keys(ud).filter((k) => !OLD_KEYS.includes(k)).sort();
  expect(JSON.stringify(upExtra) === JSON.stringify(["iotwx_up", "iotwx_up_host", "iotwx_up_key", "iotwx_up_path"]), "and nothing else was added");
  expect(bytes(um.command) <= 2048 && ud.iotwx_up_key.length <= 63 && ud.iotwx_up_host.length <= 63, `it fits the board's limits (${bytes(um.command)} bytes)`);

  // No device id typed: the flasher makes a unique one for each board.
  const ids = new Set();
  for (let i = 0; i < 2; i++) {
    await fill({ dest: "https", key: KEY, topic: "", id: "", upHost: "openiotwx.k8s.ucar.edu" });
    await submit();
    await page.waitForURL((u) => u.pathname.endsWith("/flash.html"), { timeout: 15000 });
    ids.add((await savedConfig()).id);
  }
  expect([...ids].every((v) => /^atom-[0-9a-f]{8}$/.test(v)) && ids.size === 2, `an empty device id becomes a unique one each time (${[...ids].join(", ")})`);

  // Coming back to the form keeps the HTTPS choice.
  await page.goto(form, { waitUntil: "domcontentloaded" });
  expect((await page.locator("#esp_dest").inputValue()) === "https" && (await page.locator("#esp_up_key").inputValue()) === KEY, "returning to the form keeps the HTTPS choice and the key");

  await refused("HTTPS upload without a station key", { dest: "https" }, "Station key must be");
  await refused("HTTPS upload on Ethernet", { dest: "https", key: KEY, wifi: "0" }, "needs Wi-Fi");
  await refused("an upload path without a leading slash", { dest: "https", key: KEY, upPath: "ingest" }, 'must start with "/"');

  expect(errors.length === 0, `no page errors (${errors.join(" | ")})`);
} catch (e) {
  bad(`unexpected error: ${e instanceof Error ? e.stack : e}`);
} finally {
  await browser.close();
}
console.log(failed ? "\nSome checks FAILED" : "\nAll flasher broker checks passed");
process.exit(failed ? 1 : 0);
