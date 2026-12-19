import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { sha256 } from "../lib/hash.mjs";
import { readTar, tarMap } from "../lib/tar.mjs";
import { finalizeBundle } from "../bundle/make-standin.mjs";
import { EXIT, RunnerError, runUnit } from "../runner/credit-runner.mjs";
import { floats } from "../runner/core.mjs";
import { RUNNER, STANDIN, cleanup, copyBundle, makeUnit, tmp } from "../testkit/fixtures.mjs";

const cli = (dir, unit, { bundle = STANDIN, env = {}, work = "work", out = "out" } = {}) => {
  writeFileSync(join(dir, "unit.json"), JSON.stringify(unit));
  return spawnSync(process.execPath, [RUNNER, "--unit", join(dir, "unit.json"), "--bundle", bundle, "--out", join(dir, out), "--work", join(dir, work), "--progress", join(dir, "fraction_done.txt")], { encoding: "utf8", env: { ...process.env, ...env } });
};
const tarSha = (dir, out = "out") => sha256(readFileSync(join(dir, out, "forecast.tar")));

describe("the runner", () => {
  it("runs a work unit: a tar of member fields and a summary, with the progress file at 1", async () => {
    const dir = tmp("run");
    try {
      const unit = makeUnit();
      const r = await runUnit({ unit, bundleDir: STANDIN, workDir: join(dir, "w"), outDir: join(dir, "o"), progressFile: join(dir, "p.txt") });
      assert.equal(readFileSync(join(dir, "p.txt"), "utf8").trim(), "1.000");
      const files = tarMap(readTar(readFileSync(r.forecastPath)));
      const meta = JSON.parse(files.get("meta.json"));
      assert.equal(meta.steps, 8);
      assert.deepEqual(meta.members, [1, 2]);
      assert.deepEqual([...files.keys()].filter((n) => n.endsWith(".f32")).length, 2 * 4);
      assert.equal(floats(files.get("m01/t2m.f32")).length, meta.steps * meta.grid.nx * meta.grid.ny);
      assert.equal(r.summary.canary.ok, true);
      assert.ok(r.summary.stats.t2m.min <= r.summary.stats.t2m.mean && r.summary.stats.t2m.mean <= r.summary.stats.t2m.max);
      assert.ok(r.summary.stats.t2m.mean > 240 && r.summary.stats.t2m.mean < 320, "temperatures are in a believable range");
      assert.equal(existsSync(join(dir, "w", "ckpt.json")), false, "the checkpoint is cleaned up when the unit is done");
    } finally {
      cleanup(dir);
    }
  });

  it("is deterministic, and a cell's numbers do not depend on which tile it was computed in", async () => {
    const a = tmp("det-a"), b = tmp("det-b");
    try {
      const unit = makeUnit();
      await runUnit({ unit, bundleDir: STANDIN, workDir: join(a, "w"), outDir: join(a, "o") });
      await runUnit({ unit, bundleDir: STANDIN, workDir: join(b, "w"), outDir: join(b, "o") });
      assert.equal(tarSha(a, "o"), tarSha(b, "o"), "two machines, same bytes");
      // a smaller tile inside the first one: the shared cells match exactly
      const small = makeUnit({ unit: "oiw_111111111111_002", region: { west: -105, south: 39, east: -103, north: 40 } });
      const rs = await runUnit({ unit: small, bundleDir: STANDIN, workDir: join(b, "w2"), outDir: join(b, "o2") });
      const big = tarMap(readTar(readFileSync(join(a, "o", "forecast.tar"))));
      const sm = tarMap(readTar(readFileSync(rs.forecastPath)));
      const gb = JSON.parse(big.get("meta.json")).grid, gs = JSON.parse(sm.get("meta.json")).grid;
      const fb = floats(big.get("m02/msl.f32")), fs = floats(sm.get("m02/msl.f32"));
      for (let s = 0; s < 8; s += 1) for (let j = 0; j < gs.ny; j += 1) for (let i = 0; i < gs.nx; i += 1) {
        const x = fs[s * gs.nx * gs.ny + j * gs.nx + i];
        const y = fb[s * gb.nx * gb.ny + (gs.j0 - gb.j0 + j) * gb.nx + (gs.i0 - gb.i0 + i)];
        assert.equal(x, y);
      }
    } finally {
      cleanup(a, b);
    }
  });

  it("a process killed in the middle carries on from its checkpoint and gives byte-identical results", () => {
    const clean = tmp("clean"), dir = tmp("kill");
    try {
      const unit = makeUnit({ members: [1, 2, 3] }); // 3 members x 8 steps = 24 steps
      let r = cli(clean, unit);
      assert.equal(r.status, EXIT.OK, r.stderr);
      // first life: killed for real (SIGKILL) after 11 saved steps, in the middle of member 2
      r = cli(dir, unit, { env: { CREDIT_RUNNER_KILL_AFTER: "11" } });
      assert.notEqual(r.status, 0, "the process was killed");
      assert.equal(existsSync(join(dir, "out", "forecast.tar")), false, "no result yet");
      const ck = JSON.parse(readFileSync(join(dir, "work", "ckpt.json"), "utf8"));
      assert.deepEqual(ck.done, [1]);
      assert.equal(ck.current.member, 2);
      assert.equal(ck.current.steps, 3);
      const frac = Number(readFileSync(join(dir, "fraction_done.txt"), "utf8"));
      assert.ok(frac > 0.4 && frac < 0.5, `progress after the kill: ${frac}`);
      // second life: killed again early, then a last life that finishes
      r = cli(dir, unit, { env: { CREDIT_RUNNER_KILL_AFTER: "2" } });
      assert.notEqual(r.status, 0);
      r = cli(dir, unit);
      assert.equal(r.status, EXIT.OK, r.stderr);
      assert.equal(tarSha(dir), tarSha(clean), "byte-identical to a run that was never interrupted");
      assert.equal(readFileSync(join(dir, "out", "summary.json"), "utf8"), readFileSync(join(clean, "out", "summary.json"), "utf8"));
    } finally {
      cleanup(clean, dir);
    }
  });

  it("a changed work unit does not reuse another unit's checkpoint", () => {
    const dir = tmp("stale");
    try {
      let r = cli(dir, makeUnit({ members: [1, 2] }), { env: { CREDIT_RUNNER_KILL_AFTER: "5" } });
      assert.notEqual(r.status, 0);
      r = cli(dir, makeUnit({ members: [3, 4] }));
      assert.equal(r.status, EXIT.OK, r.stderr);
      const meta = JSON.parse(tarMap(readTar(readFileSync(join(dir, "out", "forecast.tar")))).get("meta.json"));
      assert.deepEqual(meta.members, [3, 4]);
    } finally {
      cleanup(dir);
    }
  });

  it("a model that keeps extra state can save and load it itself (saveState / loadState), and still resumes exactly", async () => {
    const dir = tmp("hooks"), bundle = join(dir, "bundle");
    try {
      copyBundle(bundle);
      const src = readFileSync(join(bundle, "model.mjs"), "utf8");
      assert.ok(src.includes("  return {\n    init("));
      writeFileSync(join(bundle, "model.mjs"), src.replace("  return {\n    init(", "  return {\n    saveState(s) { return Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Array.from(v)])))); },\n    loadState(b) { return Object.fromEntries(Object.entries(JSON.parse(b.toString())).map(([k, v]) => [k, Float64Array.from(v)])); },\n    init("));
      await finalizeBundle(bundle);
      const unit = makeUnit({ bundle: (await import("../bundle/loader.mjs")).bundleRef((await import("../bundle/loader.mjs")).loadBundle(bundle)) });
      const whole = await runUnit({ unit, bundleDir: bundle, workDir: join(dir, "w1"), outDir: join(dir, "o1") });
      let n = 0;
      await assert.rejects(runUnit({ unit, bundleDir: bundle, workDir: join(dir, "w2"), outDir: join(dir, "o2"), onStep: () => { if (++n === 5) throw new Error("power cut"); } }), /power cut/);
      const resumed = await runUnit({ unit, bundleDir: bundle, workDir: join(dir, "w2"), outDir: join(dir, "o2") });
      assert.equal(sha256(readFileSync(resumed.forecastPath)), sha256(readFileSync(whole.forecastPath)));
    } finally {
      cleanup(dir);
    }
  });
});

