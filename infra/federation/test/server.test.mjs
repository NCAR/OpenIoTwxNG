import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { checkSummary } from "../lib/contract.mjs";
import { sha256 } from "../lib/hash.mjs";
import { readTar, tarMap, writeTar } from "../lib/tar.mjs";
import { loadBundle } from "../bundle/loader.mjs";
import { RegionError, floats } from "../runner/core.mjs";
import { runUnit } from "../runner/credit-runner.mjs";
import { AggregateError, aggregateJob } from "../server/aggregator.mjs";
import { assimilate, assimilateFailure } from "../server/assimilator.mjs";
import { compareResults, validateResult } from "../server/validator.mjs";
import { createWork, splitJob, writeJobFiles } from "../server/workgen.mjs";
import { STANDIN, cleanup, forge, tmp } from "../testkit/fixtures.mjs";
import { readJson } from "../lib/fsx.mjs";
import { paths } from "../lib/state.mjs";

const bundle = loadBundle(STANDIN);
const JOB = { id: "22222222-2222-2222-2222-222222222222", hub: "https://hub.example.org", region: { name: "Colorado", west: -109, south: 37, east: -102, north: 41 }, initTime: "2026-12-18T00:00:00Z", leadHours: 48, members: 7 };

/** Run every unit of a job (one copy each) and return their result paths. */
async function runAll(stateDir, job = JOB, opts = {}) {
  const units = writeJobFiles(stateDir, job, bundle, opts);
  const out = [];
  for (const u of units) {
    const dir = join(stateDir, "run", u.name);
    const r = await runUnit({ unit: u.doc, bundleDir: STANDIN, workDir: join(dir, "w"), outDir: join(dir, "o") });
    out.push({ unit: u, tarPath: r.forecastPath, forecastPath: r.forecastPath, summaryPath: r.summaryPath });
  }
  return out;
}

describe("work generator", () => {
  it("splits a job into units of members, with a margin around the box, and refuses boxes outside the model", () => {
    const { tile, units } = splitJob(JOB, bundle, { membersPerUnit: 3, halo: 2 });
    assert.deepEqual(units.map((u) => u.doc.members), [[1, 2, 3], [4, 5, 6], [7]]);
    assert.deepEqual(units.map((u) => u.name), ["oiw_222222222222_001", "oiw_222222222222_002", "oiw_222222222222_003"]);
    assert.deepEqual(tile, { west: -111, south: 35, east: -100, north: 43 });
    assert.equal(units[0].doc.bundle.weightsSha256, bundle.manifest.weightsSha256);
    assert.throws(() => splitJob({ ...JOB, region: { ...JOB.region, west: 5, east: 9 } }, bundle), RegionError);
    assert.throws(() => splitJob({ ...JOB, leadHours: 7 }, bundle), /multiple/);
    // a box at the edge of the model's area keeps its tile inside the area
    const edge = splitJob({ ...JOB, region: { name: "x", west: -130, south: 20, east: -125, north: 24 } }, bundle).tile;
    assert.equal(edge.west, -130);
    assert.equal(edge.south, 20);
  });

  it("writes the input files, and the BOINC commands (dry run, never a shell)", () => {
    const dir = tmp("wg");
    try {
      const units = writeJobFiles(dir, JOB, bundle, { membersPerUnit: 4 });
      const p = paths(dir);
      assert.equal(readJson(join(p.inputDir(units[0].name), "unit.json")).members.length, 4);
      assert.equal(readJson(join(p.inputDir(units[0].name), "bundle-ref.json")).id, "standin-persistence");
      assert.deepEqual(readJson(p.jobFile(JOB.id)).units, units.map((u) => u.name));
      const cmds = createWork(dir, units, { mode: "dry-run", binDir: "/home/boincadm/project/bin" });
      const creates = cmds.filter(([c]) => c.endsWith("create_work"));
      assert.equal(creates.length, 2);
      const args = creates[0][1];
      assert.equal(args[args.indexOf("--min_quorum") + 1], "2");
      assert.equal(args[args.indexOf("--wu_name") + 1], units[0].name);
      assert.equal(cmds.filter(([c]) => c.endsWith("stage_file")).length, 4);
      const ran = [];
      createWork(dir, units, { run: (c, a) => ran.push([c, a]) });
      assert.equal(ran.length, cmds.length, "exec mode runs every command");
    } finally {
      cleanup(dir);
    }
  });
});

