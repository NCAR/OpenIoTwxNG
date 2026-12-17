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

## What is not built here

* The BOINC project server (scheduler, work generator, validator, assimilator), and the CREDIT bundle. A project operator sets those up and
  writes a small bridge that does the polling above and turns each job into BOINC work units.
* Sharing station *readings* between hubs (only the public station list is shared). Showing linked hubs' stations on the main map.
* Putting a finished forecast into GDEX: the summary and download address are stored so that step can use them.

## Where it is

`migrations/0015_federation.sql`, `src/lib/platform/federation.ts` (rules), `federation.server.ts` (data), `federation-api.ts` (server
functions), `src/routes/api/federation.*.ts` (the public and project endpoints), `src/routes/federation.tsx`.
Checked by `npm run smoke:federation` and `federation.test.ts`.
