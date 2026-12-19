/**
 * Validator for BOINC's script_validator daemon. Two jobs:
 *
 *   init     node server/validator.mjs init <forecast.tar> <summary.json>
 *            Is ONE result well formed and believable? (exit 0 = yes)
 *   compare  node server/validator.mjs compare <tarA> <summaryA> <tarB> <summaryB>
 *            Do two volunteers' copies of the same work unit agree? (exit 0 = yes)
 *
 * (The file order inside each pair does not matter: .tar and .json are told apart by name.)
 * A result is believable when: the archive is readable, every file's hash and size match the summary, the volunteer's known-answer
 * (canary) test passed and matches the bundle's, all numbers are finite and physically plausible, and the stats in the summary
 * are what the numbers really give. Two copies agree when their summaries describe the same work and their numbers match to
 * within a small tolerance (identical hashes are the usual case; a last-digit difference between machines is allowed).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "../lib/hash.mjs";
import { readTar, tarMap } from "../lib/tar.mjs";
import { floats } from "../runner/core.mjs";

/** How far two copies of a number may differ and still count as the same (units: K, m/s, m/s, Pa). */
export const TOLERANCE = { t2m: 0.05, u10: 0.05, v10: 0.05, msl: 5 };
const DEFAULT_TOL = 0.05;
const RANGE = { t2m: [150, 350], u10: [-150, 150], v10: [-150, 150], msl: [60000, 115000] };
const tolOf = (v) => TOLERANCE[v] ?? DEFAULT_TOL;

function load({ tarPath, summaryPath }) {
  let files, meta, summary;
  try {
    files = tarMap(readTar(readFileSync(tarPath)));
  } catch (e) {
    return { error: `the archive cannot be read (${e.message})` };
  }
  try {
    meta = JSON.parse(files.get("meta.json")?.toString("utf8") ?? "");
    summary = JSON.parse(readFileSync(summaryPath, "utf8"));
  } catch {
    return { error: "meta.json or summary.json is missing or not valid JSON" };
  }
  return { files, meta, summary, tarSha: sha256(readFileSync(tarPath)) };
}

/** Check one result. Returns { ok, reason } (reason is plain words). `expectedCanary` is the bundle's own known answer, if the server has it. */
export function validateResult(paths, { expectedCanary } = {}) {
  const r = load(paths);
  if (r.error) return { ok: false, reason: r.error };
  const { files, meta, summary } = r;
  if (meta.format !== "openiotwx-credit-tile/1" || summary.format !== "openiotwx-credit-unit-summary/1") return { ok: false, reason: "unknown file format" };
  if (meta.job !== summary.job || meta.unit !== summary.unit) return { ok: false, reason: "the archive and the summary are about different work" };
  if (!summary.canary?.ok || summary.canary.got !== summary.canary.expected) return { ok: false, reason: "the volunteer's known-answer test did not pass" };
  if (expectedCanary && summary.canary.expected !== expectedCanary) return { ok: false, reason: "the known-answer test was run against a different bundle than this project uses" };
  if (JSON.stringify(meta.members) !== JSON.stringify(summary.members)) return { ok: false, reason: "the member lists differ" };
  const cells = meta.grid.nx * meta.grid.ny;
  const want = new Set(["meta.json"]);
  for (const [name, sha] of Object.entries(summary.files ?? {})) {
    want.add(name);
    const data = files.get(name);
    if (!data) return { ok: false, reason: `${name} is missing from the archive` };
    if (sha256(data) !== sha) return { ok: false, reason: `${name} does not match the hash in the summary` };
    if (data.length !== meta.steps * cells * 4) return { ok: false, reason: `${name} has the wrong size` };
  }
  for (const name of files.keys()) if (!want.has(name)) return { ok: false, reason: `${name} is in the archive but not in the summary` };
  for (const m of meta.members) for (const v of meta.variables) if (!(`m${String(m).padStart(2, "0")}/${v}.f32` in summary.files)) return { ok: false, reason: `member ${m} ${v} is not listed` };
  // numbers: finite, plausible, and the summary's stats are really what they give
  for (const v of meta.variables) {
    let lo = Infinity, hi = -Infinity, sum = 0, count = 0;
    for (const m of meta.members) {
      const f = floats(files.get(`m${String(m).padStart(2, "0")}/${v}.f32`));
      for (let i = 0; i < f.length; i += 1) {
        const x = f[i];
        if (!Number.isFinite(x)) return { ok: false, reason: `${v} holds a number that is not finite` };
        if (x < lo) lo = x;
        if (x > hi) hi = x;
        sum += x;
      }
      count += f.length;
    }
    const range = RANGE[v];
    if (range && (lo < range[0] || hi > range[1])) return { ok: false, reason: `${v} has values outside what the air can do (${lo} to ${hi})` };
    const st = summary.stats?.[v];
    const t = tolOf(v);
    if (!st || Math.abs(st.min - lo) > t || Math.abs(st.max - hi) > t || Math.abs(st.mean - sum / count) > t) return { ok: false, reason: `the summary's numbers for ${v} are not what the data gives` };
  }
  return { ok: true, reason: "" };
}

