import assert from "node:assert/strict";
import { test } from "node:test";
import { canAssign, canClaim, canTick, cleanSkills, maskEmail, normalizeEmail, skillForTask, TASK_ID } from "./teams.ts";

test("skills: only known ones, once each, in the usual order", () => {
  assert.deepEqual(cleanSkills(["install", "print", "print", "wizardry"]), ["print", "install"]);
  assert.deepEqual(cleanSkills("print"), []);
  assert.deepEqual(cleanSkills(undefined), []);
});

test("emails are trimmed, lower-cased and checked", () => {
  assert.equal(normalizeEmail("  Ana@Example.ORG "), "ana@example.org");
  assert.equal(normalizeEmail("not an email"), null);
  assert.equal(normalizeEmail("a@b"), null);
  assert.equal(normalizeEmail(`${"x".repeat(250)}@example.org`), null);
});

test("a masked address does not give the address away", () => {
  const m = maskEmail("pouya@asu.edu");
  assert.equal(m, "po***@asu.edu");
  assert.ok(!m.includes("pouya"));
  assert.match(maskEmail("a@b.org"), /^a\*+@b\.org$/);
});

test("who may do what with a task", () => {
  assert.equal(canAssign("leader"), true);
  assert.equal(canAssign("member"), false);
  assert.equal(canTick({ role: "leader", userId: "a", assignee: "b" }), true);
  assert.equal(canTick({ role: "member", userId: "a", assignee: "a" }), true);
  assert.equal(canTick({ role: "member", userId: "a", assignee: "b" }), false);
  assert.equal(canTick({ role: "member", userId: "a", assignee: null }), false);
  assert.equal(canClaim({ assignee: null }), true);
  assert.equal(canClaim({ assignee: "b" }), false);
});

test("printing tasks point at people with a printer; others at nobody in particular", () => {
  assert.equal(skillForTask("build-print"), "print");
  assert.equal(skillForTask("build-collective"), "print");
  assert.equal(skillForTask("part-mcu"), null);
});

test("task ids are plain", () => {
  assert.ok(TASK_ID.test("part-tmp117"));
  assert.ok(!TASK_ID.test("../etc"));
  assert.ok(!TASK_ID.test("A"));
});
