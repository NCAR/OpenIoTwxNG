/**
 * Assimilator for BOINC's script_assimilator daemon, and the same code the single-machine pilot uses.
 *
 *   node server/assimilator.mjs <work unit name> <forecast.tar> <summary.json>     a validated result arrived
 *   node server/assimilator.mjs --failed <work unit name> <reason...>             BOINC gave up on this work unit
 *
 * It files each validated unit result under STATE_DIR/jobs/<job>/results/<unit>/. When the last unit of a job arrives it runs the
 * aggregator, publishes forecast.tar and summary.json to PUBLISH_DIR/<job>/, and records the outcome in
 * STATE_DIR/jobs/<job>/manifest.json, which the bridge watches:
 *   { status: "running" | "assembling" | "done" | "failed", done, total, error, resultFile, summaryFile, summary }
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readJson, writeJson } from "../lib/fsx.mjs";
import { paths } from "../lib/state.mjs";
import { aggregateJob } from "./aggregator.mjs";
import { validateResult } from "./validator.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withLock(dir, fn) {
  const lock = join(dir, ".lock");
  for (let i = 0; i < 300; i += 1) {
    try {
      mkdirSync(lock);
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (i === 299) throw new Error("another assimilator holds the job lock");
      await sleep(100);
    }
  }
  try {
    return await fn();
  } finally {
    rmdirSync(lock);
  }
}

function readManifest(p, jobId, total) {
  return readJson(p.manifest(jobId), { format: "openiotwx-credit-manifest/1", jobId, status: "running", done: 0, total, error: "", units: {} });
}

/** Record that BOINC gave up on a work unit: the whole job fails with the reason. */
export async function assimilateFailure(stateDir, unit, reason) {
  const p = paths(stateDir);
  const idx = readJson(p.unitIndex(unit), null);
  if (!idx) throw new Error(`Unknown work unit ${unit}`);
  mkdirSync(p.jobDir(idx.job), { recursive: true });
  return withLock(p.jobDir(idx.job), async () => {
    const jobDoc = readJson(p.jobFile(idx.job));
    const m = readManifest(p, idx.job, jobDoc.units.length);
    if (m.status === "done") return m;
    const next = { ...m, status: "failed", error: `Work unit ${unit} failed: ${String(reason).slice(0, 200)}` };
    writeJson(p.manifest(idx.job), next);
    return next;
  });
}

/** File a validated unit result; aggregate and publish when it was the last. Returns the manifest. */
export async function assimilate(stateDir, unit, { forecastPath, summaryPath }, { publishRoot = join(stateDir, "publish") } = {}) {
  const p = paths(stateDir);
  const idx = readJson(p.unitIndex(unit), null);
  if (!idx) throw new Error(`Unknown work unit ${unit}`);
  const check = validateResult({ tarPath: forecastPath, summaryPath });
  if (!check.ok) throw new Error(`Refusing result of ${unit}: ${check.reason}`);
  const jobId = idx.job;
  return withLock(p.jobDir(jobId), async () => {
    const jobDoc = readJson(p.jobFile(jobId));
    let m = readManifest(p, jobId, jobDoc.units.length);
    if (m.status === "done" || m.status === "failed") return m;
    const dir = p.resultDir(jobId, unit);
    mkdirSync(dir, { recursive: true });
    copyFileSync(forecastPath, join(dir, "forecast.tar"));
    copyFileSync(summaryPath, join(dir, "summary.json"));
    m = { ...m, units: { ...m.units, [unit]: "done" } };
    m.done = Object.keys(m.units).length;
    m.total = jobDoc.units.length;
    if (m.done < m.total) {
      writeJson(p.manifest(jobId), m);
      return m;
    }
    writeJson(p.manifest(jobId), { ...m, status: "assembling" });
    try {
      const results = readdirSync(join(p.jobDir(jobId), "results")).sort().map((u) => ({ tarPath: join(p.resultDir(jobId, u), "forecast.tar") }));
      const outDir = p.publishDir(publishRoot, jobId);
      const out = aggregateJob({ job: { ...jobDoc.job, region: jobDoc.job.region }, results, outDir, includeMembers: jobDoc.includeMembers, standin: jobDoc.standin });
      m = { ...m, status: "done", error: "", resultFile: out.forecastPath, summaryFile: out.summaryPath, summary: out.summary, finishedAt: new Date().toISOString() };
    } catch (e) {
      m = { ...m, status: "failed", error: `Could not combine the results: ${e.message}`.slice(0, 300) };
    }
    writeJson(p.manifest(jobId), m);
    return m;
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const stateDir = process.env.STATE_DIR ?? "state";
  const publishRoot = process.env.PUBLISH_DIR ?? join(stateDir, "publish");
  const args = process.argv.slice(2);
  try {
    if (args[0] === "--failed") {
      await assimilateFailure(stateDir, args[1], args.slice(2).join(" ") || "no reason given");
    } else {
      const [unit, a, b] = args;
      const tar = [a, b].find((x) => x?.endsWith(".tar"));
      const json = [a, b].find((x) => x?.endsWith(".json"));
      if (!unit || !tar || !json || !existsSync(tar) || !existsSync(json)) throw new Error("Usage: assimilator.mjs <unit> <forecast.tar> <summary.json> | --failed <unit> <reason>");
      await assimilate(stateDir, unit, { forecastPath: tar, summaryPath: json }, { publishRoot });
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
