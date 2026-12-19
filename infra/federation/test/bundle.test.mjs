import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { BundleError, bundleRef, checkBundleRef, checkManifest, importModel, loadBundle } from "../bundle/loader.mjs";
import { buildStandin, standinWeights } from "../bundle/make-standin.mjs";
import { canaryHash } from "../runner/core.mjs";
import { STANDIN, cleanup, copyBundle, tmp } from "../testkit/fixtures.mjs";

const code = (fn) => {
  try {
    fn();
  } catch (e) {
    return e instanceof BundleError ? e.code : `other: ${e.message}`;
  }
  return "no error";
};

describe("model bundles", () => {
  it("the bundle that ships here matches all its hashes and its canary", async () => {
    const b = loadBundle(STANDIN);
    assert.equal(b.manifest.id, "standin-persistence");
    assert.equal(b.manifest.standin, true);
    const model = await importModel(b);
    assert.equal(await canaryHash(model, b.manifest), b.manifest.canary.sha256);
  });

  it("rebuilding it gives exactly the committed bundle.json (nothing drifted)", async () => {
    const dir = tmp("rebuild");
    try {
      await buildStandin(dir);
      assert.equal(readFileSync(join(dir, "bundle.json"), "utf8"), readFileSync(join(STANDIN, "bundle.json"), "utf8"));
      assert.deepEqual(readFileSync(join(dir, "weights.bin")), standinWeights());
    } finally {
      cleanup(dir);
    }
  });

  it("refuses changed weights, a changed entrypoint, and missing files", () => {
    const dir = copyBundle();
    try {
      const w = readFileSync(join(dir, "weights.bin"));
      w[100] ^= 1;
      writeFileSync(join(dir, "weights.bin"), w);
      assert.equal(code(() => loadBundle(dir)), "weights");
      w[100] ^= 1;
      writeFileSync(join(dir, "weights.bin"), w);
      assert.equal(code(() => loadBundle(dir)), "no error");
      writeFileSync(join(dir, "model.mjs"), `${readFileSync(join(dir, "model.mjs"), "utf8")}\n// sneaky\n`);
      assert.equal(code(() => loadBundle(dir)), "entrypoint");
      assert.equal(code(() => loadBundle(join(dir, "nowhere"))), "missing");
    } finally {
      cleanup(dir);
    }
  });

  it("does not care about Windows line endings in the entrypoint (the hash is of the text)", () => {
    const dir = copyBundle();
    try {
      writeFileSync(join(dir, "model.mjs"), readFileSync(join(dir, "model.mjs"), "utf8").replace(/\n/g, "\r\n"));
      assert.equal(code(() => loadBundle(dir)), "no error");
    } finally {
      cleanup(dir);
    }
  });

  it("refuses a bundle.json that is wrong or points outside the folder", () => {
    const base = JSON.parse(readFileSync(join(STANDIN, "bundle.json"), "utf8"));
    const bad = (over) => assert.throws(() => checkManifest({ ...base, ...over }), BundleError, JSON.stringify(over).slice(0, 60));
    bad({ id: "Bad Id" });
    bad({ variables: [] });
    bad({ variables: ["T2M"] });
    bad({ grid: { ...base.grid, west: 10 } });
    bad({ stepHours: 5 });
    bad({ entrypoint: "../evil.mjs" });
    bad({ entrypoint: "/etc/passwd" });
    bad({ weights: "C:\\x\\weights.bin" });
    bad({ weightsSha256: "abc" });
    bad({ canary: { seed: 1.5, sha256: base.canary.sha256 } });
    bad({ canary: { seed: 1, sha256: "nope" } });
    assert.ok(checkManifest(base));
  });

  it("a work unit for another bundle (other id, version or weights) is refused", () => {
    const b = loadBundle(STANDIN);
    const ref = bundleRef(b);
    checkBundleRef(b, ref);
    for (const over of [{ id: "other" }, { version: "9.9.9" }, { weightsSha256: "f".repeat(64) }]) assert.throws(() => checkBundleRef(b, { ...ref, ...over }), /needs bundle/);
    assert.throws(() => checkBundleRef(b, undefined), BundleError);
  });
});
