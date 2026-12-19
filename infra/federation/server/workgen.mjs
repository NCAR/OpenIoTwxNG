/**
 * Work generator: turns one hub job into work units (one initial time x a few members, for the job's tile), writes each unit's
 * input files, and asks BOINC to create the work (or, with mode "dry-run", only reports what it would run).
 *
 * Input files per unit: unit.json (the slice: region, time, members) and bundle-ref.json (which bundle it needs, by id, version and
 * weights hash). The bundle itself is not sent per unit: it is part of the app version volunteers already have.
 */
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeJson } from "../lib/fsx.mjs";
import { paths, unitName } from "../lib/state.mjs";
import { buildGrid, tileRegion } from "../runner/core.mjs";
import { bundleRef } from "../bundle/loader.mjs";

export const DEFAULTS = { membersPerUnit: 5, halo: 2, replicas: 2 };

/**
 * job: { id, region:{west,south,east,north,name}, initTime, leadHours, members } (as the hub hands it out)
 * bundle: a loaded bundle ({ manifest, ... })
 * Throws RegionError when the job's box is outside the model's area.
 */
export function splitJob(job, bundle, { membersPerUnit = DEFAULTS.membersPerUnit, halo = DEFAULTS.halo } = {}) {
  const manifest = bundle.manifest;
  if (job.leadHours % manifest.stepHours !== 0) throw new Error(`leadHours ${job.leadHours} is not a multiple of the model's ${manifest.stepHours}-hour step`);
  buildGrid(manifest, job.region); // the box itself must fit the model's area and hold a grid point
  const tile = tileRegion(manifest, job.region, halo);
  const units = [];
  const all = Array.from({ length: job.members }, (_, i) => i + 1);
  for (let i = 0; i < all.length; i += membersPerUnit) {
    const index = units.length + 1;
    const name = unitName(job.id, index);
    units.push({
      name,
      index,
      doc: {
        format: "openiotwx-credit-unit/1",
        job: job.id,
        unit: name,
        initTime: new Date(job.initTime).toISOString(),
        leadHours: job.leadHours,
        region: tile,
        members: all.slice(i, i + membersPerUnit),
        bundle: bundleRef(bundle),
      },
    });
  }
  return { tile, units };
}

/** Write the job's record and every unit's input files under STATE_DIR. Returns the unit list. */
export function writeJobFiles(stateDir, job, bundle, opts = {}) {
  const p = paths(stateDir);
  const { tile, units } = splitJob(job, bundle, opts);
  writeJson(p.jobFile(job.id), {
    format: "openiotwx-credit-job/1",
    job: { id: job.id, hub: job.hub ?? "", region: job.region, initTime: new Date(job.initTime).toISOString(), leadHours: job.leadHours, members: job.members },
    tile,
    bundle: bundleRef(bundle),
    standin: Boolean(bundle.manifest.standin),
    includeMembers: opts.includeMembers !== false,
    units: units.map((u) => u.name),
  });
  for (const u of units) {
    writeJson(join(p.inputDir(u.name), "unit.json"), u.doc);
    writeJson(join(p.inputDir(u.name), "bundle-ref.json"), u.doc.bundle);
    writeJson(p.unitIndex(u.name), { job: job.id, unit: u.name, index: u.index });
  }
  return units;
}

/**
 * Ask BOINC to create one work unit per unit: stage the input files, then bin/create_work with two copies required to agree.
 * mode "dry-run" returns the commands without running them. `run(cmd, args)` can be replaced (tests do).
 */
export function createWork(stateDir, units, opts = {}) {
  const o = {
    mode: "exec",
    binDir: process.env.BOINC_PROJECT_BIN ?? "bin",
    appName: "credit_tile",
    wuTemplate: "templates/credit_tile_in",
    resultTemplate: "templates/credit_tile_out",
    minQuorum: DEFAULTS.replicas,
    targetNresults: DEFAULTS.replicas,
    delayBoundSeconds: 7 * 86400,
    run: (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"] }),
    ...opts,
  };
  const p = paths(stateDir);
  const commands = [];
  for (const u of units) {
    const files = [join(p.inputDir(u.name), "unit.json"), join(p.inputDir(u.name), "bundle-ref.json")];
    const physical = ["unit.json", "bundle-ref.json"].map((f) => `${u.name}_${f}`);
    files.forEach((f, i) => commands.push([join(o.binDir, "stage_file"), ["--copy", "--name", physical[i], f]]));
    commands.push([
      join(o.binDir, "create_work"),
      [
        "--appname", o.appName,
        "--wu_name", u.name,
        "--wu_template", o.wuTemplate,
        "--result_template", o.resultTemplate,
        "--min_quorum", String(o.minQuorum),
        "--target_nresults", String(o.targetNresults),
        "--delay_bound", String(o.delayBoundSeconds),
        ...physical,
      ],
    ]);
  }
  if (o.mode !== "dry-run") for (const [cmd, args] of commands) o.run(cmd, args);
  return commands;
}

// Command line: node server/workgen.mjs <job.json from the hub> <bundle dir> [--dry-run]   (state under $STATE_DIR)
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { readFileSync } = await import("node:fs");
  const { loadBundle } = await import("../bundle/loader.mjs");
  const [jobFile, bundleDir, flag] = process.argv.slice(2);
  if (!jobFile || !bundleDir) {
    console.error("Usage: node server/workgen.mjs <job.json> <bundle dir> [--dry-run]   (STATE_DIR sets where files go)");
    process.exit(2);
  }
  const stateDir = process.env.STATE_DIR ?? "state";
  const job = JSON.parse(readFileSync(jobFile, "utf8"));
  const units = writeJobFiles(stateDir, job, loadBundle(bundleDir));
  const cmds = createWork(stateDir, units, { mode: flag === "--dry-run" ? "dry-run" : "exec" });
  console.log(`${units.length} work units${flag === "--dry-run" ? " (dry run)" : ""}`);
  if (flag === "--dry-run") for (const [c, a] of cmds) console.log(c, a.join(" "));
}