/** Do two results of the same work unit agree? Both are checked with validateResult first. */
export function compareResults(a, b, opts) {
  for (const [label, p] of [["first", a], ["second", b]]) {
    const v = validateResult(p, opts);
    if (!v.ok) return { ok: false, reason: `the ${label} result is not valid: ${v.reason}` };
  }
  const A = load(a), B = load(b);
  const same = ["job", "unit", "leadHours"].every((k) => A.summary[k] === B.summary[k]) && JSON.stringify(A.summary.members) === JSON.stringify(B.summary.members) && JSON.stringify(A.summary.variables) === JSON.stringify(B.summary.variables) && A.summary.bundle.id === B.summary.bundle.id && A.summary.bundle.version === B.summary.bundle.version && JSON.stringify(A.meta.grid) === JSON.stringify(B.meta.grid) && A.meta.initTime === B.meta.initTime;
  if (!same) return { ok: false, reason: "the two results describe different work" };
  if (A.tarSha === B.tarSha) return { ok: true, reason: "identical" };
  let maxDiff = 0;
  for (const name of Object.keys(A.summary.files)) {
    const v = name.split("/")[1].replace(".f32", "");
    const fa = floats(A.files.get(name)), fb = floats(B.files.get(name));
    for (let i = 0; i < fa.length; i += 1) {
      const d = Math.abs(fa[i] - fb[i]);
      if (d > tolOf(v)) return { ok: false, reason: `${name} differs by ${d} (more than ${tolOf(v)}) at position ${i}` };
      if (d > maxDiff) maxDiff = d;
    }
  }
  for (const v of A.summary.variables) {
    const sa = A.summary.stats[v], sb = B.summary.stats[v];
    if (Math.abs(sa.mean - sb.mean) > tolOf(v) || Math.abs(sa.min - sb.min) > tolOf(v) || Math.abs(sa.max - sb.max) > tolOf(v)) return { ok: false, reason: `the summary stats for ${v} differ` };
  }
  return { ok: true, reason: `within tolerance (largest difference ${maxDiff})` };
}

function pair(args) {
  const tarPath = args.find((x) => x.endsWith(".tar"));
  const summaryPath = args.find((x) => x.endsWith(".json"));
  if (!tarPath || !summaryPath) throw new Error("need one .tar and one .json file per result");
  return { tarPath, summaryPath };
}

function expectedCanaryFromEnv() {
  const dir = process.env.VALIDATOR_BUNDLE_DIR;
  if (!dir) return undefined;
  const f = resolve(dir, "bundle.json");
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")).canary?.sha256 : undefined;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...args] = process.argv.slice(2);
  try {
    const opts = { expectedCanary: expectedCanaryFromEnv() };
    let out;
    if (cmd === "init" && args.length === 2) out = validateResult(pair(args), opts);
    else if (cmd === "compare" && args.length === 4) out = compareResults(pair(args.slice(0, 2)), pair(args.slice(2)), opts);
    else throw new Error("Usage: validator.mjs init <tar> <json> | compare <tarA> <jsonA> <tarB> <jsonB>");
    if (!out.ok) console.error(`INVALID: ${out.reason}`);
    process.exit(out.ok ? 0 : 1);
  } catch (e) {
    console.error(`INVALID: ${e.message}`);
    process.exit(2);
  }
}
