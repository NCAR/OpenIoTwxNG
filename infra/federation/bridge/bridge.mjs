/**
 * The bridge: the small program that connects an OpenIoTwx hub to a compute project. It polls the hub for forecast jobs, turns each
 * into work units, waits for validated results, and reports back to the hub exactly as docs/FEDERATION.md describes.
 *
 *   HUB_URL            the hub, e.g. https://openiotwx.k8s.ucar.edu   (http only for localhost)
 *   FED_TOKEN          the project token (fedp_...), shown once on the hub's Federation page. Never logged.
 *   BACKEND            "local" (default): runs everything on this machine, a single-machine pilot
 *                      "boinc": hands work units to a BOINC project (bin/create_work) and watches the assimilator's manifests
 *   STATE_DIR          where the bridge keeps its files (default ./state). Restarting resumes unfinished jobs from here.
 *   PUBLISH_URL_BASE   public https address that serves PUBLISH_DIR, e.g. https://files.example.org/forecasts
 *   PUBLISH_DIR        where finished forecasts are written (default STATE_DIR/publish); serve it at PUBLISH_URL_BASE
 *   BUNDLE_DIR         the model bundle (default: the stand-in test bundle that ships here)
 *   REPLICAS           how many agreeing copies of each work unit (local backend; default 2, like BOINC's quorum)
 *   MEMBERS_PER_UNIT   members in one work unit (default 5)     POLL_SECONDS (default 15)     ONCE=1  stop when idle
 *
 * The site only lets a job move forward (claimed -> running -> validating -> done, or failed) and refuses "running" to "running", so
 * progress updates after the first "running" are accepted only if the hub allows them; the bridge notices and stops sending them.
 */
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkJob, checkSummary, cleanResultUrl } from "../lib/contract.mjs";
import { readJson, writeJson } from "../lib/fsx.mjs";
import { paths } from "../lib/state.mjs";
import { RunnerError, runUnit } from "../runner/credit-runner.mjs";
import { RegionError } from "../runner/core.mjs";
import { BundleError, loadBundle } from "../bundle/loader.mjs";
import { assimilate } from "../server/assimilator.mjs";
import { compareResults, validateResult } from "../server/validator.mjs";
import { createWork, writeJobFiles } from "../server/workgen.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_BUNDLE = resolve(HERE, "..", "bundle", "standin-persistence");

export class HubError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}
class StopError extends Error {}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

