import assert from "node:assert/strict";
import { test } from "node:test";
import { calibrateMrt, mrtAverage, MRT_MIN_READINGS } from "./mrt.ts";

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
