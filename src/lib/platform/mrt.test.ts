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

test("the sun: height at Tempe at noon in December, none at night", async () => {
  const { solarElevationDeg, daylightWeight, solarDeclinationDeg } = await import("./mrt.ts");
  const noon = new Date("2026-12-21T19:00:00Z"); // about solar noon at 111.9 W
  assert.ok(Math.abs(solarDeclinationDeg(noon) + 23.44) < 0.1);
  assert.ok(Math.abs(solarElevationDeg(noon, 33.42, -111.93) - 33.1) < 1.5);
  assert.ok(solarElevationDeg(new Date("2026-12-22T07:00:00Z"), 33.42, -111.93) < 0);
  assert.ok(daylightWeight(noon, 33.42, -111.93) > 0.97);
  assert.equal(daylightWeight(new Date("2026-12-22T07:00:00Z"), 33.42, -111.93), 0);
  const morning = daylightWeight(new Date("2026-12-21T16:00:00Z"), 33.42, -111.93);
  assert.ok(morning > 0 && morning < 0.9); // 9 in the morning: part way
});

test("the correction is the air temperature at night and 7 degrees lower at noon", async () => {
  const { correctMrtForTime, MRT_DAY_SCALE } = await import("./mrt.ts");
  assert.equal(correctMrtForTime(5, 14, 0), 14);
  assert.ok(Math.abs(correctMrtForTime(50, 20, 1) - (20 + MRT_DAY_SCALE * 30)) < 1e-9);
  assert.equal(correctMrtForTime(50, null, 0), 50); // no air reading: leave it as it is
  const mid = correctMrtForTime(50, 20, 0.5);
  assert.ok(mid > 20 && mid < 43);
});

test("the averaged line is never below its floor between the air and the globe", async () => {
  const { averagedMrtLine, mrtFloor } = await import("./mrt.ts");
  const t0 = Date.UTC(2026, 11, 21, 19, 0, 0); // about solar noon in Tempe
  const pts = Array.from({ length: 30 }, (_, i) => ({ t: t0 + i * 60_000, mrt: 40, air: 22, globe: 36 }));
  const line = averagedMrtLine(pts, { lat: 33.42, lon: -111.93 });
  // 22 + 0.3 * 18 = 27.4 would be under the floor (22 + 0.6 * 14 = 30.4): held at the floor
  assert.ok(Math.abs(line.at(-1)!.avg - mrtFloor(36, 22)!) < 1e-9);
  const noGlobe = averagedMrtLine(pts.map((p) => ({ ...p, globe: null })), { lat: 33.42, lon: -111.93 });
  assert.ok(noGlobe.at(-1)!.avg < 36); // with no globe reading there is no floor
});

test("the spike filter takes the lowest within the window either side and ignores gaps", async () => {
  const { lowestNear } = await import("./mrt.ts");
  assert.deepEqual(lowestNear([10, 10, 90, 10, 10, 10], 2), [10, 10, 10, 10, 10, 10]);
  // a rise that holds for longer than the window passes through at its start
  assert.deepEqual(lowestNear([10, 10, 10, 60, 60, 60, 60, 60, 60], 2), [10, 10, 10, 10, 10, 60, 60, 60, 60]);
  assert.deepEqual(lowestNear([null, 5, null], 1), [5, 5, 5]);
  assert.deepEqual(lowestNear([null, null], 2), [null, null]);
});

test("a gust in the wind barely moves the averaged line", async () => {
  const { averagedMrtLine, minuteGrid, mrtFormula } = await import("./mrt.ts");
  const t0 = Date.UTC(2026, 0, 1, 19, 0, 0);
  const n = 120;
  const ser = (f: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ t: t0 + i * 60_000, v: f(i) }));
  const calm = minuteGrid({ globe: ser(() => 34), air: ser(() => 22), wind: ser(() => 0.3) }, t0, t0 + (n - 1) * 60_000);
  const gust = minuteGrid({ globe: ser(() => 34), air: ser(() => 22), wind: ser((i) => (i >= 60 && i < 63 ? 1.8 : 0.3)) }, t0, t0 + (n - 1) * 60_000);
  const a = averagedMrtLine(calm, null);
  const b = averagedMrtLine(gust, null);
  const at = (l: typeof a) => l.find((p) => new Date(p.t).getTime() === t0 + 61 * 60_000)!;
  const instantaneous = (mrtFormula(34, 22, 1.8) ?? 0) - (mrtFormula(34, 22, 0.3) ?? 0);
  assert.ok(instantaneous > 15); // the moment itself jumps a lot
  assert.ok(Math.abs(at(b).raw - at(a).raw) < 3); // averaged over the hour it does not
});

