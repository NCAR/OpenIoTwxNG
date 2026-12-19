import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { checkSummary } from "../lib/contract.mjs";
import { readJson } from "../lib/fsx.mjs";
import { sha256 } from "../lib/hash.mjs";
import { paths } from "../lib/state.mjs";
import { readTar, tarMap } from "../lib/tar.mjs";
import { Bridge, HubError } from "../bridge/bridge.mjs";
import { runUnit } from "../runner/credit-runner.mjs";
import { assimilate } from "../server/assimilator.mjs";
import { compareResults } from "../server/validator.mjs";
import { BRIDGE, cleanup, copyBundle, forge, tmp } from "../testkit/fixtures.mjs";
import { TOKEN, makeJob, startMockHub } from "../testkit/mock-hub.mjs";

const BASE = "https://files.example.org/forecasts";

function make(hub, dir, over = {}) {
  const logs = [];
  const bridge = new Bridge({ hubUrl: hub.url, token: hub.token, stateDir: join(dir, "state"), publishUrlBase: BASE, pollMs: 20, retry: { baseMs: 5, maxMs: 20, tries: 5 }, log: (m) => logs.push(m), ...over });
  return { bridge, logs };
}
const statuses = (hub, id) => hub.state.history.filter((h) => h.id === id).map((h) => (h.progress === null ? h.status : `${h.status}:${h.progress}`));
const published = (dir, id) => readFileSync(join(dir, "state", "publish", id, "forecast.tar"));

async function withHub(opts, fn) {
  const dir = tmp("e2e");
  const hub = await startMockHub(opts);
  try {
    await fn(hub, dir);
  } finally {
    await hub.close();
    cleanup(dir);
  }
}

describe("a forecast job, from request to done", () => {
  it("takes a job, runs it in two agreeing copies, and reports running, progress, validating, done", async () => {
    const job = makeJob();
    await withHub({ jobs: [job], allowProgress: true }, async (hub, dir) => {
      const { bridge } = make(hub, dir);
      assert.equal(await bridge.tick(), true);
      const j = hub.state.jobs.get(job.id);
      assert.equal(j.status, "done");
      assert.deepEqual(statuses(hub, job.id), ["running:0", "running:45", "validating", "done"]);
      assert.equal(j.resultUrl, `${BASE}/${job.id}/forecast.tar`);
      // what the hub kept passes the site's own rules, and tells the truth about the file
      assert.equal(checkSummary(j.summary).ok, true);
      assert.equal(j.summary.members, 7);
      assert.equal(j.summary.leadHours, 48);
      assert.deepEqual(j.summary.variables, ["t2m", "u10", "v10", "msl"]);
      const tar = published(dir, job.id);
      assert.equal(j.summary.sha256, sha256(tar));
      const files = tarMap(readTar(tar));
      const meta = JSON.parse(files.get("meta.json"));
      assert.deepEqual(meta.region, { name: "Colorado front range", west: -109, south: 37, east: -102, north: 41 });
      assert.equal(meta.members.length, 7);
      assert.equal(meta.model.standin, true);
      assert.ok(files.has("products/t2m/mean.f32") && files.has("products/msl/spread.f32") && files.has("members/m07/v10.f32"));
      // every unit was really run twice and the two copies agree
      const p = paths(join(dir, "state"));
      for (const unit of readJson(p.jobFile(job.id)).units) {
        const a = { tarPath: join(p.workDir(unit, 1), "out", "forecast.tar"), summaryPath: join(p.workDir(unit, 1), "out", "summary.json") };
        const b = { tarPath: join(p.workDir(unit, 2), "out", "forecast.tar"), summaryPath: join(p.workDir(unit, 2), "out", "summary.json") };
        assert.equal(compareResults(a, b).ok, true);
        assert.equal(existsSync(join(p.workDir(unit, 3), "out")), false, "no third copy was needed");
      }
      // nothing left to do
      assert.equal(await bridge.tick(), false);
    });
  });

  it("with the site's real rule (no progress after the first running) the job still finishes, and the bridge stops sending progress", async () => {
    const job = makeJob();
    await withHub({ jobs: [job], allowProgress: false }, async (hub, dir) => {
      const { bridge, logs } = make(hub, dir);
      await bridge.tick();
      assert.equal(hub.state.jobs.get(job.id).status, "done");
      assert.deepEqual(statuses(hub, job.id), ["running:0", "validating", "done"]);
      assert.ok(logs.some((l) => /does not accept progress updates/.test(l)));
    });
  });

  it("serves a second job after the first, one at a time, oldest first", async () => {
    const a = makeJob({ members: 2 }), b = makeJob({ members: 3, leadHours: 24 });
    await withHub({ jobs: [a, b] }, async (hub, dir) => {
      const { bridge } = make(hub, dir);
      await bridge.runForever({ once: true });
      assert.equal(hub.state.jobs.get(a.id).status, "done");
      assert.equal(hub.state.jobs.get(b.id).status, "done");
      assert.ok(hub.state.history.findIndex((h) => h.id === a.id && h.status === "done") < hub.state.history.findIndex((h) => h.id === b.id && h.status === "running"));
    });
  });
});

