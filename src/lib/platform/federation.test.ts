import assert from "node:assert/strict";
import { test } from "node:test";
import { canMove, checkBbox, checkSummary, cleanHubUrl, cleanResultUrl, parseHubDocument } from "./federation.ts";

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
