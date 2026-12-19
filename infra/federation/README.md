# Compute layer: forecasts for federated hubs

This folder is the **middle and bottom layers** of the CREDIT-BOINC picture (the website is the top layer). Read
[docs/COMPUTE.md](../../docs/COMPUTE.md) first.

| Folder | What it is |
|---|---|
| `bundle/` | the frozen model bundle format, its loader, and a **stand-in test model** (not weather physics) |
| `runner/` | runs one work unit: canary test, checkpoint after every step, `forecast.tar` + `summary.json` |
| `server/` | work generator, validator, assimilator and ensemble aggregator (BOINC `script_validator` / `script_assimilator` compatible) |
| `bridge/` | polls a hub for jobs and reports back; `local` backend (one machine) or `boinc` backend |
| `boinc/` | BOINC project snippets: `project.xml`, `config.xml`, templates, `job.xml`, validator/assimilator wrappers |
| `volunteer/` | the container image, the wrapper script, the Linux installer and a plain-language README for volunteers |
| `lib/`, `testkit/`, `test/` | shared helpers, a mock hub, and the tests |

Run the tests (Node 20 or newer, nothing to install): `cd infra/federation && npm test`