describe("when something goes wrong", () => {
  it("canary failure: the job is reported failed with the reason, and nothing is published", async () => {
    const job = makeJob({ members: 2 });
    await withHub({ jobs: [job] }, async (hub, dir) => {
      const bundle = copyBundle(join(dir, "bundle"));
      const m = JSON.parse(readFileSync(join(bundle, "bundle.json"), "utf8"));
      m.canary.sha256 = "0".repeat(64);
      writeFileSync(join(bundle, "bundle.json"), JSON.stringify(m));
      const { bridge } = make(hub, dir, { bundleDir: bundle });
      await bridge.tick();
      const j = hub.state.jobs.get(job.id);
      assert.equal(j.status, "failed");
      assert.match(j.error, /Canary failed/);
      assert.deepEqual(statuses(hub, job.id), ["running:0", "failed"]);
      assert.equal(existsSync(join(dir, "state", "publish", job.id)), false);
    });
  });

  it("a copy that cannot be read or whose numbers do not add up is thrown away and another is run", async () => {
    const job = makeJob({ members: 3 });
    await withHub({ jobs: [job] }, async (hub, dir) => {
      const { bridge, logs } = make(hub, dir, {
        hooks: { afterReplica: ({ unit, replica, tarPath }) => { if (replica === 1 && unit.endsWith("_001")) writeFileSync(tarPath, "garbage"); } },
      });
      await bridge.tick();
      assert.equal(hub.state.jobs.get(job.id).status, "done");
      assert.ok(logs.some((l) => /copy 1 rejected/.test(l)));
      assert.ok(existsSync(join(paths(join(dir, "state")).workDir("oiw_" + job.id.replace(/-/g, "").slice(0, 12) + "_001", 3), "out", "forecast.tar")), "a third copy was run");
    });
  });

  it("validator mismatch: two copies that are each fine but disagree are not trusted until two agree", async () => {
    const job = makeJob({ members: 3 });
    await withHub({ jobs: [job] }, async (hub, dir) => {
      const { bridge, logs } = make(hub, dir, {
        hooks: {
          afterReplica: ({ replica, tarPath, summaryPath }) => {
            if (replica !== 1) return;
            const side = tmp("forge");
            const f = forge({ tarPath, summaryPath }, 1.0, side);
            copyFileSync(f.tarPath, tarPath);
            copyFileSync(f.summaryPath, summaryPath);
            cleanup(side);
          },
        },
      });
      await bridge.tick();
      assert.equal(hub.state.jobs.get(job.id).status, "done");
      assert.ok(logs.some((l) => /disagrees/.test(l)), logs.join("\n"));
      // the published result is the honest one (two honest copies agreed against the forged one)
      const tar = tarMap(readTar(published(dir, job.id)));
      const sum = hub.state.jobs.get(job.id).summary;
      assert.ok(sum.stats.t2m.mean > 240 && sum.stats.t2m.mean < 320);
      assert.ok(tar.has("meta.json"));
    });
  });

  it("when no two copies ever agree, the job fails with that reason", async () => {
    const job = makeJob({ members: 2 });
    await withHub({ jobs: [job] }, async (hub, dir) => {
      const { bridge } = make(hub, dir, {
        hooks: {
          afterReplica: ({ replica, tarPath, summaryPath }) => {
            const side = tmp("forge");
            const f = forge({ tarPath, summaryPath }, replica * 2, side);
            copyFileSync(f.tarPath, tarPath);
            copyFileSync(f.summaryPath, summaryPath);
            cleanup(side);
          },
        },
      });
      await bridge.tick();
      const j = hub.state.jobs.get(job.id);
      assert.equal(j.status, "failed");
      assert.match(j.error, /could not be made to agree/);
    });
  });

  it("a box outside the model's area, and a job the bridge cannot read, are reported failed in plain words", async () => {
    const far = makeJob({ region: { name: "Alps", west: 5, south: 44, east: 9, north: 47 } });
    const odd = makeJob({ leadHours: 7 });
    await withHub({ jobs: [far, odd] }, async (hub, dir) => {
      const { bridge } = make(hub, dir);
      await bridge.runForever({ once: true });
      assert.match(hub.state.jobs.get(far.id).error, /outside the model's area/);
      assert.equal(hub.state.jobs.get(odd.id).status, "failed");
      assert.match(hub.state.jobs.get(odd.id).error, /could not be read/);
    });
  });

  it("an unreachable hub is a HubError that does not lose anything, and the token is never in a log", async () => {
    const job = makeJob({ members: 2 });
    await withHub({ jobs: [job] }, async (hub, dir) => {
      const { bridge, logs } = make(hub, dir, { retry: { baseMs: 1, maxMs: 2, tries: 3 } });
      hub.state.failNext = 50;
      await assert.rejects(bridge.tick(), HubError);
      hub.state.failNext = 0;
      assert.equal(hub.state.jobs.get(job.id).status, "queued");
      await bridge.tick();
      assert.equal(hub.state.jobs.get(job.id).status, "done");
      assert.ok(logs.length > 0);
      assert.ok(!logs.join("\n").includes(TOKEN));
      // a wrong token is a plain refusal, not a retry storm
      const wrong = new Bridge({ hubUrl: hub.url, token: "fedp_wrongtoken_0123456789", stateDir: join(dir, "s2"), publishUrlBase: BASE, log: () => {} });
      const before = hub.state.requests;
      assert.equal((await wrong.hub("GET", "/api/federation/jobs/next")).status, 401);
      assert.equal(hub.state.requests, before + 1);
    });
  });

  it("a hub that answers 500 for a while and then recovers: the bridge retries with backoff and finishes", async () => {
    const job = makeJob({ members: 2 });
    await withHub({ jobs: [job] }, async (hub, dir) => {
      const { bridge, logs } = make(hub, dir, { retry: { baseMs: 2, maxMs: 8, tries: 8 } });
      hub.state.failNext = 4;
      await bridge.tick();
      assert.equal(hub.state.jobs.get(job.id).status, "done");
      assert.equal(logs.filter((l) => /hub problem/.test(l)).length, 4);
      assert.ok(!logs.join("\n").includes(TOKEN));
    });
  });

  it("a hub that goes away in the middle of a job: the job waits, and finishes when the hub is back", async () => {
    const job = makeJob({ members: 7 });
    await withHub({ jobs: [job], allowProgress: true }, async (hub, dir) => {
      let outage = false;
      const { bridge, logs } = make(hub, dir, {
        retry: { baseMs: 1, maxMs: 2, tries: 2 },
        hooks: { onUnitDone: () => { if (!outage) { outage = true; hub.state.failNext = 1000; } } },
      });
      await bridge.tick();
      assert.ok(logs.some((l) => /paused job/.test(l)));
      assert.equal(hub.state.jobs.get(job.id).status, "running");
      hub.state.failNext = 0;
      await bridge.tick();
      const j = hub.state.jobs.get(job.id);
      assert.equal(j.status, "done");
      assert.equal(statuses(hub, job.id).filter((s) => s === "running:0").length, 1, "running was not reported twice");
      assert.equal(checkSummary(j.summary).ok, true);
    });
  });
});

describe("stopping and restarting", () => {
  it("stop() ends a waiting bridge at once, and in the middle of a job leaves the job to be resumed", async () => {
    await withHub({}, async (hub, dir) => {
      const idle = make(hub, dir, { pollMs: 60_000 });
      setTimeout(() => idle.bridge.stop(), 60);
      const t0 = Date.now();
      await idle.bridge.runForever();
      assert.ok(Date.now() - t0 < 5_000, "woken from its long wait by stop()");
    });
    const job = makeJob({ members: 7 });
    await withHub({ jobs: [job] }, async (hub, dir) => {
      const first = make(hub, dir, { hooks: { onUnitDone: () => first.bridge.stop() } });
      await first.bridge.runForever({ once: true });
      assert.equal(hub.state.jobs.get(job.id).status, "running", "stopped halfway");
      assert.ok(first.logs.some((l) => /stopping; job/.test(l)));
      const again = make(hub, dir);
      await again.bridge.runForever({ once: true });
      assert.equal(hub.state.jobs.get(job.id).status, "done");
      assert.ok(again.logs.some((l) => /resuming job/.test(l)));
      assert.equal(statuses(hub, job.id).filter((x) => x === "running:0").length, 1);
    });
  });

  const childEnv = (hub, dir, extra = {}) => ({ ...process.env, HUB_URL: hub.url, FED_TOKEN: TOKEN, STATE_DIR: join(dir, "state"), PUBLISH_URL_BASE: BASE, ONCE: "1", POLL_SECONDS: "1", ...extra });
  const bridgeProc = (hub, dir, extra) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [BRIDGE], { env: childEnv(hub, dir, extra) });
      let stdout = "", stderr = "";
      child.stdout.on("data", (d) => { stdout += d; });
      child.stderr.on("data", (d) => { stderr += d; });
      const timer = setTimeout(() => child.kill(), 120_000);
      child.on("exit", (status, signal) => { clearTimeout(timer); resolve({ status: status ?? (signal ? 1 : null), stdout, stderr }); });
    });

  it("a bridge process killed for real (SIGKILL) between units, or in the middle of one, resumes and gives the identical forecast", async () => {
    const job = makeJob({ members: 7 });
    const dirs = { clean: tmp("clean"), a: tmp("kill-a"), b: tmp("kill-b") };
    const hubs = {};
    try {
      for (const k of Object.keys(dirs)) hubs[k] = await startMockHub({ jobs: [job] });
      const r0 = await bridgeProc(hubs.clean, dirs.clean);
      assert.equal(r0.status, 0, r0.stderr);
      assert.equal(hubs.clean.state.jobs.get(job.id).status, "done");
      const clean = sha256(published(dirs.clean, job.id));

      // killed right after the first unit was confirmed
      let r = await bridgeProc(hubs.a, dirs.a, { BRIDGE_TEST_KILL_AFTER_UNITS: "1" });
      assert.notEqual(r.status, 0);
      assert.equal(hubs.a.state.jobs.get(job.id).status, "running");
      const manifest = readJson(paths(join(dirs.a, "state")).manifest(job.id));
      assert.equal(manifest.done, 1);
      r = await bridgeProc(hubs.a, dirs.a);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /resuming job/);
      assert.equal(hubs.a.state.jobs.get(job.id).status, "done");
      assert.equal(sha256(published(dirs.a, job.id)), clean);
      assert.equal(statuses(hubs.a, job.id).filter((s) => s === "done").length, 1);

      // killed in the middle of a unit's computation (35 saved steps: inside the 5-member first unit)
      r = await bridgeProc(hubs.b, dirs.b, { CREDIT_RUNNER_KILL_AFTER: "35" });
      assert.notEqual(r.status, 0);
      assert.equal(hubs.b.state.jobs.get(job.id).status, "running");
      r = await bridgeProc(hubs.b, dirs.b);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(hubs.b.state.jobs.get(job.id).status, "done");
      assert.equal(sha256(published(dirs.b, job.id)), clean, "byte-identical to the run that was never interrupted");
      assert.ok(!`${r0.stdout}${r0.stderr}${r.stdout}${r.stderr}`.includes(TOKEN), "the token is never printed");
    } finally {
      for (const h of Object.values(hubs)) await h.close();
      cleanup(...Object.values(dirs));
    }
  });

  it("refuses to start with a bad setting, saying why, without printing the token", () => {
    const run = (env) => spawnSync(process.execPath, [BRIDGE], { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" });
    let r = run({ HUB_URL: "http://example.org", FED_TOKEN: TOKEN, PUBLISH_URL_BASE: BASE });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /HUB_URL must be an https address/);
    r = run({ HUB_URL: "https://hub.example.org", FED_TOKEN: "abc", PUBLISH_URL_BASE: BASE });
    assert.match(r.stderr, /FED_TOKEN must be the project token/);
    r = run({ HUB_URL: "https://hub.example.org", FED_TOKEN: TOKEN, PUBLISH_URL_BASE: "http://files.example.org" });
    assert.match(r.stderr, /PUBLISH_URL_BASE must be an https address/);
    r = run({ HUB_URL: "https://hub.example.org", FED_TOKEN: TOKEN, PUBLISH_URL_BASE: BASE, BACKEND: "cloud" });
    assert.match(r.stderr, /BACKEND must be/);
    r = run({ HUB_URL: "https://hub.example.org", FED_TOKEN: TOKEN, PUBLISH_URL_BASE: BASE, BUNDLE_DIR: "/nowhere" });
    assert.equal(r.status, 2);
    assert.ok(!r.stderr.includes(TOKEN));
  });

  it("on Linux and macOS, SIGTERM stops a waiting bridge cleanly (exit 0)", { skip: process.platform === "win32" && "signals cannot be caught on Windows" }, async () => {
    await withHub({}, async (hub, dir) => {
      const child = spawn(process.execPath, [BRIDGE], { env: childEnv(hub, dir, { ONCE: "", POLL_SECONDS: "30" }) });
      let out = "";
      child.stdout.on("data", (d) => { out += d; });
      await new Promise((r) => setTimeout(r, 800));
      child.kill("SIGTERM");
      const code = await new Promise((r) => child.on("exit", r));
      assert.equal(code, 0);
      assert.match(out, /shutting down/);
    });
  });
});

