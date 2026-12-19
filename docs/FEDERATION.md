# Federation: linked hubs and shared compute

The picture: independent **community hubs** on top, independent **compute projects** (CREDIT forecasts on BOINC) in the middle, and
**volunteers' computers** at the bottom. This site is a hub. It owns the top layer and the contract with the middle one. It does **not** run a
BOINC server and does not run forecasts; a compute project does that elsewhere and talks to this site over the small API below.

Page: `/federation` (linked in the footer).

## 1. Linked hubs

`GET /api/federation/hub` is open to anyone and returns what this hub already shows publicly:

```json
{ "protocol": "openiotwx-federation/1", "name": "…", "region": "…", "url": "https://…",
  "stations": [ { "name": "…", "slug": "…", "lat": 40.0, "lon": -105.2, "lastSeen": "2026-…Z" } ] }
```

Only public, active stations with a position are listed (at most 500). Set `HUB_NAME` and `HUB_REGION` to name this hub. An administrator links
another hub by its address on the Federation page. The site then reads that hub's document (about once an hour), keeps the stations, and
lists them with a link back to where each lives.

What keeps this safe: https only (the same SSRF guard as the CHORDS importer: no private addresses, redirects re-checked, size and time capped);
the peer's document is parsed strictly; **every station link is rebuilt** from the peer's own address and the station's slug, never taken from
the document; a hub that cannot be read when it is linked is not kept; nothing private crosses, because only the public list is ever served.

## 2. Compute projects and forecast jobs

An administrator registers a project (name, kind, server address). The site shows a token **once**; only its hash is stored. A signed-in person
asks a project for a regional forecast: a box on the map (at most 20° each way), 1–10 days ahead, 1–50 variations. Each person can have three
requests active at a time. The forecast starts from the latest 6-hourly time.

The project's own server polls this site with `Authorization: Bearer fedp_…`:

```bash
# take the next job (204 when nothing is waiting; the job becomes "claimed" in the same step)
curl -H "authorization: Bearer $TOKEN" https://HUB/api/federation/jobs/next
# {"id":"…","hub":"https://HUB","model":"credit","region":{"name":"…","west":…,"south":…,"east":…,"north":…},
#  "initTime":"…","leadHours":168,"members":10}

# report progress
curl -H "authorization: Bearer $TOKEN" -d '{"status":"running","progress":40}' https://HUB/api/federation/jobs/ID
curl -H "authorization: Bearer $TOKEN" -d '{"status":"validating"}'            https://HUB/api/federation/jobs/ID

# finish: a small summary (the summary.json of the picture) and where the forecast can be downloaded
curl -H "authorization: Bearer $TOKEN" https://HUB/api/federation/jobs/ID -d '{
  "status":"done","resultUrl":"https://files.example.org/forecast.tar",
  "summary":{"members":10,"leadHours":168,"variables":["t2m","u10"],
             "stats":{"t2m":{"min":-3,"max":31,"mean":14}},"sha256":"<64 hex>","notes":""}}'
# or {"status":"failed","error":"…"}
```

Rules the site enforces: a job only moves forward (`claimed → running → validating → done`, or `failed`); `done` needs a summary that passes
`checkSummary` (whole-number members and lead hours, 1–40 variable names, `min ≤ mean ≤ max`, a 64-hex `sha256` if given) and an https `resultUrl`;
bodies over 64 KB are refused; a paused project's token stops working at once, and a new token replaces the old one.

The site stores the summary and the download address, **not the forecast files**. Whether a result is trustworthy is the project's job (in BOINC, redundant
copies of each work unit are compared before a result is accepted); this site only checks the shape of what it is told.

## 3. Volunteers

A signed-in person lists a computer for a project and is shown the project's address to add in the BOINC program. Volunteers run a model that
was trained elsewhere; they do not train or change it. The list is a record for the people running the project, not a link to the BOINC
account.

## 3. Sharing readings between hubs

The hub document also carries, for each public station, the latest reading of every variable its owner shares with the network (at most 12;
a variable the owner withheld is never included; nothing older than a day). A linked hub keeps these with the station list. Each station
also has a short series, read live and never stored: `GET /api/federation/stations/<slug>/series?metric=t2m&range=24h` (public, active stations
only; ranges 6h, 24h, 7d; at most 400 points; a withheld variable answers 404). The other hub's answer is parsed as strictly as its station list.

Linked hubs' stations are drawn on the main map as their own layer ("Linked hubs", with a switch), and each opens a page on this site
(`/linked/<hub>/<station>`) with the shared readings and a chart read from its own hub. Station links always point to the hub that owns the station.

## 4. Forecasts for the research data archive (GDEX)

An administrator can package a finished forecast (Federation page, "Forecasts for GDEX"). The package is a manifest
(`openiotwx-forecast-package/1`): the model, region, start and end time, members, variables with their ranges, the download address and
checksum of the forecast file, the licence and contact from the GDEX settings, and who produced it. It is **model output, never mixed up with station
observations**. A forecast without an https download address or without a checksum is refused, because the archive could not verify it. After sending the
manifest through the archive's submission form, the administrator ticks "Sent".

## 5. The compute layer

The BOINC side is built in `infra/federation/` and described in [COMPUTE.md](COMPUTE.md): the frozen model-bundle format (with a stand-in
model for testing and a documented way to drop in a real CREDIT bundle), the runner for volunteers' computers (rootless container,
checkpoint/restart, canary check), the work generator, validator, assimilator and aggregator (ensemble mean/spread/min/max and the regional crop),
the bridge between this site and a project, the BOINC project files, and the volunteer installer. A single-machine pilot works without BOINC.

## What is still outside this repository

* A running BOINC server and real volunteers: the BOINC files were written from BOINC's documentation and could not be run where this was
  built (no BOINC, Podman or Docker). A steward will need to adjust them to their BOINC version. See COMPUTE.md, "What was and was not verified".
* The real CREDIT model weights. Only a stand-in model, whose numbers are made up, is included.
* Accounts are per hub on purpose (like Mastodon): there is no sign-in shared between hubs.

## Where it is

`migrations/0015_federation.sql`, `src/lib/platform/federation.ts` (rules), `federation.server.ts` (data), `federation-api.ts` (server
functions), `src/routes/api/federation.*.ts` (the public and project endpoints), `src/routes/federation.tsx`.
Checked by `npm run smoke:federation` and `federation.test.ts`.
