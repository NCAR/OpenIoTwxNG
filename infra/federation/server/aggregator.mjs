/**
 * Ensemble aggregation and regional crop. Takes the validated results of ALL work units of a job and makes the one forecast the hub
 * gets: per variable and lead step, the ensemble mean, spread, min and max over every member, cut to the job's own box, plus every
 * member's cropped fields. Also makes the summary the site checks (federation.ts checkSummary), with the sha256 of the tar.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkSummary } from "../lib/contract.mjs";
import { sha256 } from "../lib/hash.mjs";
import { writeAtomic } from "../lib/fsx.mjs";
import { readTar, tarMap, writeTar } from "../lib/tar.mjs";
import { bytesOf, floats, isoZ, round4 } from "../runner/core.mjs";

export class AggregateError extends Error {}

export const UNITS = { t2m: "K", u10: "m/s", v10: "m/s", msl: "Pa" };
const PRODUCTS = ["mean", "spread", "min", "max"];
const EPS = 1e-9;
const pad = (n) => String(n).padStart(2, "0");
const to3 = (x) => Math.fround(Math.round(x * 1000) / 1000);

export function readUnitResult({ tarPath }) {
  const files = tarMap(readTar(readFileSync(tarPath)));
  const metaRaw = files.get("meta.json");
  if (!metaRaw) throw new AggregateError(`${tarPath}: meta.json is missing`);
  return { meta: JSON.parse(metaRaw.toString("utf8")), files };
}

/**
 * job: { id, region:{west,south,east,north,name}, initTime, leadHours, members }
 * results: [{ tarPath }] (one per work unit)   outDir: where forecast.tar and summary.json are written
 */