describe("aggregator", () => {
  it("combines all units: ensemble mean, spread, min, max, cut to the box, with a summary the site accepts", async () => {
    const dir = tmp("agg");
    try {
      const results = await runAll(dir);
      const out = aggregateJob({ job: JOB, results, outDir: join(dir, "pub"), standin: true });
      const check = checkSummary(out.summary);
      assert.equal(check.ok, true, check.error);
      assert.equal(out.summary.members, 7);
      assert.equal(out.summary.sha256, sha256(readFileSync(out.forecastPath)));
      const files = tarMap(readTar(readFileSync(out.forecastPath)));
      const meta = JSON.parse(files.get("meta.json"));
      assert.deepEqual(meta.grid, { west: -109, south: 37, resolutionDeg: 1, nx: 8, ny: 5 });
      assert.equal(meta.times.length, 8);
      assert.equal(meta.times[0], "2026-12-18T06:00:00.000Z");
      const n = 8 * 5;
      const mean = floats(files.get("products/t2m/mean.f32")), spread = floats(files.get("products/t2m/spread.f32")), lo = floats(files.get("products/t2m/min.f32")), hi = floats(files.get("products/t2m/max.f32"));
      assert.equal(mean.length, 8 * n);
      // check one point by hand from the member files
      const k = 3 * n + 2 * 8 + 5;
      const vals = [];
      for (let m = 1; m <= 7; m += 1) vals.push(floats(files.get(`members/m${String(m).padStart(2, "0")}/t2m.f32`))[k]);
      const mu = vals.reduce((a, b) => a + b, 0) / 7;
      assert.ok(Math.abs(mean[k] - mu) < 0.0006);
      assert.ok(Math.abs(spread[k] - Math.sqrt(vals.reduce((a, b) => a + (b - mu) ** 2, 0) / 6)) < 0.0006);
      assert.equal(lo[k], Math.min(...vals));
      assert.equal(hi[k], Math.max(...vals));
      for (let i = 0; i < mean.length; i += 1) assert.ok(lo[i] <= mean[i] + 1e-3 && mean[i] <= hi[i] + 1e-3 && spread[i] >= 0);
      // the same cell as in the unit tile (crop is exact): member 1's value at the box's south-west corner
      const unitFiles = tarMap(readTar(readFileSync(results[0].tarPath)));
      const ug = JSON.parse(unitFiles.get("meta.json")).grid;
      const cell0 = floats(unitFiles.get("m01/t2m.f32"))[(37 - ug.south) * ug.nx + (-109 - ug.west)];
      assert.equal(floats(files.get("members/m01/t2m.f32"))[0], cell0);
      assert.ok(out.summary.notes.includes("STAND-IN"));
    } finally {
      cleanup(dir);
    }
  });

  it("can leave the members out, and refuses a job whose results are incomplete or mixed up", async () => {
    const dir = tmp("agg2");
    try {
      const results = await runAll(dir);
      const slim = aggregateJob({ job: JOB, results, outDir: join(dir, "slim"), includeMembers: false });
      assert.ok(![...tarMap(readTar(readFileSync(slim.forecastPath))).keys()].some((k) => k.startsWith("members/")));
      assert.throws(() => aggregateJob({ job: JOB, results: results.slice(0, 1), outDir: join(dir, "x") }), AggregateError);
      assert.throws(() => aggregateJob({ job: { ...JOB, members: 8 }, results, outDir: join(dir, "x") }), /needs 1 to 8/);
      assert.throws(() => aggregateJob({ job: { ...JOB, leadHours: 24 }, results, outDir: join(dir, "x") }), /time or length/);
      assert.throws(() => aggregateJob({ job: { ...JOB, id: "33333333-3333-3333-3333-333333333333" }, results, outDir: join(dir, "x") }), /does not belong/);
      assert.throws(() => aggregateJob({ job: JOB, results: [results[0], results[0]], outDir: join(dir, "x") }), AggregateError);
      assert.throws(() => aggregateJob({ job: { ...JOB, region: { ...JOB.region, west: -121, east: -118 } }, results, outDir: join(dir, "x") }), /do not cover/);
    } finally {
      cleanup(dir);
    }
  });
});

