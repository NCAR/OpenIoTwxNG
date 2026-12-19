# Compute layer: CREDIT-BOINC forecasts for federated hubs

This page explains the **middle and bottom layers** of the CREDIT-BOINC picture. The top layer (community hubs, linked stations, the
forecast request form and the job API) is described in [FEDERATION.md](FEDERATION.md). The code for the layers described here is in
[`infra/federation/`](../infra/federation/).

## The three layers

```
  Community hubs (this website, and others)         docs/FEDERATION.md
        |  a person asks for a regional forecast: "request / use forecasts"
        v
  Compute project (CREDIT-BOINC)                    infra/federation/{bridge,server,boinc}
     bridge ──> work generator ──> BOINC scheduler ──> ... validator ──> assimilator ──> aggregator
        |                                                                  (cbp-workgen / validator / assimilator / aggregator)
        v  ensemble forecast cut to the box + summary.json  ("GDEX-ready data")
  Volunteer computers                               infra/federation/{runner,volunteer}
     BOINC client + rootless Podman container: pull work units (initial time x members), run inference only,
     checkpoint after every step, canary test first, upload forecast.tar + summary.json
```

"HPC trains models -> frozen bundles. Volunteers run inference only. Results are validated and assembled for communities."
That sentence of the picture is how the code is split:

| Picture | Code | What it does |
|---|---|---|
| Frozen bundles | `bundle/` | a folder with `bundle.json`, the weights, and an entrypoint; every file is checked against its hash before use |
| Volunteer node, canary validation, checkpoint/restart | `runner/credit-runner.mjs` | one work unit = one initial time x a few members, for a tile; known-answer test first; checkpoint after every step |
| `cbp-workgen` | `server/workgen.mjs` | splits a job into work units and asks BOINC to create them (`bin/create_work`, two copies each) |
| `validator` | `server/validator.mjs` | BOINC `script_validator`: is a result believable, do two copies agree |
| `assimilator` | `server/assimilator.mjs` | BOINC `script_assimilator`: files validated results, combines and publishes when the last arrives |
| `aggregator` | `server/aggregator.mjs` | ensemble mean/spread/min/max per variable and step, regional crop, and the summary the site checks |
| the arrow to the hubs | `bridge/bridge.mjs` | polls the hub for jobs and reports back, as FEDERATION.md describes |
| Podman, docker_wrapper | `volunteer/`, `boinc/app/job.xml` | the container image and the wrapper that starts it |

## What a forecast job goes through

1. A signed-in person asks a project for a forecast on the hub (a map box up to 20 degrees, 1 to 10 days, 1 to 50 variations).
2. The **bridge** takes the job (`GET /api/federation/jobs/next`), reports `running`, and checks that the box lies inside the model's area.
3. The **work generator** makes work units: the job's box plus a small margin (a "tile"), the initial time, and 5 members per unit.
4. **Volunteers** (or, in the pilot, this machine) run each unit **twice**. Each copy runs the known-answer test, then the model step by
   step, saving a checkpoint after every step, and writes `forecast.tar` and `summary.json`.
5. The **validator** checks each copy (hashes, sizes, plausible numbers, the stats match the data, the known-answer test passed) and checks
   that the two copies agree within a small tolerance. A copy that is wrong is thrown away and another is run.
