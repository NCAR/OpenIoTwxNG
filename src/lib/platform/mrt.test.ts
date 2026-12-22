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