export class Bridge {
  constructor(o) {
    this.hubUrl = String(o.hubUrl ?? "").replace(/\/+$/, "");
    this.token = String(o.token ?? "");
    this.backend = o.backend ?? "local";
    this.stateDir = resolve(o.stateDir ?? "state");
    this.publishDir = resolve(o.publishDir ?? join(this.stateDir, "publish"));
    this.publishUrlBase = String(o.publishUrlBase ?? "").replace(/\/+$/, "");
    this.bundleDir = resolve(o.bundleDir ?? DEFAULT_BUNDLE);
    this.replicas = o.replicas ?? 2;
    this.membersPerUnit = o.membersPerUnit ?? 5;
    this.halo = o.halo ?? 2;
    this.pollMs = o.pollMs ?? 15_000;
    this.retry = { tries: 6, baseMs: 500, maxMs: 30_000, ...(o.retry ?? {}) };
    this.workMode = o.workMode ?? "exec"; // boinc backend: "dry-run" only lists the commands
    this.run = o.run; // boinc backend: replace how commands are run (tests)
    this.hooks = o.hooks ?? {};
    this.fetch = o.fetch ?? fetch;
    this.log = o.log ?? ((m) => console.log(`${new Date().toISOString()} ${m}`));
    this.p = paths(this.stateDir);
    this.stopping = false;
    this.wake = null;
    if (!/^https:\/\//.test(this.hubUrl) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(this.hubUrl)) throw new Error("HUB_URL must be an https address (http only for localhost)");
    if (!/^fedp_[A-Za-z0-9_-]{8,}$/.test(this.token)) throw new Error("FED_TOKEN must be the project token (starts with fedp_)");
    if (!["local", "boinc"].includes(this.backend)) throw new Error('BACKEND must be "local" or "boinc"');
    if (!this.publishUrlBase.startsWith("https://")) throw new Error("PUBLISH_URL_BASE must be an https address (the site only accepts https result links)");
    this.bundle = loadBundle(this.bundleDir); // a damaged bundle stops the bridge at start, not halfway through a job
  }

  // ── talking to the hub ──────────────────────────────────────────────────────
  /** Never put the token in a message. */
  scrub(text) {
    return String(text).split(this.token).join("fedp_…");
  }

  async hub(method, path, body) {
    let attempt = 0;
    for (;;) {
      try {
        const res = await this.fetch(`${this.hubUrl}${path}`, {
          method,
          headers: { authorization: `Bearer ${this.token}`, ...(body ? { "content-type": "application/json" } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(20_000),
        });
        if (res.status === 204) return { status: 204, json: null };
        const text = await res.text();
        let json = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          /* not JSON */
        }
        if (res.status >= 500 || res.status === 429) throw new HubError(`hub answered ${res.status}`, res.status);
        return { status: res.status, json };
      } catch (e) {
        const transient = !(e instanceof HubError) || e.status >= 500 || e.status === 429;
        if (!transient || attempt >= this.retry.tries - 1 || this.stopping) throw new HubError(this.scrub(`hub unreachable: ${e instanceof Error ? e.message : e}`), e.status ?? 0);
        const wait = Math.min(this.retry.maxMs, this.retry.baseMs * 2 ** attempt);
        this.log(`hub problem (${this.scrub(e.message)}), trying again in ${wait} ms`);
        attempt += 1;
        await this.sleep(wait);
      }
    }
  }

  sleep(ms) {
    return new Promise((r) => {
      const t = setTimeout(r, ms);
      this.wake = () => {
        clearTimeout(t);
        r();
      };
    });
  }

  /** Report a status. Repeating a status the hub already has is fine. Returns "ok", "same" or "refused". */
  async report(jobId, body) {
    const r = await this.hub("POST", `/api/federation/jobs/${jobId}`, body);
    if (r.status === 200) return "ok";
    const msg = String(r.json?.error ?? "");
    if (/cannot become (running|validating|done|failed)/.test(msg) && new RegExp(`that is (${body.status})`).test(msg)) return "same";
    if (r.status === 400) return `refused: ${msg}`;
    throw new HubError(`hub answered ${r.status}: ${msg}`, r.status);
  }

  // ── the job loop ────────────────────────────────────────────────────────────
  unfinished() {
    const root = join(this.stateDir, "jobs");
    if (!existsSync(root)) return [];
    return readdirSync(root)
      .map((id) => readJson(this.p.bridgeFile(id), null))
      .filter((b) => b && !["done", "failed"].includes(b.hubStatus))
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }

  /** One pass: finish what was left unfinished, otherwise ask the hub for a job. Returns true if it did any work. */
  async tick() {
    const left = this.unfinished();
    for (const b of left) {
      this.log(`resuming job ${b.job.id}`);
      await this.process(b);
      return true;
    }
    const r = await this.hub("GET", "/api/federation/jobs/next");
    if (r.status === 204 || !r.json) return false;
    if (r.status !== 200) throw new HubError(`jobs/next answered ${r.status}`, r.status);
    const checked = checkJob(r.json);
    if (!checked.ok) {
      this.log(`the hub sent a job that cannot be read: ${checked.error}`);
      if (typeof r.json?.id === "string" && /^[0-9a-f-]{36}$/.test(r.json.id)) await this.report(r.json.id, { status: "failed", error: `The job could not be read: ${checked.error}` });
      return true;
    }
    const b = { job: checked.job, hubStatus: "claimed", progressOk: true, startedAt: new Date().toISOString(), workCreated: false };
    writeJson(this.p.bridgeFile(checked.job.id), b);
    this.log(`took job ${checked.job.id} (${checked.job.region.name || "unnamed box"}, ${checked.job.members} members, ${checked.job.leadHours} h)`);
    await this.process(b);
    return true;
  }

  save(b) {
    writeJson(this.p.bridgeFile(b.job.id), b);
  }

  async setStatus(b, status, extra = {}) {
    const res = await this.report(b.job.id, { status, ...extra });
    if (res.startsWith("refused")) throw new HubError(`the hub refused "${status}": ${res}`, 400);
    b.hubStatus = status;
    this.save(b);
  }

  async fail(b, error) {
    this.log(`job ${b.job.id} failed: ${error}`);
    const body = { status: "failed", error: String(error).slice(0, 300) };
    const res = await this.report(b.job.id, body);
    b.hubStatus = "failed";
    b.error = body.error;
    this.save(b);
    return res;
  }

  async progress(b, pct) {
    if (!b.progressOk || b.hubStatus !== "running") return;
    const res = await this.report(b.job.id, { status: "running", progress: pct });
    if (res.startsWith("refused") || res === "same") {
      // This hub does not take progress updates after the first "running": stop sending them (the job itself is fine).
      b.progressOk = false;
      this.save(b);
      this.log("the hub does not accept progress updates after the first one; carrying on without them");
    }
  }

  async process(b) {
    const job = b.job;
    try {
      if (b.hubStatus === "claimed") await this.setStatus(b, "running", { progress: 0 });
      let units;
      try {
        units = writeJobFiles(this.stateDir, job, this.bundle, { membersPerUnit: this.membersPerUnit, halo: this.halo });
      } catch (e) {
        if (e instanceof RegionError || /multiple of the model/.test(e.message)) return await this.fail(b, e.message);
        throw e;
      }
      const m0 = readJson(this.p.manifest(job.id), null);
      if (m0?.status === "failed") return await this.fail(b, m0.error);
      if (this.backend === "local") await this.runLocal(b, units);
      else await this.watchBoinc(b, units);
      const m = readJson(this.p.manifest(job.id), null);
      if (m?.status === "failed") return await this.fail(b, m.error);
      if (m?.status !== "done") throw new Error("The job finished without a result");
      // validating (the last checks), then done with the summary and the download address
      if (b.hubStatus === "running") await this.setStatus(b, "validating");
      const checked = checkSummary(m.summary);
      const url = cleanResultUrl(`${this.publishUrlBase}/${job.id}/forecast.tar`);
      if (!checked.ok || !url) return await this.fail(b, `The result could not be reported: ${checked.ok ? "result address is not https" : checked.error}`);
      await this.setStatus(b, "done", { resultUrl: url, summary: checked.summary });
      this.log(`job ${job.id} done: ${url}`);
    } catch (e) {
      if (e instanceof StopError) {
        this.log(`stopping; job ${job.id} will carry on at the next start`);
        return;
      }
      if (e instanceof HubError) {
        this.log(`paused job ${job.id}: ${this.scrub(e.message)} (it carries on when the hub answers)`);
        return;
      }
      // Anything else is a problem with the work itself: tell the hub, with a short plain reason.
      const msg = e instanceof RunnerError || e instanceof BundleError ? e.message : `Unexpected problem: ${this.scrub(e instanceof Error ? e.message : e)}`;
      try {
        await this.fail(b, msg);
      } catch {
        this.log(`could not tell the hub that job ${job.id} failed; will try again at the next start`);
      }
    }
  }

  // ── backend: local (a single-machine pilot) ─────────────────────────────────
  async runLocal(b, units) {
    const total = units.length;
    for (const u of units) {
      if (this.stopping) throw new StopError();
      const m = readJson(this.p.manifest(b.job.id), null);
      if (m?.units?.[u.name] === "done") continue;
      const canonical = await this.agreedResult(b.job.id, u);
      await assimilate(this.stateDir, u.name, canonical, { publishRoot: this.publishDir });
      const done = Object.keys(readJson(this.p.manifest(b.job.id)).units).length;
      this.log(`unit ${u.name} confirmed (${done}/${total})`);
      this.hooks.onUnitDone?.({ job: b.job.id, unit: u.name, done, total });
      if (done < total) await this.progress(b, Math.floor((90 * done) / total));
    }
  }

  /** Run the unit on this machine until `replicas` copies agree (like BOINC's quorum), then return the agreed result. */
  async agreedResult(jobId, u) {
    const need = this.replicas;
    const maxRuns = need + 2;
    const groups = [];
    const expectedCanary = this.bundle.manifest.canary.sha256;
    for (let r = 1; r <= maxRuns; r += 1) {
      const res = await this.replica(u, r);
      const check = validateResult(res, { expectedCanary });
      if (!check.ok) {
        this.log(`${u.name} copy ${r} rejected: ${check.reason}`);
        continue;
      }
      let placed = false;
      for (const g of groups) {
        const cmp = compareResults(g[0], res, { expectedCanary });
        if (cmp.ok) {
          g.push(res);
          placed = true;
          break;
        }
        this.log(`${u.name} copy ${r} disagrees with copy ${g.length ? "1" : "?"}: ${cmp.reason}`);
      }
      if (!placed) groups.push([res]);
      const winner = groups.find((g) => g.length >= need);
      if (winner) return winner[0];
    }
    throw new RunnerError(1, `Work unit ${u.name}: ${need} copies could not be made to agree after ${maxRuns} tries`);
  }

  async replica(u, r) {
    const wd = this.p.workDir(u.name, r);
    const out = join(wd, "out");
    const forecastPath = join(out, "forecast.tar");
    const summaryPath = join(out, "summary.json");
    if (existsSync(forecastPath) && existsSync(summaryPath)) return { tarPath: forecastPath, summaryPath, forecastPath };
    await runUnit({
      unit: u.doc,
      bundleDir: this.bundleDir,
      workDir: join(wd, "work"),
      outDir: out,
      progressFile: join(wd, "fraction_done.txt"),
      onStep: () => {
        if (this.stopping) throw new StopError();
      },
    });
    const res = { tarPath: forecastPath, summaryPath, forecastPath };
    this.hooks.afterReplica?.({ unit: u.name, replica: r, ...res });
    return res;
  }

  // ── backend: BOINC ──────────────────────────────────────────────────────────
  async watchBoinc(b, units) {
    if (!b.workCreated) {
      createWork(this.stateDir, units, { mode: this.workMode, ...(this.run ? { run: this.run } : {}), minQuorum: this.replicas, targetNresults: this.replicas });
      b.workCreated = true;
      this.save(b);
      this.log(`asked BOINC for ${units.length} work units`);
      if (this.workMode === "dry-run") return;
    }
    let lastDone = -1;
    for (;;) {
      if (this.stopping) throw new StopError();
      const m = readJson(this.p.manifest(b.job.id), null);
      if (m?.status === "done" || m?.status === "failed") return;
      const done = m?.done ?? 0;
      if (done !== lastDone && done > 0) {
        lastDone = done;
        await this.progress(b, Math.floor((90 * done) / units.length));
      }
      await this.sleep(this.pollMs);
    }
  }

  // ── running ─────────────────────────────────────────────────────────────────
  stop() {
    this.stopping = true;
    this.wake?.();
  }

  async runForever({ once = false } = {}) {
    while (!this.stopping) {
      let worked = false;
      try {
        worked = await this.tick();
      } catch (e) {
        this.log(`could not reach the hub: ${this.scrub(e instanceof Error ? e.message : e)}`);
      }
      if (once && !worked) return;
      if (!worked && !this.stopping) await this.sleep(this.pollMs);
    }
  }
}

export function configFromEnv(env = process.env) {
  return {
    hubUrl: env.HUB_URL,
    token: env.FED_TOKEN,
    backend: env.BACKEND ?? "local",
    stateDir: env.STATE_DIR ?? "state",
    publishDir: env.PUBLISH_DIR,
    publishUrlBase: env.PUBLISH_URL_BASE,
    bundleDir: env.BUNDLE_DIR,
    replicas: env.REPLICAS ? Number(env.REPLICAS) : undefined,
    membersPerUnit: env.MEMBERS_PER_UNIT ? Number(env.MEMBERS_PER_UNIT) : undefined,
    pollMs: env.POLL_SECONDS ? Number(env.POLL_SECONDS) * 1000 : undefined,
  };
}

async function main() {
  let bridge;
  try {
    bridge = new Bridge(configFromEnv());
  } catch (e) {
    console.error(`Cannot start: ${e.message}`);
    process.exit(2);
  }
  if (process.env.BRIDGE_TEST_KILL_AFTER_UNITS) {
    // test hook: really kill this process (SIGKILL) after N confirmed units, to prove a restart resumes
    let n = 0;
    const after = Number(process.env.BRIDGE_TEST_KILL_AFTER_UNITS);
    bridge.hooks.onUnitDone = () => {
      n += 1;
      if (n >= after) process.kill(process.pid, "SIGKILL");
    };
  }
  const bye = () => {
    bridge.log("shutting down");
    bridge.stop();
  };
  process.on("SIGINT", bye);
  process.on("SIGTERM", bye);
  bridge.log(`bridge started: ${bridge.backend} backend, hub ${bridge.hubUrl}`);
  await bridge.runForever({ once: process.env.ONCE === "1" });
  bridge.log("bridge stopped");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