describe("validator", () => {
  async function one(dir) {
    const unit = writeJobFiles(dir, JOB, bundle, { membersPerUnit: 7 })[0];
    const r = await runUnit({ unit: unit.doc, bundleDir: STANDIN, workDir: join(dir, "w"), outDir: join(dir, "o") });
    return { tarPath: r.forecastPath, summaryPath: r.summaryPath };
  }
  const rewrite = (res, edit) => {
    const files = tarMap(readTar(readFileSync(res.tarPath)));
    const summary = JSON.parse(readFileSync(res.summaryPath, "utf8"));
    edit(files, summary);
    writeFileSync(res.tarPath, writeTar([...files].map(([name, data]) => ({ name, data }))));
    writeFileSync(res.summaryPath, JSON.stringify(summary));
  };

  it("accepts a good result and refuses damaged, forged or untrustworthy ones", async () => {
    const dir = tmp("val");
    try {
      const good = await one(dir);
      assert.equal(validateResult(good, { expectedCanary: bundle.manifest.canary.sha256 }).ok, true);
      const mk = async (name, edit) => {
        const d = join(dir, name);
        const res = await one(d);
        rewrite(res, edit);
        return validateResult(res);
      };
      assert.match((await mk("a", (f) => f.set("m01/t2m.f32", Buffer.concat([f.get("m01/t2m.f32").subarray(4), Buffer.alloc(4)])))).reason, /does not match the hash/);
      assert.match((await mk("b", (f, s) => { s.canary.ok = false; })).reason, /known-answer test/);
      assert.match((await mk("c", (f, s) => { s.canary.got = "f".repeat(64); })).reason, /known-answer test/);
      assert.match((await mk("d", (f, s) => { s.stats.t2m.mean += 5; })).reason, /not what the data gives/);
      assert.match((await mk("e", (f) => f.set("extra.bin", Buffer.alloc(8)))).reason, /not in the summary/);
      assert.match((await mk("f", (f, s) => { delete s.files["m01/u10.f32"]; })).reason, /missing|not listed|not in the summary/);
      assert.match((await mk("g", (f, s) => { s.members = [9]; })).reason, /member lists differ/);
      const bad = await mk("h", (f, s) => {
        const a = floats(f.get("m02/msl.f32"));
        a[3] = 5e6;
        const buf = Buffer.from(a.buffer);
        f.set("m02/msl.f32", buf);
        s.files["m02/msl.f32"] = sha256(buf);
      });
      assert.match(bad.reason, /outside what the air can do/);
      const nan = await mk("i", (f, s) => {
        const a = floats(f.get("m03/v10.f32"));
        a[0] = NaN;
        const buf = Buffer.from(a.buffer);
        f.set("m03/v10.f32", buf);
        s.files["m03/v10.f32"] = sha256(buf);
      });
      assert.match(nan.reason, /not finite/);
      assert.equal(validateResult({ tarPath: join(dir, "nowhere.tar"), summaryPath: join(dir, "o", "summary.json") }).ok, false);
      assert.match(validateResult(good, { expectedCanary: "1".repeat(64) }).reason, /different bundle/);
    } finally {
      cleanup(dir);
    }
  });

  it("compares two copies: identical is fine, a tiny difference is within tolerance, a real difference is not", async () => {
    const dir = tmp("cmp");
    try {
      const a = await one(join(dir, "a"));
      const b = await one(join(dir, "b"));
      assert.deepEqual(compareResults(a, b), { ok: true, reason: "identical" });
      const nearDir = join(dir, "near");
      mkdirSync(nearDir, { recursive: true });
      const near = forge(a, 0.01, nearDir);
      const r = compareResults(a, near);
      assert.equal(r.ok, true, r.reason);
      assert.match(r.reason, /within tolerance/);
      const farDir = join(dir, "far");
      mkdirSync(farDir, { recursive: true });
      const far = forge(a, 1.5, farDir);
      const r2 = compareResults(a, far);
      assert.equal(r2.ok, false);
      assert.match(r2.reason, /differs by/);
      // two copies of different work do not agree
      const otherUnit = writeJobFiles(join(dir, "c"), { ...JOB, members: 3 }, bundle)[0];
      const c = await runUnit({ unit: otherUnit.doc, bundleDir: STANDIN, workDir: join(dir, "c", "w"), outDir: join(dir, "c", "o") });
      assert.match(compareResults(a, { tarPath: c.forecastPath, summaryPath: c.summaryPath }).reason, /different work/);
    } finally {
      cleanup(dir);
    }
  });

  it("works as BOINC's script validator: exit 0 for valid and agreeing, non-zero otherwise", async () => {
    const dir = tmp("cli");
    try {
      const a = await one(join(dir, "a"));
      const b = await one(join(dir, "b"));
      const run = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, "..", "server", "validator.mjs"), ...args], { encoding: "utf8" });
      assert.equal(run("init", a.tarPath, a.summaryPath).status, 0);
      assert.equal(run("init", a.summaryPath, a.tarPath).status, 0, "file order does not matter");
      assert.equal(run("compare", a.tarPath, a.summaryPath, b.tarPath, b.summaryPath).status, 0);
      writeFileSync(b.tarPath, "not a tar");
      assert.equal(run("compare", a.tarPath, a.summaryPath, b.tarPath, b.summaryPath).status, 1);
      assert.equal(run("nonsense").status, 2);
    } finally {
      cleanup(dir);
    }
  });
});

