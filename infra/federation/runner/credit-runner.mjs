/**
 * Runs ONE work unit: one initial time x a few ensemble members, for one tile (a box with a small margin). Inference only.
 *
 *   node runner/credit-runner.mjs --unit unit.json --bundle ./bundle --out . --work ./work --progress fraction_done.txt
 *
 * Steps: check the bundle against its hashes -> check it is the bundle the unit asks for -> known-answer ("canary") test ->
 * run each member step by step, saving a checkpoint after EVERY step (so a killed or rebooted machine carries on where it stopped
 * and gives byte-identical results) -> write forecast.tar and summary.json.
 *
 * Exit codes: 0 done | 1 failed | 2 bad work unit | 3 canary differs (this machine must not be trusted) | 4 bundle damaged,
 * missing or the wrong one | 5 region outside the model's area.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeTar } from "../lib/tar.mjs";
import { sha256, stableStringify } from "../lib/hash.mjs";
import { readJson, remove, writeAtomic, writeJson } from "../lib/fsx.mjs";
import { BundleError, checkBundleRef, importModel, loadBundle } from "../bundle/loader.mjs";
import { RegionError, buildGrid, bytesOf, canaryHash, floats, round4, snapshot } from "./core.mjs";

export const EXIT = { OK: 0, FAILED: 1, BAD_UNIT: 2, CANARY: 3, BUNDLE: 4, REGION: 5 };

export class RunnerError extends Error {
  constructor(exit, message) {
    super(message);
    this.exit = exit;
  }
}

const HEX64 = /^[0-9a-f]{64}$/;

export function checkUnit(u) {
  const bad = (why) => {
    throw new RunnerError(EXIT.BAD_UNIT, `Work unit: ${why}`);
  };
  if (!u || typeof u !== "object" || u.format !== "openiotwx-credit-unit/1") bad("unknown format");
  if (typeof u.job !== "string" || !/^[0-9a-f-]{36}$/.test(u.job)) bad("job must be a job id");
  if (typeof u.unit !== "string" || !/^[A-Za-z0-9_.-]{1,60}$/.test(u.unit)) bad("unit needs a plain name");
  if (!Number.isFinite(Date.parse(u.initTime))) bad("initTime is not a time");
  if (!Number.isInteger(u.leadHours) || u.leadHours < 6 || u.leadHours > 384) bad("leadHours must be a whole number from 6 to 384");
  const r = u.region ?? {};
  if (![r.west, r.south, r.east, r.north].every(Number.isFinite) || !(r.west < r.east) || !(r.south < r.north)) bad("region is not a box");
  if (!Array.isArray(u.members) || !u.members.length || u.members.length > 50 || !u.members.every((m) => Number.isInteger(m) && m >= 1 && m <= 50) || new Set(u.members).size !== u.members.length) bad("members must be 1 to 50 different whole numbers from 1 to 50");
  const b = u.bundle ?? {};
  if (typeof b.id !== "string" || typeof b.version !== "string" || !HEX64.test(b.weightsSha256 ?? "")) bad("bundle needs id, version and weightsSha256");
  return u;
}

const pad = (n) => String(n).padStart(2, "0");
const b64 = (buf) => Buffer.from(buf).toString("base64");
const f64Bytes = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

async function saveState(model, state) {
  if (typeof model.saveState === "function") return { custom: b64(await model.saveState(state)) };
  const out = {};
  for (const [k, v] of Object.entries(state)) out[k] = b64(f64Bytes(v));
  return out;
}
async function loadState(model, saved) {
  if (typeof model.loadState === "function") return await model.loadState(Buffer.from(saved.custom, "base64"));
  const out = {};
  for (const [k, v] of Object.entries(saved)) {
    const buf = Buffer.from(v, "base64");
    out[k] = new Float64Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  }
  return out;
}

/**
 * Run a work unit. Returns { summary, forecastPath, summaryPath }.
 * options: { unit (object), bundleDir, workDir, outDir, progressFile?, onStep?(info) }
 */