describe("the BOINC backend", () => {
  it("asks BOINC for one work unit per unit (two copies each), then watches the assimilator's manifest and reports", async () => {
    const job = makeJob({ members: 7 });
    await withHub({ jobs: [job], allowProgress: true }, async (hub, dir) => {
      const ran = [];
      const { bridge } = make(hub, dir, { backend: "boinc", run: (cmd, args) => ran.push([cmd, args]), pollMs: 20 });
      const done = bridge.tick();
      const p = paths(join(dir, "state"));
      // wait for the bridge to have asked BOINC
      for (let i = 0; i < 200 && ran.length < 6; i += 1) await new Promise((r) => setTimeout(r, 20));
      const creates = ran.filter(([c]) => c.endsWith("create_work"));
      assert.equal(creates.length, 2);
      assert.equal(ran.filter(([c]) => c.endsWith("stage_file")).length, 4);
      assert.equal(creates[0][1][creates[0][1].indexOf("--target_nresults") + 1], "2");
      // now play BOINC: volunteers run the units (the runner), the validator passes, the assimilator is called
      for (const [, args] of creates) {
        const name = args[args.indexOf("--wu_name") + 1];
        const unit = readJson(join(p.inputDir(name), "unit.json"));
        const out = join(dir, "volunteer", name);
        const r = await runUnit({ unit, bundleDir: bridge.bundleDir, workDir: join(out, "w"), outDir: join(out, "o") });
        await assimilate(join(dir, "state"), name, r, { publishRoot: bridge.publishDir });
        await new Promise((r2) => setTimeout(r2, 60));
      }
      await done;
      const j = hub.state.jobs.get(job.id);
      assert.equal(j.status, "done");
      assert.equal(checkSummary(j.summary).ok, true);
      assert.ok(statuses(hub, job.id).some((s) => s.startsWith("running:") && s !== "running:0"), "progress followed the assimilator");
      assert.equal(j.summary.sha256, sha256(published(dir, job.id)));
    });
  });

  it("dry run only lists the commands; a failed work unit in BOINC fails the job", async () => {
    const job = makeJob({ members: 6 });
    await withHub({ jobs: [job] }, async (hub, dir) => {
      const { bridge, logs } = make(hub, dir, { backend: "boinc", workMode: "dry-run" });
      await bridge.tick();
      assert.ok(logs.some((l) => /asked BOINC for 2 work units/.test(l)));
      assert.equal(hub.state.jobs.get(job.id).status, "failed", "dry run produces no result");
    });
    const job2 = makeJob({ members: 6 });
    await withHub({ jobs: [job2] }, async (hub, dir) => {
      const ran = [];
      const { bridge } = make(hub, dir, { backend: "boinc", run: (c, a) => ran.push([c, a]), pollMs: 20 });
      const done = bridge.tick();
      for (let i = 0; i < 200 && ran.length < 6; i += 1) await new Promise((r) => setTimeout(r, 20));
      const { assimilateFailure } = await import("../server/assimilator.mjs");
      await assimilateFailure(join(dir, "state"), `oiw_${job2.id.replace(/-/g, "").slice(0, 12)}_001`, "too many errors");
      await done;
      const j = hub.state.jobs.get(job2.id);
      assert.equal(j.status, "failed");
      assert.match(j.error, /too many errors/);
    });
  });
});

describe("what is published", () => {
  it("the folder of a finished job holds exactly the forecast and its summary", async () => {
    const job = makeJob({ members: 2 });
    await withHub({ jobs: [job] }, async (hub, dir) => {
      const { bridge } = make(hub, dir);
      await bridge.tick();
      assert.deepEqual(readdirSync(join(dir, "state", "publish", job.id)).sort(), ["forecast.tar", "summary.json"]);
      mkdirSync(join(dir, "x"), { recursive: true });
    });
  });
});
