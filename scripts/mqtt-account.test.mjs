import assert from "node:assert/strict";
import { pbkdf2Sync } from "node:crypto";
import { test } from "node:test";
import { aclLines, hashPassword, newPassword, VALID_NAME } from "./mqtt-account.mjs";

test("the hash is Mosquitto's $7$ format and can be checked again", () => {
  const h = hashPassword("secret", Buffer.from("0123456789ab"));
  const [, v, rounds, salt, hash] = h.split("$");
  assert.equal(v, "7");
  assert.equal(rounds, "101");
  assert.equal(Buffer.from(salt, "base64").toString(), "0123456789ab");
  assert.equal(Buffer.from(hash, "base64").length, 64);
  assert.equal(hash, pbkdf2Sync("secret", Buffer.from(salt, "base64"), 101, 64, "sha512").toString("base64"));
});

test("two hashes of one password differ (fresh salt), and passwords are long and random", () => {
  assert.notEqual(hashPassword("x"), hashPassword("x"));
  assert.notEqual(newPassword(), newPassword());
  assert.ok(newPassword().length >= 32);
});

test("a station may write only its own topic; a gateway any station's; the bridge only reads", () => {
  assert.deepEqual(aclLines("atom-01", "station"), ["user atom-01", "topic write sensors/atom-01"]);
  assert.deepEqual(aclLines("pi-lab", "gateway"), ["user pi-lab", "topic write sensors/#"]);
  const bridge = aclLines("bridge", "bridge");
  assert.ok(bridge.every((l) => l === "user bridge" || l.startsWith("topic read ")));
});

test("names that could break the ACL file are refused", () => {
  for (const bad of ["", "ab", "Atom", "a b", "a\nuser admin", "a/b", "#", "a".repeat(40)]) assert.equal(VALID_NAME.test(bad), false, bad);
  for (const ok of ["atom-01", "pi_lab", "ml-test-000"]) assert.equal(VALID_NAME.test(ok), true, ok);
});