export async function runUnit({ unit, bundleDir, workDir, outDir, progressFile, onStep }) {
  checkUnit(unit);
  let bundle;
  try {
    bundle = loadBundle(bundleDir);
    checkBundleRef(bundle, unit.bundle);
  } catch (e) {
    if (e instanceof BundleError) throw new RunnerError(EXIT.BUNDLE, e.message);
    throw e;
  }
  const manifest = bundle.manifest;
  if (unit.leadHours % manifest.stepHours !== 0) throw new RunnerError(EXIT.BAD_UNIT, `Work unit: leadHours must be a multiple of the model's ${manifest.stepHours}-hour step`);
  const steps = unit.leadHours / manifest.stepHours;
  let grid;
  try {
    grid = buildGrid(manifest, unit.region);
  } catch (e) {
    if (e instanceof RegionError) throw new RunnerError(EXIT.REGION, e.message);
    throw e;
  }
  const model = await importModel(bundle);

  // The known-answer test first: a machine that gets it wrong is not trusted with a real unit.
  const expected = manifest.canary.sha256;
  const got = await canaryHash(model, manifest);
  mkdirSync(workDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  const canary = { ok: got === expected, expected, got };
  writeJson(join(workDir, "canary.json"), canary);
  if (!canary.ok) throw new RunnerError(EXIT.CANARY, `Canary failed: expected ${expected.slice(0, 12)}…, got ${got.slice(0, 12)}…. Not running the unit.`);

  const members = [...unit.members].sort((a, b) => a - b);
  const unitSha = sha256(stableStringify({ unit, ref: unit.bundle }));
  const ckptPath = join(workDir, "ckpt.json");
  let ckpt = readJson(ckptPath, null);
  if (!ckpt || ckpt.unitSha !== unitSha) {
    remove(join(workDir, "members"));
    ckpt = { format: "openiotwx-credit-ckpt/1", unitSha, done: [], current: null };
    writeJson(ckptPath, ckpt);
  }
  const killAfter = Number(process.env.CREDIT_RUNNER_KILL_AFTER) || 0; // test hook: really kill this process after N saved steps
  let saves = 0;
  const total = members.length * steps;
  const progress = (doneSteps) => {
    if (progressFile) writeAtomic(progressFile, `${(doneSteps / total).toFixed(3)}\n`);
  };

  for (const member of members) {
    if (ckpt.done.includes(member)) continue;
    let state, k = 0;
    const chunks = Object.fromEntries(manifest.variables.map((v) => [v, []]));
    if (ckpt.current?.member === member) {
      state = await loadState(model, ckpt.current.state);
      k = ckpt.current.steps;
      for (const v of manifest.variables) {
        const all = floats(Buffer.from(ckpt.current.fields[v], "base64"));
        for (let s = 0; s < k; s += 1) chunks[v].push(all.subarray(s * grid.n, (s + 1) * grid.n));
      }
    } else {
      state = await model.init({ grid, initTime: unit.initTime, member });
    }
    for (let s = k + 1; s <= steps; s += 1) {
      state = await model.step({ state, grid, initTime: unit.initTime, member, leadStep: s });
      const snap = snapshot(state, manifest.variables, grid.n);
      for (const v of manifest.variables) chunks[v].push(snap[v]);
      const fields = {};
      for (const v of manifest.variables) fields[v] = b64(Buffer.concat(chunks[v].map(bytesOf)));
      ckpt = { ...ckpt, current: { member, steps: s, state: await saveState(model, state), fields } };
      writeJson(ckptPath, ckpt);
      progress(ckpt.done.length * steps + s);
      onStep?.({ member, step: s, steps });
      saves += 1;
      if (killAfter && saves >= killAfter) process.kill(process.pid, "SIGKILL");
    }
    for (const v of manifest.variables) writeAtomic(join(workDir, "members", `m${pad(member)}`, `${v}.f32`), Buffer.concat(chunks[v].map(bytesOf)));
    ckpt = { ...ckpt, done: [...ckpt.done, member], current: null };
    writeJson(ckptPath, ckpt);
  }

  // Put the result together from the finished member files.
  const files = {};
  const entries = [];
  const meta = {
    format: "openiotwx-credit-tile/1",
    job: unit.job,
    unit: unit.unit,
    bundle: { id: manifest.id, version: manifest.version },
    initTime: new Date(unit.initTime).toISOString(),
    stepHours: manifest.stepHours,
    steps,
    leadHours: unit.leadHours,
    variables: manifest.variables,
    members,
    grid: { west: grid.west, south: grid.south, resolutionDeg: grid.resolutionDeg, i0: grid.i0, j0: grid.j0, nx: grid.nx, ny: grid.ny },
  };
  entries.push({ name: "meta.json", data: `${JSON.stringify(meta, null, 2)}\n` });
  const stats = Object.fromEntries(manifest.variables.map((v) => [v, { min: Infinity, max: -Infinity, sum: 0, count: 0 }]));
  for (const member of members) {
    for (const v of manifest.variables) {
      const name = `m${pad(member)}/${v}.f32`;
      const data = readFileSync(join(workDir, "members", `m${pad(member)}`, `${v}.f32`));
      entries.push({ name, data });
      files[name] = sha256(data);
      const f = floats(data);
      const st = stats[v];
      for (let i = 0; i < f.length; i += 1) {
        const x = f[i];
        if (x < st.min) st.min = x;
        if (x > st.max) st.max = x;
        st.sum += x;
      }
      st.count += f.length;
    }
  }
  const outStats = {};
  for (const [v, st] of Object.entries(stats)) {
    const min = round4(st.min), max = round4(st.max);
    outStats[v] = { min, max, mean: Math.min(max, Math.max(min, round4(st.sum / st.count))) };
  }
  const summary = {
    format: "openiotwx-credit-unit-summary/1",
    job: unit.job,
    unit: unit.unit,
    bundle: { id: manifest.id, version: manifest.version, standin: Boolean(manifest.standin) },
    members,
    leadHours: unit.leadHours,
    variables: manifest.variables,
    stats: outStats,
    files,
    canary,
  };
  const forecastPath = join(outDir, "forecast.tar");
  const summaryPath = join(outDir, "summary.json");
  writeAtomic(forecastPath, writeTar(entries));
  writeAtomic(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  remove(ckptPath);
  progress(total);
  return { summary, forecastPath, summaryPath };
}

function parseArgs(argv) {
  const o = { unit: "unit.json", bundle: "bundle", out: ".", work: "work", progress: "fraction_done.txt" };
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i]?.replace(/^--/, "");
    if (!(k in o) || argv[i + 1] === undefined) throw new RunnerError(EXIT.BAD_UNIT, `Unknown or incomplete option: ${argv[i]}`);
    o[k] = argv[i + 1];
  }
  return o;
}

async function main() {
  if (process.argv.includes("--help")) {
    console.log("OpenIoTwx forecast runner. Usage: credit-runner.mjs --unit unit.json --bundle DIR --out DIR --work DIR --progress FILE\nExit codes: 0 done, 1 failed, 2 bad work unit, 3 canary differs, 4 bundle damaged or wrong, 5 region outside the model.");
    process.exit(EXIT.OK);
  }
  try {
    const a = parseArgs(process.argv.slice(2));
    if (!existsSync(a.unit)) throw new RunnerError(EXIT.BAD_UNIT, `Work unit file not found: ${a.unit}`);
    let unit;
    try {
      unit = JSON.parse(readFileSync(a.unit, "utf8"));
    } catch {
      throw new RunnerError(EXIT.BAD_UNIT, "Work unit file is not valid JSON");
    }
    await runUnit({ unit, bundleDir: resolve(a.bundle), workDir: resolve(a.work), outDir: resolve(a.out), progressFile: resolve(a.progress) });
    process.exit(EXIT.OK);
  } catch (e) {
    console.error(e instanceof RunnerError ? e.message : `Failed: ${e instanceof Error ? e.message : e}`);
    process.exit(e instanceof RunnerError ? e.exit : EXIT.FAILED);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