describe("a real model is asynchronous", () => {
  it("accepts a model whose init and step return promises, and gives the same numbers", async () => {
    const dir = tmp("async"), bundle = join(dir, "bundle");
    try {
      copyBundle(bundle);
      const src = readFileSync(join(bundle, "model.mjs"), "utf8");
      assert.ok(src.includes("    init({ grid") && src.includes("    step({ state"));
      writeFileSync(join(bundle, "model.mjs"), src.replace("    init({ grid", "    async init({ grid").replace("    step({ state", "    async step({ state"));
      await finalizeBundle(bundle);
      const { loadBundle, bundleRef } = await import("../bundle/loader.mjs");
      const b = loadBundle(bundle);
      assert.equal(b.manifest.canary.sha256, loadBundle(STANDIN).manifest.canary.sha256, "same maths, same known answer");
      const a = await runUnit({ unit: makeUnit({ bundle: bundleRef(b) }), bundleDir: bundle, workDir: join(dir, "w"), outDir: join(dir, "o") });
      const plain = await runUnit({ unit: makeUnit(), bundleDir: STANDIN, workDir: join(dir, "w2"), outDir: join(dir, "o2") });
      assert.deepEqual(a.summary.files, plain.summary.files);
    } finally {
      cleanup(dir);
    }
  });
});

