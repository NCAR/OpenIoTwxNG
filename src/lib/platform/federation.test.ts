import assert from "node:assert/strict";
import { test } from "node:test";
import { buildForecastManifest, canMove, checkBbox, checkSummary, cleanHubUrl, cleanResultUrl, cleanValues, parseHubDocument, parsePeerSeries } from "./federation.ts";

test("regions: a sane box passes, nonsense and oversized boxes are refused in plain words", () => {
  assert.deepEqual(checkBbox({ west: -109.05, south: 37, east: -102.04, north: 41 }), { ok: true, bbox: { west: -109.05, south: 37, east: -102.04, north: 41 } });
  assert.equal(checkBbox({ west: 10, south: 0, east: 5, north: 1 }).ok, false);
  assert.equal(checkBbox({ west: -200, south: 0, east: 5, north: 1 }).ok, false);
  assert.equal(checkBbox({ west: 0, south: 0, east: 40, north: 1 }).ok, false);
  assert.equal(checkBbox({ west: "0", south: 0, east: 1, north: 1 }).ok, false);
  assert.equal(checkBbox(null).ok, false);
});

test("hub addresses: https only, no login, host only", () => {
  assert.equal(cleanHubUrl("example.org/some/path?x=1"), "https://example.org");
  assert.equal(cleanHubUrl("http://example.org"), null);
  assert.equal(cleanHubUrl("https://user:pw@example.org"), null);
  assert.equal(cleanHubUrl("https://localhost"), null);
  assert.equal(cleanHubUrl("http://localhost:8080", true), "http://localhost:8080");
});

test("a peer's document is read strictly and its station links are rebuilt from its own origin", () => {
  const doc = parseHubDocument(
    { protocol: "openiotwx-federation/1", name: "Colorado hub", region: "CO", stations: [
      { name: "Boulder", slug: "boulder-1", lat: 40, lon: -105.2, lastSeen: "2026-01-01T00:00:00Z", url: "https://evil.example/phish" },
      { name: "Bad slug", slug: "../x", lat: 1, lon: 1 },
      { name: "Bad lat", slug: "ok", lat: 95, lon: 1 },
    ] },
    "https://hub.example.org",
  )!;
  assert.equal(doc.stations.length, 1);
  assert.equal(doc.stations[0].url, "https://hub.example.org/stations/boulder-1");
  assert.equal(parseHubDocument({ protocol: "other", name: "x", stations: [] }, "https://a.org"), null);
  assert.equal(parseHubDocument("nope", "https://a.org"), null);
});

test("job states only move forward", () => {
  assert.equal(canMove("claimed", "running"), true);
  assert.equal(canMove("running", "done"), true);
  assert.equal(canMove("running", "running"), true, "a progress update");
  assert.equal(canMove("claimed", "claimed"), false);
  assert.equal(canMove("done", "running"), false);
  assert.equal(canMove("queued", "running"), false);
  assert.equal(canMove("failed", "done"), false);
});

test("a result summary must be exactly what it claims to be", () => {
  const good = { members: 10, leadHours: 168, variables: ["t2m", "u10"], stats: { t2m: { min: -3, max: 31, mean: 14 } }, sha256: "a".repeat(64), notes: "ok" };
  assert.equal(checkSummary(good).ok, true);
  assert.equal(checkSummary({ ...good, members: 0 }).ok, false);
  assert.equal(checkSummary({ ...good, variables: [] }).ok, false);
  assert.equal(checkSummary({ ...good, stats: { zzz: { min: 0, max: 1, mean: 0.5 } } }).ok, false);
  assert.equal(checkSummary({ ...good, stats: { t2m: { min: 5, max: 1, mean: 3 } } }).ok, false);
  assert.equal(checkSummary({ ...good, sha256: "xyz" }).ok, false);
  assert.equal(cleanResultUrl("https://files.example.org/f.tar"), "https://files.example.org/f.tar");
  assert.equal(cleanResultUrl("http://files.example.org/f.tar"), null);
  assert.equal(cleanResultUrl("javascript:alert(1)"), null);
});