export function aggregateJob({ job, results, outDir, includeMembers = true, standin = false }) {
  const units = results.map(readUnitResult).sort((a, b) => a.meta.unit.localeCompare(b.meta.unit));
  if (!units.length) throw new AggregateError("There are no work unit results to combine");
  const first = units[0].meta;
  const same = (m) => m.job === job.id && m.initTime === first.initTime && m.steps === first.steps && m.stepHours === first.stepHours && m.bundle.id === first.bundle.id && m.bundle.version === first.bundle.version && JSON.stringify(m.variables) === JSON.stringify(first.variables) && JSON.stringify(m.grid) === JSON.stringify(first.grid);
  for (const u of units) if (!same(u.meta)) throw new AggregateError(`Work unit ${u.meta.unit} does not belong with the others (different job, time, grid or bundle)`);
  if (first.leadHours !== job.leadHours || Date.parse(first.initTime) !== Date.parse(job.initTime)) throw new AggregateError("The results do not match the job's time or length");
  const memberIds = units.flatMap((u) => u.meta.members).sort((a, b) => a - b);
  const wanted = Array.from({ length: job.members }, (_, i) => i + 1);
  if (JSON.stringify(memberIds) !== JSON.stringify(wanted)) throw new AggregateError(`The results hold members ${memberIds.join(",")} but the job needs 1 to ${job.members}, each once`);

  // the cells inside the job's own box
  const g = first.grid;
  const res = g.resolutionDeg;
  const r = job.region;
  const ci0 = Math.ceil((r.west - g.west) / res - EPS), ci1 = Math.floor((r.east - g.west) / res + EPS);
  const cj0 = Math.ceil((r.south - g.south) / res - EPS), cj1 = Math.floor((r.north - g.south) / res + EPS);
  if (ci0 < 0 || cj0 < 0 || ci1 > g.nx - 1 || cj1 > g.ny - 1 || ci1 < ci0 || cj1 < cj0) throw new AggregateError("The work units do not cover the job's box");
  const nx = ci1 - ci0 + 1, ny = cj1 - cj0 + 1, n = nx * ny;
  const cropWest = Math.round((g.west + ci0 * res) * 1e6) / 1e6; // g.west is already this tile's own west edge
  const cropSouth = Math.round((g.south + cj0 * res) * 1e6) / 1e6;
  const steps = first.steps;
  const vars = first.variables;
  const cropped = new Map(); // member -> var -> Float32Array(steps * n)
  for (const u of units) {
    for (const m of u.meta.members) {
      const per = {};
      for (const v of vars) {
        const raw = u.files.get(`m${pad(m)}/${v}.f32`);
        if (!raw) throw new AggregateError(`Work unit ${u.meta.unit} is missing member ${m} ${v}`);
        const all = floats(raw);
        if (all.length !== steps * g.nx * g.ny) throw new AggregateError(`Member ${m} ${v} has the wrong size`);
        const out = new Float32Array(steps * n);
        for (let s = 0; s < steps; s += 1) for (let j = 0; j < ny; j += 1) for (let i = 0; i < nx; i += 1) out[s * n + j * nx + i] = all[s * g.nx * g.ny + (cj0 + j) * g.nx + (ci0 + i)];
        per[v] = out;
      }
      cropped.set(m, per);
    }
  }

  const order = [...cropped.keys()].sort((a, b) => a - b);
  const N = order.length;
  const total = steps * n;
  const entries = [];
  const stats = {};
  const times = Array.from({ length: steps }, (_, s) => isoZ(Date.parse(first.initTime) + (s + 1) * first.stepHours * 3_600_000));
  const meta = {
    format: "openiotwx-forecast/1",
    job: job.id,
    region: { name: job.region.name ?? "", west: r.west, south: r.south, east: r.east, north: r.north },
    model: { id: first.bundle.id, version: first.bundle.version, standin },
    initTime: first.initTime,
    stepHours: first.stepHours,
    steps,
    leadHours: job.leadHours,
    times,
    variables: vars,
    units: Object.fromEntries(vars.map((v) => [v, UNITS[v] ?? ""])),
    members: order,
    grid: { west: cropWest, south: cropSouth, resolutionDeg: res, nx, ny },
    layout: "float32 little-endian, [step][row from south to north][column from west to east]",
    products: PRODUCTS,
    ...(standin ? { notice: "Made with a stand-in test model. These numbers are not a real weather forecast." } : {}),
  };
  entries.push({ name: "meta.json", data: `${JSON.stringify(meta, null, 2)}\n` });
  for (const v of vars) {
    const mean = new Float32Array(total), spread = new Float32Array(total), min = new Float32Array(total), max = new Float32Array(total);
    let smin = Infinity, smax = -Infinity, ssum = 0;
    for (let k = 0; k < total; k += 1) {
      let sum = 0, lo = Infinity, hi = -Infinity;
      for (const m of order) {
        const x = cropped.get(m)[v][k];
        sum += x;
        if (x < lo) lo = x;
        if (x > hi) hi = x;
      }
      const mu = sum / N;
      let ss = 0;
      for (const m of order) ss += (cropped.get(m)[v][k] - mu) ** 2;
      mean[k] = to3(mu);
      spread[k] = to3(N > 1 ? Math.sqrt(ss / (N - 1)) : 0);
      min[k] = lo;
      max[k] = hi;
      if (lo < smin) smin = lo;
      if (hi > smax) smax = hi;
      ssum += sum;
    }
    const lo = round4(smin), hi = round4(smax);
    stats[v] = { min: lo, max: hi, mean: Math.min(hi, Math.max(lo, round4(ssum / (total * N)))) };
    for (const [name, arr] of [["mean", mean], ["spread", spread], ["min", min], ["max", max]]) entries.push({ name: `products/${v}/${name}.f32`, data: bytesOf(arr) });
  }
  if (includeMembers) for (const m of order) for (const v of vars) entries.push({ name: `members/m${pad(m)}/${v}.f32`, data: bytesOf(cropped.get(m)[v]) });

  const tar = writeTar(entries);
  const checked = checkSummary({
    members: N,
    leadHours: job.leadHours,
    variables: vars,
    stats,
    sha256: sha256(tar),
    notes: `Ensemble of ${N} members from ${first.bundle.id}@${first.bundle.version} for ${job.region.name || "the chosen box"}, cut to the box. Files: products/<variable>/{mean,spread,min,max}.f32${includeMembers ? " and members/" : ""}.${standin ? " STAND-IN TEST MODEL: not a real forecast." : ""}`,
  });
  if (!checked.ok) throw new AggregateError(`The summary would be refused by the site: ${checked.error}`);
  const forecastPath = join(outDir, "forecast.tar");
  const summaryPath = join(outDir, "summary.json");
  writeAtomic(forecastPath, tar);
  writeAtomic(summaryPath, `${JSON.stringify(checked.summary, null, 2)}\n`);
  return { forecastPath, summaryPath, summary: checked.summary, meta };
}