6. The **assimilator** files each agreed unit. When the last one arrives the **aggregator** combines all members into the product
   (`mean`, `spread`, `min`, `max` for each variable and step, cut to the exact box, plus every member's fields) and makes `summary.json`.
7. The bridge reports `validating`, then `done` with the summary and the download address (`PUBLISH_URL_BASE/<job>/forecast.tar`).
   If anything fails, it reports `failed` with a short plain reason.

The forecast file is `forecast.tar` (plain ustar; any tar program opens it): `meta.json`, `products/<variable>/{mean,spread,min,max}.f32`
and `members/mNN/<variable>.f32`. Numbers are 32-bit little-endian floats laid out `[step][row from south][column from west]`.
Variables of the stand-in bundle: `t2m` (K), `u10`, `v10` (m/s), `msl` (Pa).

## Run the single-machine pilot

You need Node 20 or newer, a project token from the hub (Federation page: register a project, copy the `fedp_` token **once**), and a place on
the web that can serve a folder over https.

```bash
cd infra/federation
export HUB_URL=https://openiotwx.k8s.ucar.edu
export FED_TOKEN=fedp_...                         # the project token; never log or commit it
export PUBLISH_URL_BASE=https://files.example.org/forecasts
export PUBLISH_DIR=/var/www/forecasts            # serve this folder at PUBLISH_URL_BASE
export STATE_DIR=/var/lib/openiotwx-compute
node bridge/bridge.mjs                           # leave it running; ONCE=1 stops when there is nothing to do
```

The bridge keeps everything under `STATE_DIR`. Stop it any time (Ctrl+C, or kill it): on the next start it resumes the unfinished job, and
a computation killed in the middle of a step carries on from its last checkpoint with byte-identical results.
`REPLICAS` (default 2) is how many agreeing copies each unit needs; `MEMBERS_PER_UNIT` (default 5).
With the **stand-in bundle** the forecasts are **not real weather**: every forecast's notes say so.

## Run a real BOINC project

This is the same pipeline with BOINC doing the scheduling. **Not run here** (see "What was and was not verified").

1. Install the BOINC server (the `boinc/server_release` image or a package), `make_project`, and Node 20+ on the project server.
2. Copy `infra/federation/` to `~/projects/<name>/federation/` and the `boinc/*.sh` wrappers to `bin/`.
3. Add `boinc/project.xml.snippet` to `project.xml`, run `bin/xadd`; copy `boinc/templates/*` to `templates/`.
4. Add the two daemons from `boinc/config.xml.snippet` to `config.xml`.
5. Build the app version (`apps/credit_tile/<version>/<platform>/`) from `boinc/app/job.xml`, the wrapper binary your BOINC version provides,
   and `volunteer/run_container.sh`; for Podman, see the BOINC documentation of `docker_wrapper` for your version. `bin/update_versions`, `bin/start`.
6. Run the bridge on the same machine with `BACKEND=boinc`, the same `STATE_DIR` as the wrapper scripts (`STATE_DIR` env), and `PUBLISH_DIR`.
   It calls `bin/create_work` for each unit (`BOINC_PROJECT_BIN` sets the `bin` folder) and watches the assimilator's manifests.
7. Tell volunteers to run `volunteer/install-linux.sh <project address> <their account key>`.

Names that matter: the app is `credit_tile`; work units are `oiw_<12 hex of the job>_<NNN>`; each has two input files (`unit.json`,
`bundle-ref.json`) and two output files (`forecast.tar`, `summary.json`).

## Dropping in a real CREDIT bundle

NCAR's CREDIT models are trained on HPC and frozen. To use one, a steward makes a bundle folder with the **same contract** as the stand-in:

```
credit-v1/
  bundle.json     id, model, version, variables[], grid{west,south,east,north,resolutionDeg}, stepHours, entrypoint,
                  weights, weightsSha256, entrypointSha256, canary{seed, sha256}
  weights.<ext>   the frozen checkpoint (any file; it is only hashed and handed to the entrypoint as a Buffer)
  model.mjs       the entrypoint: export default createModel({ weights, bundle }) -> { init, step, saveState?, loadState? }
```

- `init({ grid, initTime, member })` returns the starting state and `step({ state, grid, initTime, member, leadStep })` advances it by
  `stepHours`; both may be async. The state is an object of named `Float64Array`s, one value per grid cell (`grid.n` cells, row by row, with
  `grid.lons`, `grid.lats` and the cells' positions in the whole model grid `grid.iIdx`, `grid.jIdx`). Models with other state (a previous
  time level, a hidden tensor) provide `saveState(state) -> Buffer` and `loadState(Buffer) -> state`, which is how checkpoints work for them.
- The entrypoint has to bring the real model to Node. The usual ways: export the network to **ONNX** and ship `onnxruntime-node` inside the
  bundle folder, or start the existing **Python** CREDIT code as a child process and talk to it over stdin/stdout. A bundle must be
  self-contained (its own files and Node built-ins only), because it is copied into the volunteer image.
- Run `node bundle/make-standin.mjs`-style tooling on it (`finalizeBundle(dir)` in `bundle/make-standin.mjs`) to fill in the three hashes;
  the **canary** is the hash of a tiny fixed forecast (a 4x4 patch, member = `canary.seed`, two steps from 2000-01-01) so the steward must run
  the real model once to record it. Machines whose floating-point results differ in the last digit still agree, because the runner rounds every
  value to two decimals before storing it.
- Build the volunteer image with `--build-arg BUNDLE_DIR=bundle/credit-v1`, and run the bridge with `BUNDLE_DIR=.../credit-v1`.
  Set `VALIDATOR_BUNDLE_DIR` for the validator wrappers so it can check each volunteer's canary against the bundle.
- Variables must be named `a-z0-9_` (the site's rule), the grid regular latitude-longitude, and `stepHours` a divisor of 24.

If the real model's grid, variables or step differ from the stand-in's, nothing else changes: the runner, validator and aggregator read them
from `bundle.json`. Units for the `meta.json` of the product are known for `t2m`, `u10`, `v10`, `msl`; other names get an empty unit
(`UNITS` in `server/aggregator.mjs`), and the validator's plausibility ranges (`RANGE` in `server/validator.mjs`) should get entries for them.

## What was and was not verified

**Verified by tests that ran here** (`cd infra/federation && npm test`, Node 20, Windows):

- the site's summary rules, https link rule and forward-only status rule, re-implemented and pinned
- the tar writer and reader (including: the system `tar` program lists our archives)
- bundle loading: hashes, tampered weights or entrypoint, path tricks, wrong bundle for a unit, rebuild reproduces the committed bundle
- the runner: deterministic output; the same cell has the same value in any tile; **a real process killed with SIGKILL mid-run resumes
  from its checkpoint and gives a byte-identical result**; canary failure, tampered bundle, region outside the model, bad unit
- the work generator (units, tile margin, dry-run BOINC commands), the aggregator (mean/spread/min/max checked by hand against member files,
  the crop, the summary accepted by the site's rules), the validator (many kinds of damaged or forged result; two copies agree, agree
  within tolerance, or do not), the assimilator (progress manifest, publish, failure, repeated delivery)
- the bridge against a **mock hub that enforces the documented contract**: a job from request to `done`; two agreeing copies of every unit;
  discarded bad copies; copies that disagree; no agreement means failed; canary failure; region outside the area; a job the bridge cannot read;
  a hub that answers 500 and recovers; a hub that disappears in the middle of a job; **the bridge process killed for real between units and in the
  middle of a unit, then restarted, giving a byte-identical published forecast**; clean shutdown in the loop; the token never appears in output;
  the BOINC backend, with the test playing the part of BOINC
- shell scripts are syntax-checked with `bash -n`

**Not verified (could not be run here):**

- a real **BOINC server** (scheduler, `create_work`, `script_validator`, `script_assimilator`) and a real **BOINC client**. The command lines and
  argument conventions of the wrappers (`boinc/*.sh`, `config.xml`, templates, `job.xml`) were written from the BOINC documentation as understood,
  and the exact flags (for example for `stage_file`, and the app-version layout for the docker wrapper) may need adjusting for your BOINC version
- **Podman** (rootless) and the Containerfile: not built or run; `volunteer/install-linux.sh` was syntax-checked only, not run
- **real CREDIT weights**: only the stand-in model exists. Its numbers are made up and its notes say so
- **real volunteers**: no computers other than this one, so cross-machine floating-point agreement is argued (values are rounded to two
  decimals and compared with a tolerance) and not measured
- the **live hub on CIRRUS**: the bridge was tested against the mock hub and, from the site's repository, against the site's own job rules
  (`npm run smoke:compute` runs the real bridge, the stand-in model and the site's real claim/report functions on one machine, including
  progress updates and packaging the result for GDEX). It has not been pointed at the deployed site with a real project token
- the SIGTERM/SIGINT handlers (the test for them runs only on Linux and macOS)
- load, long runs, and the 384-hour / 50-member extremes
