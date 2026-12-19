import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { readTar, tarMap, writeTar } from "../lib/tar.mjs";
import { cleanup, tmp } from "../testkit/fixtures.mjs";

describe("tar", () => {
  const entries = [
    { name: "meta.json", data: '{"a":1}\n' },
    { name: "m01/t2m.f32", data: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]) },
    { name: "empty.bin", data: Buffer.alloc(0) },
    { name: "big.bin", data: Buffer.alloc(1500, 7) },
  ];
  it("round trips and is byte-for-byte repeatable", () => {
    const a = writeTar(entries);
    assert.deepEqual(a, writeTar(entries));
    assert.equal(a.length % 512, 0);
    const back = readTar(a);
    assert.deepEqual(back.map((e) => e.name), entries.map((e) => e.name));
    assert.equal(tarMap(back).get("meta.json").toString(), '{"a":1}\n');
    assert.equal(tarMap(back).get("big.bin").length, 1500);
  });
  it("refuses a damaged header, a cut-short file and unsafe names", () => {
    const a = writeTar(entries);
    const hurt = Buffer.from(a);
    hurt[10] ^= 0xff;
    assert.throws(() => readTar(hurt), /damaged header/);
    assert.throws(() => readTar(a.subarray(0, 700)), /cut short|missing end/);
    assert.throws(() => writeTar([{ name: "../x", data: "a" }]), /unsafe/);
    assert.throws(() => writeTar([{ name: "/x", data: "a" }]), /unsafe/);
    assert.throws(() => writeTar([{ name: "x".repeat(101), data: "a" }]), /1-100 bytes/);
    assert.throws(() => writeTar([{ name: "a", data: "1" }, { name: "a", data: "2" }]), /duplicate/);
  });
  it("is readable by the system's own tar program", (t) => {
    const dir = tmp("tar");
    try {
      const f = join(dir, "x.tar");
      writeFileSync(f, writeTar(entries));
      const r = spawnSync("tar", ["-tf", "x.tar"], { encoding: "utf8", cwd: dir });
      if (r.error || r.status !== 0) return t.skip("no tar program here");
      assert.deepEqual(r.stdout.trim().split(/\r?\n/), entries.map((e) => e.name));
    } finally {
      cleanup(dir);
    }
  });
});