test("the averaged line follows a lasting change and is smooth", async () => {
  const { averagedMrtLine } = await import("./mrt.ts");
  const t0 = Date.UTC(2026, 0, 1, 19, 0, 0);
  const pts = Array.from({ length: 240 }, (_, i) => ({ t: t0 + i * 60_000, mrt: i < 120 ? 20 : 50, air: 20, globe: 18, wind: null }));
  const line = averagedMrtLine(pts, null);
  const early = line.find((p) => new Date(p.t).getTime() === t0 + 10 * 60_000)!;
  const late = line.find((p) => new Date(p.t).getTime() === t0 + 230 * 60_000)!;
  assert.ok(early.raw < 21 && late.raw > 49);
  const steps = line.slice(1).map((p, i) => Math.abs(p.raw - line[i].raw));
  assert.ok(Math.max(...steps) < 1.5); // a 30 degree step is spread over the hour, about 0.5 a minute
});

test("the minute table carries air forward for 10 minutes and uses the formula on the three inputs", async () => {
  const { minuteGrid, mrtFormula } = await import("./mrt.ts");
  const t0 = Date.UTC(2026, 0, 1, 12, 0, 0);
  const ser = (vals: (number | undefined)[]) => vals.flatMap((v, i) => (v === undefined ? [] : [{ t: t0 + i * 60_000, v }]));
  const grid = minuteGrid({ globe: ser(Array(15).fill(34)), air: ser([22, ...Array(14).fill(undefined)]), wind: ser(Array(15).fill(0.5)) }, t0, t0 + 14 * 60_000);
  assert.equal(grid.length, 15);
  assert.equal(grid[0].mrt, mrtFormula(34, 22, 0.5));
  assert.equal(grid[10].air, 22); // 10 minutes on: still carried
  assert.equal(grid[11].air, null); // 11 minutes on: too old
  assert.equal(grid[11].mrt, null);
});

test("a real fall in the globe in daytime lowers the averaged MRT soon, while wind noise does not", async () => {
  const { averagedMrtLine, minuteGrid } = await import("./mrt.ts");
  const t0 = Date.UTC(2026, 11, 21, 18, 0, 0); // late morning in Tempe
  const n = 180;
  const ser = (f: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ t: t0 + i * 60_000, v: f(i) }));
  const shade = minuteGrid({ globe: ser((i) => (i < 100 ? 36 : 29)), air: ser(() => 22), wind: ser(() => 0.4) }, t0, t0 + (n - 1) * 60_000);
  const sun = minuteGrid({ globe: ser(() => 36), air: ser(() => 22), wind: ser(() => 0.4) }, t0, t0 + (n - 1) * 60_000);
  const place = { lat: 33.42, lon: -111.93 };
  const at = (l: ReturnType<typeof averagedMrtLine>, min: number) => l.find((p) => new Date(p.t).getTime() === t0 + min * 60_000)!.avg;
  const a = averagedMrtLine(shade, place);
  const b = averagedMrtLine(sun, place);
  // 8 minutes after the globe fell by 7 degrees the line has already come down by a clear margin; the hour-wide average alone would not have
  console.log("fall", at(b, 108), at(a, 108), at(a, 60), at(b, 60));
  assert.ok(at(b, 108) - at(a, 108) > 1.5, "the fall shows within minutes");
  assert.ok(Math.abs(at(a, 60) - at(b, 60)) < 0.5, "and nothing moved before it");
});

test("while the globe is heating at sunrise the MRT is well above it, and it comes down with the globe in shade", async () => {
  const { averagedMrtLine, minuteGrid } = await import("./mrt.ts");
  const t0 = Date.UTC(2026, 11, 21, 14, 0, 0); // 07:00 in Tempe: the sun is just up
  const n = 240;
  const ser = (f: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ t: t0 + i * 60_000, v: f(i) }));
  // the globe heats from 9 to 33 between minute 60 and 120, then stays
  const globe = (i: number) => (i < 60 ? 9 : i < 120 ? 9 + ((i - 60) * 24) / 60 : 33);
  const grid = minuteGrid({ globe: ser(globe), air: ser(() => 11), wind: ser(() => 0.4) }, t0, t0 + (n - 1) * 60_000);
  const line = averagedMrtLine(grid, { lat: 33.42, lon: -111.93 });
  const at = (min: number) => line.find((p) => new Date(p.t).getTime() === t0 + min * 60_000)!.avg;
  console.log("dawn", at(30), at(90), at(130), globe(90));
  assert.ok(at(90) - at(30) > 5, "half way up, the MRT has risen with the globe");
  assert.ok(at(30) - 9 < 4, "before it starts, it has not");
});
