import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { FILES, stale } from "./sync-pi-gateway.mjs";

test("the gateway files the site serves match firmware/pi-gateway (run scripts/sync-pi-gateway.mjs if not)", () => {
  assert.deepEqual(stale(), []);
});

test("the shell scripts the Pi downloads have Unix line endings", () => {
  for (const f of FILES.filter((x) => x.endsWith(".sh"))) {
    const s = fs.readFileSync(new URL(`../public/pi-gateway/${f}`, import.meta.url), "utf8");
    assert.ok(!s.includes("\r"), `${f} has a carriage return`);
    assert.ok(s.startsWith("#!/bin/bash"), `${f} starts with the interpreter line`);
  }
});

test("the installer sends readings over HTTPS with a station key kept out of the config", () => {
  const s = fs.readFileSync(new URL("../firmware/pi-gateway/install.sh", import.meta.url), "utf8");
  assert.match(s, /"url": "\$SITE\/api\/ingest\/gateway"/);
  assert.match(s, /IOTWX_API_KEY=/);
  assert.ok(!/"api_key"|"password"/.test(s), "no secret goes in pi_config.json");
  assert.ok(!/mqtt|broker/i.test(s.replace(/^#.*$/gm, "").replace("mqtt_setup.py", "")), "no broker login is asked for");
});
