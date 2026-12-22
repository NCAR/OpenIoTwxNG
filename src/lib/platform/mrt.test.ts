import assert from "node:assert/strict";
import { test } from "node:test";
import { calibrateMrt, findMrtKey, mrtAverage, MRT_MIN_READINGS } from "./mrt.ts";

test("the MRT variable is found under the names stations use", () => {
  assert.equal(findMrtKey(["temp_c", "gbt_ws_mrt", "rh"]), "gbt_ws_mrt");
  assert.equal(findMrtKey(["mrt", "gbt_ws_mrt"]), "mrt");
  assert.equal(findMrtKey(["gbt_ws_mrt", "mrt_c"]), "mrt_c");
  assert.equal(findMrtKey(["mrt_calculated_mrt"]), "mrt_calculated_mrt");
  assert.equal(findMrtKey(["temp_c", "smrt_x", "wind_ms"]), undefined);
});

test("the correction is factor times average plus offset", () => {
  assert.equal(calibrateMrt(40, { factor: 0.5, offset: 2 }), 22);
  assert.equal(calibrateMrt(10, { factor: 1, offset: 0 }), 10);
});

test("too few or missing readings give no average", () => {
  assert.equal(mrtAverage("mrt", 30, MRT_MIN_READINGS - 1), null);
  assert.equal(mrtAverage("mrt", null, 50), null);
  assert.equal(mrtAverage("mrt", Number.NaN, 50), null);
});

test("with no correction fitted the average is shown as it is", () => {
  assert.equal(calibrateMrt(40, null), null);
  const a = mrtAverage("mrt", 40, 50);
  assert.ok(a);
  assert.equal(a.key, "mrt");
  assert.equal(a.avg, 40);
  assert.equal(a.n, 50);
  assert.equal(a.calibrated, null);
});

test("the rolling average uses the points in the 15 minutes up to each one", async () => {
  const { rollingMrtAverage } = await import("./mrt.ts");
  const t0 = Date.UTC(2026, 0, 1, 12, 0, 0);
  const pts = [0, 5, 10, 15, 20].map((m, i) => ({ t: new Date(t0 + m * 60_000).toISOString(), avg: (i + 1) * 10, min: (i + 1) * 10 - 1, max: (i + 1) * 10 + 1 }));
  const r = rollingMrtAverage(pts, 15);
  assert.equal(r.length, 5);
  assert.equal(r[0].avg, 10); // only itself
  assert.equal(r[2].avg, 20); // 10, 20, 30
  assert.equal(r[3].avg, 30); // the 12:00 point is exactly 15 minutes back, so it has dropped out: 20, 30, 40
  assert.equal(r[4].avg, 40); // 30, 40, 50
  assert.equal(r[4].min, 29);
  assert.equal(r[4].max, 51);
});

test("the formula is the station's: a still, warm globe reads above the air, and wind pulls it back", async () => {
  const { mrtFormula } = await import("./mrt.ts");
  const calm = mrtFormula(34, 22, 0.2);
  const windy = mrtFormula(34, 22, 1.8);
  assert.ok(calm !== null && windy !== null);
  assert.ok(calm > 34 && windy > calm); // same globe reading, more wind: more radiation was needed to hold it there
  assert.equal(mrtFormula(Number.NaN, 22, 1), null);
  assert.equal(mrtFormula(30, 22, -1), null);
  // against the station's own stored value for the same inputs (17:55 on 21 December: Tg 34.9, Ta 22.0, wind 0.94 gave 73.6; the station used float maths)
  assert.ok(Math.abs((mrtFormula(34.9, 22.0, 0.94) ?? 0) - 72.9) < 0.5);
});

test("averaging the inputs first keeps a single gust from moving the MRT", async () => {
  const { mrtFromInputs, mrtFormula } = await import("./mrt.ts");
  const t0 = Date.UTC(2026, 0, 1, 12, 0, 0);
  const mk = (vals: number[]) => vals.map((v, i) => ({ t: new Date(t0 + i * 60_000).toISOString(), avg: v, min: v, max: v }));
  const globe = mk(Array(10).fill(34));
  const air = mk(Array(10).fill(22));
  const wind = mk([0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 1.8]); // one gust at the end
  const line = mrtFromInputs({ globe, air, wind }, 10);
  const spiky = mrtFormula(34, 22, 1.8) ?? 0;
  const calm = mrtFormula(34, 22, 0.3) ?? 0;
  assert.equal(line.length, 10);
  assert.ok(line[9].avg < spiky - 10); // the instantaneous formula jumps; the averaged one barely does
  assert.ok(line[9].avg - calm < 8);
});

test("the three inputs are found by the names the RP2040 station uses", async () => {
  const { findMrtInputs } = await import("./mrt.ts");
  assert.deepEqual(findMrtInputs(["bme680_temperature", "tmp117_temperature", "ws302_ws", "scd40_temperature"]), { globe: "tmp117_temperature", air: "bme680_temperature", wind: "ws302_ws" });
  assert.equal(findMrtInputs(["bme680_temperature", "ws302_ws"]), null);
});
