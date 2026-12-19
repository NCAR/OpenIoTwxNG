import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canMove, checkJob, checkSummary, cleanResultUrl } from "../lib/contract.mjs";

const GOOD = { members: 10, leadHours: 168, variables: ["t2m", "u10"], stats: { t2m: { min: -3, max: 31, mean: 14 } }, sha256: "a".repeat(64), notes: "x" };

describe("the summary rules of the site", () => {
  it("accepts a good summary and keeps its fields", () => {
    const r = checkSummary(GOOD);
    assert.equal(r.ok, true);
    assert.equal(r.summary.members, 10);
    assert.equal(r.summary.sha256, "a".repeat(64));
  });
  it("refuses what the site refuses", () => {
    const bad = (over) => assert.equal(checkSummary({ ...GOOD, ...over }).ok, false, JSON.stringify(over));
    bad({ members: 0 });
    bad({ members: 51 });
    bad({ members: 2.5 });
    bad({ leadHours: 5 });
    bad({ leadHours: 385 });
    bad({ variables: [] });
    bad({ variables: ["T2M"] });
    bad({ variables: Array.from({ length: 41 }, (_, i) => `v${i}`) });
    bad({ stats: { t2m: { min: 5, max: 1, mean: 3 } } });
    bad({ stats: { t2m: { min: 1, max: 5, mean: 9 } } });
    bad({ stats: { nope: { min: 1, max: 5, mean: 3 } } });
    bad({ sha256: "xyz" });
    assert.equal(checkSummary(undefined).ok, false);
  });
  it("allows no sha256 and no stats", () => {
    assert.equal(checkSummary({ members: 1, leadHours: 6, variables: ["a"] }).ok, true);
  });
});

describe("result links and statuses", () => {
  it("only plain https links", () => {
    assert.ok(cleanResultUrl("https://files.example.org/a.tar"));
    assert.equal(cleanResultUrl("http://files.example.org/a.tar"), null);
    assert.equal(cleanResultUrl("https://user:pw@files.example.org/a.tar"), null);
    assert.equal(cleanResultUrl("javascript:alert(1)"), null);
    assert.equal(cleanResultUrl("https://x.org/" + "a".repeat(500)), null);
  });
  it("a job only moves forward; running to running is refused, as on the site", () => {
    assert.equal(canMove("claimed", "running"), true);
    assert.equal(canMove("claimed", "done"), false);
    assert.equal(canMove("claimed", "validating"), false);
    assert.equal(canMove("running", "running"), false);
    assert.equal(canMove("running", "validating"), true);
    assert.equal(canMove("running", "done"), true);
    assert.equal(canMove("validating", "running"), false);
    assert.equal(canMove("done", "failed"), false);
    assert.equal(canMove("failed", "running"), false);
  });
});

describe("the job the hub hands out", () => {
  const job = { id: "11111111-1111-1111-1111-111111111111", hub: "https://h", model: "credit", region: { name: "A", west: -109, south: 37, east: -102, north: 41 }, initTime: "2026-12-18T00:00:00Z", leadHours: 48, members: 5 };
  it("is read and cleaned", () => {
    const r = checkJob(job);
    assert.equal(r.ok, true);
    assert.equal(r.job.initTime, "2026-12-18T00:00:00.000Z");
  });
  it("is refused when something is off", () => {
    for (const over of [{ id: "nope" }, { leadHours: 7 }, { leadHours: 0 }, { members: 0 }, { initTime: "never" }, { region: { west: 5, east: 1, south: 0, north: 1 } }]) {
      assert.equal(checkJob({ ...job, ...over }).ok, false, JSON.stringify(over));
    }
  });
});
