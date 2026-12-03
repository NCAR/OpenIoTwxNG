import assert from "node:assert/strict";
import test from "node:test";
import { dumpName, parseArgs, DEFAULTS } from "./backup-pull.mjs";

test("the dump file name has the UTC time in it", () => {
  assert.equal(dumpName(new Date(Date.UTC(2026, 11, 3, 3, 17, 5))), "openiotwx-20261203-031705.dump");
});

test("defaults point at the live cluster, and flags override them", () => {
  const d = parseArgs([]);
  assert.equal(d.context, DEFAULTS.context);
  assert.equal(d.namespace, "openiotwx");
  assert.match(d.out, /openiotwx-backups$/);
  const o = parseArgs(["--context", "nwc1", "--out", "X:/b"]);
  assert.equal(o.context, "nwc1");
  assert.equal(o.out, "X:/b");
});

test("a typo is an error, not silently ignored", () => {
  assert.throws(() => parseArgs(["--contxt", "mlc1"]), /Unknown option/);
  assert.throws(() => parseArgs(["--context"]), /needs a value/);
  assert.throws(() => parseArgs(["mlc1"]), /Unexpected/);
});
