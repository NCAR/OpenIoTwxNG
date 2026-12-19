import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "../lib/hash.mjs";
import { readTar, tarMap, writeTar } from "../lib/tar.mjs";
import { bytesOf, floats, round4 } from "../runner/core.mjs";
import { bundleRef, loadBundle } from "../bundle/loader.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const STANDIN = resolve(HERE, "..", "bundle", "standin-persistence");
export const BRIDGE = resolve(HERE, "..", "bridge", "bridge.mjs");
export const RUNNER = resolve(HERE, "..", "runner", "credit-runner.mjs");

export const tmp = (name = "fed") => mkdtempSync(join(tmpdir(), `oiw-${name}-`));
export const cleanup = (...dirs) => dirs.forEach((d) => rmSync(d, { recursive: true, force: true }));

export function copyBundle(dir = tmp("bundle")) {
  cpSync(STANDIN, dir, { recursive: true });
  return dir;
}

export function makeUnit(over = {}) {
  const b = loadBundle(STANDIN);
  return {
    format: "openiotwx-credit-unit/1",
    job: "11111111-1111-1111-1111-111111111111",
    unit: "oiw_111111111111_001",
    initTime: "2026-12-18T00:00:00.000Z",
    leadHours: 48,
    region: { west: -106, south: 38, east: -102, north: 41 },
    members: [1, 2],
    bundle: bundleRef(b),
    ...over,
  };
}

/** Make a result that is internally consistent (hashes and stats match) but whose t2m numbers are shifted by `delta`. */
export function forge({ tarPath, summaryPath }, delta, outDir) {
  const files = tarMap(readTar(readFileSync(tarPath)));
  const summary = JSON.parse(readFileSync(summaryPath, "utf8"));
  const entries = [];
  for (const [name, data] of files) {
    if (/\/t2m\.f32$/.test(name)) {
      const f = floats(data).map((x) => Math.fround(x + delta));
      const buf = bytesOf(f);
      summary.files[name] = sha256(buf);
      entries.push({ name, data: buf });
    } else entries.push({ name, data });
  }
  let lo = Infinity, hi = -Infinity, sum = 0, count = 0;
  for (const { name, data } of entries) {
    if (!/\/t2m\.f32$/.test(name)) continue;
    for (const x of floats(data)) {
      if (x < lo) lo = x;
      if (x > hi) hi = x;
      sum += x;
      count += 1;
    }
  }
  summary.stats.t2m = { min: round4(lo), max: round4(hi), mean: round4(sum / count) };
  const out = { tarPath: join(outDir, "forecast.tar"), summaryPath: join(outDir, "summary.json") };
  writeFileSync(out.tarPath, writeTar(entries));
  writeFileSync(out.summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  return out;
}