describe("the runner refuses what it should", () => {
  it("canary: a machine (or bundle) that gets the known answer wrong does not run the unit (exit 3)", () => {
    const dir = tmp("canary"), bundle = join(dir, "bundle");
    try {
      copyBundle(bundle);
      const m = JSON.parse(readFileSync(join(bundle, "bundle.json"), "utf8"));
      m.canary.sha256 = "0".repeat(64);
      writeFileSync(join(bundle, "bundle.json"), JSON.stringify(m));
      const r = cli(dir, makeUnit(), { bundle });
      assert.equal(r.status, EXIT.CANARY);
      assert.match(r.stderr, /Canary failed/);
      assert.equal(existsSync(join(dir, "out", "forecast.tar")), false);
      assert.equal(JSON.parse(readFileSync(join(dir, "work", "canary.json"), "utf8")).ok, false);
    } finally {
      cleanup(dir);
    }
  });

  it("a tampered bundle, a bundle that is not the one asked for (exit 4)", () => {
    const dir = tmp("tamper"), bundle = join(dir, "bundle");
    try {
      copyBundle(bundle);
      const w = readFileSync(join(bundle, "weights.bin"));
      w[7] ^= 1;
      writeFileSync(join(bundle, "weights.bin"), w);
      let r = cli(dir, makeUnit(), { bundle });
      assert.equal(r.status, EXIT.BUNDLE);
      assert.match(r.stderr, /damaged or has been changed/);
      r = cli(dir, makeUnit({ bundle: { ...makeUnit().bundle, version: "2.0.0" } }));
      assert.equal(r.status, EXIT.BUNDLE);
      assert.match(r.stderr, /needs bundle/);
      r = cli(dir, makeUnit(), { bundle: join(dir, "nope") });
      assert.equal(r.status, EXIT.BUNDLE);
    } finally {
      cleanup(dir);
    }
  });

  it("a region outside the model's area (exit 5) and a bad work unit (exit 2)", async () => {
    const dir = tmp("bad");
    try {
      let r = cli(dir, makeUnit({ region: { west: 10, south: 40, east: 14, north: 44 } }));
      assert.equal(r.status, EXIT.REGION);
      assert.match(r.stderr, /outside the model's area/);
      r = cli(dir, makeUnit({ leadHours: 7 }));
      assert.equal(r.status, EXIT.BAD_UNIT);
      r = cli(dir, { format: "nope" });
      assert.equal(r.status, EXIT.BAD_UNIT);
      r = cli(dir, makeUnit({ members: [1, 1] }));
      assert.equal(r.status, EXIT.BAD_UNIT);
      await assert.rejects(runUnit({ unit: makeUnit({ leadHours: 8 }), bundleDir: STANDIN, workDir: join(dir, "w"), outDir: join(dir, "o") }), RunnerError);
    } finally {
      cleanup(dir);
    }
  });
});