test("shared readings: only a few clean numbers per station", () => {
  assert.deepEqual(cleanValues({ t2m: 14.23456, "bad key!": 1, rh: "70", wind: Infinity, p: 1013 }), { t2m: 14.235, p: 1013 });
  assert.deepEqual(cleanValues(null), {});
  assert.deepEqual(cleanValues([1, 2]), {});
  assert.equal(Object.keys(cleanValues(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`m${i}`, i])))).length, 12);
  const doc = parseHubDocument({ protocol: "openiotwx-federation/1", name: "H", stations: [{ name: "A", slug: "a", lat: 1, lon: 2, values: { t2m: 3, junk: "x" } }, { name: "B", slug: "b", lat: 1, lon: 2 }] }, "https://h.org")!;
  assert.deepEqual(doc.stations[0].values, { t2m: 3 });
  assert.deepEqual(doc.stations[1].values, {});
});

test("a linked hub's series is read strictly", () => {
  const good = { protocol: "openiotwx-federation/1", station: "Boulder", metric: "t2m", range: "24h", points: [{ t: "2026-01-01T00:00:00Z", avg: 1, min: 0, max: 2 }, { t: "bad", avg: 1, min: 0, max: 2 }, { t: "2026-01-01T01:00:00Z", avg: "x", min: 0, max: 2 }] };
  const s = parsePeerSeries(good)!;
  assert.equal(s.points.length, 1, "bad points are dropped");
  assert.equal(parsePeerSeries({ ...good, range: "1y" }), null, "only the short ranges");
  assert.equal(parsePeerSeries({ ...good, metric: "../x" }), null);
  assert.equal(parsePeerSeries({ ...good, protocol: "x" }), null);
  const many = { ...good, points: Array.from({ length: 900 }, (_, i) => ({ t: new Date(1.7e12 + i * 6e4).toISOString(), avg: i, min: i, max: i })) };
  assert.equal(parsePeerSeries(many)!.points.length, 400);
});

test("a forecast package needs a finished, verifiable forecast", () => {
  const base = {
    jobId: "12345678-aaaa-bbbb-cccc-1234567890ab",
    project: { name: "CREDIT Colorado", url: "https://boinc.example.org" },
    hub: { name: "OpenIoTwx", url: "https://hub.example.org" },
    regionName: "Colorado",
    bbox: { west: -109, south: 37, east: -102, north: 41 },
    initTime: "2026-12-18T06:00:00.000Z",
    leadHours: 168,
    members: 10,
    summary: { members: 10, leadHours: 168, variables: ["t2m", "u10"], stats: { t2m: { min: -3, mean: 14, max: 31 } }, sha256: "a".repeat(64), notes: "validated" },
    resultUrl: "https://files.example.org/forecast.tar",
    license: "CC BY 4.0",
    institution: "NCAR",
    contact: { name: "Steward", email: "s@example.org" },
    now: new Date("2026-12-19T00:00:00Z"),
  };
  const ok = buildForecastManifest(base);
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.manifest.protocol, "openiotwx-forecast-package/1");
    assert.equal(ok.manifest.validTo, "2026-12-25T06:00:00.000Z");
    assert.equal(ok.manifest.files[0].sha256, "a".repeat(64));
    assert.deepEqual(ok.manifest.variables[1], { name: "u10", min: null, mean: null, max: null });
    assert.equal(ok.manifest.id, "credit-2026121806-12345678");
    assert.match(ok.manifest.description, /Model output, not observations/);
  }
  assert.equal(buildForecastManifest({ ...base, resultUrl: "http://x.org/f" }).ok, false);
  assert.equal(buildForecastManifest({ ...base, summary: { ...base.summary, sha256: null } }).ok, false);
  assert.equal(buildForecastManifest({ ...base, summary: null }).ok, false);
  assert.equal(buildForecastManifest({ ...base, initTime: "nope" }).ok, false);
});