describe("assimilator", () => {
  it("files unit results, and when the last arrives, combines and publishes; the manifest tells the bridge", async () => {
    const dir = tmp("asm");
    try {
      const results = await runAll(dir);
      const p = paths(dir);
      const pub = join(dir, "pub");
      let m = await assimilate(dir, results[0].unit.name, results[0], { publishRoot: pub });
      assert.deepEqual([m.status, m.done, m.total], ["running", 1, 2]);
      m = await assimilate(dir, results[0].unit.name, results[0], { publishRoot: pub });
      assert.equal(m.done, 1, "filing the same unit twice changes nothing");
      m = await assimilate(dir, results[1].unit.name, results[1], { publishRoot: pub });
      assert.equal(m.status, "done");
      assert.ok(existsSync(join(pub, JOB.id, "forecast.tar")) && existsSync(join(pub, JOB.id, "summary.json")));
      assert.equal(checkSummary(readJson(p.manifest(JOB.id)).summary).ok, true);
      assert.equal(readJson(p.manifest(JOB.id)).summary.sha256, sha256(readFileSync(join(pub, JOB.id, "forecast.tar"))));
      // after done, nothing changes
      assert.equal((await assimilateFailure(dir, results[0].unit.name, "late")).status, "done");
    } finally {
      cleanup(dir);
    }
  });

  it("refuses an invalid result, and a gave-up work unit fails the job with the reason", async () => {
    const dir = tmp("asm2");
    try {
      const results = await runAll(dir);
      writeFileSync(results[0].tarPath, "garbage");
      await assert.rejects(assimilate(dir, results[0].unit.name, results[0], { publishRoot: join(dir, "pub") }), /Refusing result/);
      await assert.rejects(assimilate(dir, "oiw_nothing_001", results[1], {}), /Unknown work unit/);
      const m = await assimilateFailure(dir, results[1].unit.name, "too many errors");
      assert.equal(m.status, "failed");
      assert.match(m.error, /too many errors/);
    } finally {
      cleanup(dir);
    }
  });

  it("works from the command line the way script_assimilator calls it", async () => {
    const dir = tmp("asm3");
    try {
      const results = await runAll(dir);
      const env = { ...process.env, STATE_DIR: dir, PUBLISH_DIR: join(dir, "pub") };
      for (const r of results) {
        const x = spawnSync(process.execPath, [join(import.meta.dirname, "..", "server", "assimilator.mjs"), r.unit.name, r.tarPath, r.summaryPath], { env, encoding: "utf8" });
        assert.equal(x.status, 0, x.stderr);
      }
      assert.equal(readJson(paths(dir).manifest(JOB.id)).status, "done");
    } finally {
      cleanup(dir);
    }
  });
});
