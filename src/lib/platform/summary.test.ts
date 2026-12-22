import assert from "node:assert/strict";
import { test } from "node:test";
import { isStale, summarize } from "./summary.ts";

const NOW = Date.parse("2026-01-01T00:10:00Z");
const v = (n: number) => ({ v: n, t: "2026-01-01T00:00:00Z" }); // 10 minutes old at NOW: still current

test("summarizes platform metric names", () => {
  const s = summarize({ temp_c: v(22.4), humidity_pct: v(40), wind_ms: v(0.2), pm25_ugm3: v(4) }, NOW);
  assert.deepEqual(s, ["It is mild at 22.4 °C with 40% humidity.", "The air is calm.", "Air quality looks good (PM2.5 4.0 µg/m³)."]);
});

test("understands the legacy gateway names and the MRT the device sends", () => {
  const s = summarize({ bme680_temperature: v(30), gbt_bme680_globe_temperature: v(38), mrt_calculated_mrt: v(41) }, NOW);
  assert.match(s[0], /warm at 30\.0/);
  assert.match(s[1], /Mean radiant temperature is 41\.0 °C, higher/);
});

test("uses the averaged MRT when the station has one", () => {
  const s = summarize({ bme680_temperature: v(9.2), gbt_ws_mrt: v(30) }, NOW, 5.9);
  assert.match(s[1], /Mean radiant temperature is 5\.9 °C, lower/);
});

test("says nothing when there is nothing to say", () => {
  assert.deepEqual(summarize({}, NOW), []);
});

test("leaves out readings older than 30 minutes", () => {
  const old = { v: 22.8, t: "2025-12-31T14:00:00Z" }; // 10 hours old
  const s = summarize({ bme680_temperature: v(5.7), gbt_ws_mrt: old, pmsa003i_pm25_standard: old }, NOW);
  assert.deepEqual(s, ["It is cold at 5.7 °C."]);
  assert.deepEqual(summarize({ bme680_temperature: old }, NOW), []);
});

test("isStale: 30 minutes is the line, an unreadable time counts as old", () => {
  assert.equal(isStale("2026-01-01T00:00:00Z", Date.parse("2026-01-01T00:29:00Z")), false);
  assert.equal(isStale("2026-01-01T00:00:00Z", Date.parse("2026-01-01T00:31:00Z")), true);
  assert.equal(isStale("garbage", NOW), true);
  assert.equal(isStale(null, NOW), true);
});
