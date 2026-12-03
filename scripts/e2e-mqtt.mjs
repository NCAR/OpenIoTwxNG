#!/usr/bin/env node
/**
 * End-to-end check of the MQTT door, with the REAL pieces: a Mosquitto broker in Docker running the exact settings file
 * of deploy/k8s/components/mqtt, logins made by scripts/mqtt-account.mjs, and the real scripts/mqtt-bridge.mjs. Stations
 * connect the way they do in production: MQTT over websockets on /mqtt (the cluster's ingress adds the HTTPS around it, so
 * encryption is not tested here). The app is replaced by a tiny stand-in that records what the bridge posts to it.
 *
 * Needs: Docker running.   Run:  node scripts/e2e-mqtt.mjs
 * It only touches ports 19001 and 11883 on this computer and removes everything it made.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import mqtt from "mqtt";
import { aclLines, hashPassword, newPassword } from "./mqtt-account.mjs";

const WS_PORT = 19001;
const PLAIN_PORT = 11883;
const APP_PORT = 18080;
const NAME = "iotwx-mqtt-e2e";
const root = resolve(import.meta.dirname, "..");
const work = mkdtempSync(join(tmpdir(), "iotwx-mqtt-"));
const fwd = (p) => p.replace(/\\/g, "/");
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...opts }).toString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) failures += 1;
};

// ── logins: one station, one other station, one Pi gateway, the bridge ─────────────────────────────────────────────
const accounts = { "atom-01": newPassword(), "atom-02": newPassword(), "pi-lab": newPassword(), bridge: newPassword() };
const passwd = Object.entries(accounts).map(([n, p]) => `${n}:${hashPassword(p)}`).join("\n") + "\n";
const acl = [aclLines("atom-01", "station"), aclLines("atom-02", "station"), aclLines("pi-lab", "gateway"), aclLines("bridge", "bridge")].map((l) => l.join("\n")).join("\n\n") + "\n";
writeFileSync(join(work, "passwd"), passwd);
writeFileSync(join(work, "acl"), acl);

// ── the stand-in for the app ───────────────────────────────────────────────────────────────────────────────────────
const posted = [];
const app = http.createServer((req, res) => {
  let data = "";
  req.on("data", (d) => (data += d));
  req.on("end", () => {
    if (req.headers["x-bridge-token"] !== "bridge-token-for-test") {
      res.writeHead(403).end();
      return;
    }
    const { items } = JSON.parse(data);
    posted.push(...items);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ results: items.map(() => 202) }));
  });
});
await new Promise((r) => app.listen(APP_PORT, "127.0.0.1", r));

let bridge;
const cleanup = () => {
  try { bridge?.kill(); } catch {}
  try { sh("docker", ["rm", "-f", NAME]); } catch {}
  app.close();
  rmSync(work, { recursive: true, force: true });
};

const connect = (user, pass, { path = "/mqtt" } = {}) =>
  new Promise((resolveP, rejectP) => {
    const cl = mqtt.connect(`ws://localhost:${WS_PORT}${path}`, { username: user, password: pass, clientId: `t-${Math.random().toString(16).slice(2)}`, reconnectPeriod: 0, connectTimeout: 4000 });
    const timer = setTimeout(() => { cl.end(true); rejectP(new Error("timeout")); }, 5000);
    cl.once("connect", () => { clearTimeout(timer); resolveP(cl); });
    cl.once("error", (e) => { clearTimeout(timer); cl.end(true); rejectP(e); });
  });
const refused = async (fn) => { try { (await fn()).end(true); return false; } catch { return true; } };
const publish = (cl, topic, payload) => new Promise((r) => cl.publish(topic, payload, { qos: 1 }, () => r()));
const text = (device, sensor, m) => `device: ${device}\nsensor: ${sensor}\nm: ${m}\nt: 1900000000\n`;

try {
  sh("docker", ["rm", "-f", NAME], { stdio: "ignore" }).toString();
} catch {}
try {
  sh("docker", [
    "run", "-d", "--name", NAME, "-p", `${WS_PORT}:9001`, "-p", `${PLAIN_PORT}:1883`,
    "-v", `${fwd(join(root, "deploy/k8s/components/mqtt/mosquitto.conf"))}:/mosquitto/config/mosquitto.conf:ro`,
    "-v", `${fwd(join(work, "passwd"))}:/mosquitto/config/passwd:ro`,
    "-v", `${fwd(join(work, "acl"))}:/mosquitto/config/acl:ro`,
    "eclipse-mosquitto:2",
  ]);
  let up = false;
  for (let i = 0; i < 30 && !up; i++) {
    await sleep(500);
    try { (await connect("bridge", accounts.bridge)).end(true); up = true; } catch {}
  }
  check(up, "the broker starts with the deployment's settings and a login works over websockets");
  if (!up) throw new Error("broker did not start:\n" + sh("docker", ["logs", NAME]));

  // ── who gets in ──
  check(await refused(() => connect(undefined, undefined)), "no login is refused");
  check(await refused(() => connect("atom-01", "wrong-password")), "a wrong password is refused");
  check(await refused(() => connect("nobody", accounts["atom-01"])), "an unknown account is refused");
  const good = await connect("atom-01", accounts["atom-01"]);
  check(true, "a station with the right password gets in over websockets");

  // ── the bridge, reading through the inside door ──
  bridge = spawn("node", ["scripts/mqtt-bridge.mjs"], {
    cwd: root,
    env: { ...process.env, MQTT_URL: `mqtt://localhost:${PLAIN_PORT}`, MQTT_USER: "bridge", MQTT_PASSWORD: accounts.bridge, APP_URL: `http://127.0.0.1:${APP_PORT}`, INGEST_BRIDGE_TOKEN: "bridge-token-for-test", BRIDGE_FLUSH_MS: "100" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let bridgeLog = "";
  bridge.stdout.on("data", (d) => (bridgeLog += d));
  bridge.stderr.on("data", (d) => (bridgeLog += d));
  for (let i = 0; i < 30 && !/listening on sensors/.test(bridgeLog); i++) await sleep(300);
  check(/listening on sensors/.test(bridgeLog), "the bridge logs in with its own account and listens");

  // ── what a station may do ──
  await publish(good, "sensors/atom-01", text("m5atom/esp32/aabbffee", "grove/i2c/bme680/temperature", "23.4"));
  await sleep(800);
  const mine = posted.find((p) => p.gateway === "m5atom/esp32/aabbffee");
  check(Boolean(mine) && mine.body.sensor === "bme680" && mine.body.measurement === "temperature" && mine.body.reading_value === 23.4,
    "a station's plain-text reading on its own topic reaches the app, as a gateway message with the device id");
  const before = posted.length;
  await publish(good, "sensors/atom-02", text("m5atom/esp32/other", "grove/i2c/bme680/temperature", "99"));
  await publish(good, "openiotwx/atom-01", JSON.stringify({ key: "iotwx_x", values: { t: 1 } }));
  await publish(good, "$SYS/broker/x", "x");
  await sleep(800);
  check(posted.length === before, "a station cannot publish to another station's topic, to the key topic, or to broker topics");
  const snoop = [];
  good.on("message", (t, m) => snoop.push(t));
  await new Promise((r) => good.subscribe(["sensors/#", "openiotwx/#", "#"], { qos: 1 }, () => r()));
  const other = await connect("pi-lab", accounts["pi-lab"]);
  await publish(other, "sensors/ZZZ-9", JSON.stringify({ station_id: "ZZZ-9", sensor: "bme680", measurement: "tmp", reading_value: "1" }));
  await sleep(800);
  check(snoop.length === 0, "a station that subscribes to everything still receives nothing (it cannot read other stations' readings)");
  good.end(true);
  other.end(true);

  // ── the other account types ──
  const pi = await connect("pi-lab", accounts["pi-lab"]);
  await publish(pi, "sensors/ABCD-1234", JSON.stringify({ station_id: "ABCD-1234", sensor: "bme680", measurement: "tmp", reading_value: "21.5", timestamp: 1900000000 }));
  await sleep(800);
  check(posted.some((p) => p.gateway === "ABCD-1234" && p.body.reading_value === "21.5"), "a Pi gateway may publish for its radio stations (any sensors/ topic)");
  const piHeard = [];
  pi.on("message", (t) => piHeard.push(t));
  await new Promise((r) => pi.subscribe(["sensors/#", "#"], { qos: 1 }, () => r()));
  const st = await connect("atom-02", accounts["atom-02"]);
  await publish(st, "sensors/atom-02", text("m5atom/esp32/z", "grove/i2c/bme680/temperature", "5"));
  await sleep(800);
  check(piHeard.length === 0, "a Pi gateway cannot read either");
  st.end(true);
  pi.end(true);

  const junk = await connect("atom-02", accounts["atom-02"]);
  const n = posted.length;
  await publish(junk, "sensors/atom-02", "this is not a reading");
  await sleep(600);
  check(posted.length === n, "a message that is neither JSON nor a reading is dropped by the bridge");
  junk.end(true);
} catch (e) {
  failures += 1;
  console.error("ERROR", e instanceof Error ? e.message : e);
} finally {
  cleanup();
}
console.log(failures ? `\n${failures} check(s) failed` : "\nAll MQTT checks passed");
process.exit(failures ? 1 : 0);
