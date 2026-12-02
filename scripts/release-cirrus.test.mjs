import assert from "node:assert/strict";
import test from "node:test";
import { appTag, withTag } from "./release-cirrus.mjs";

test("the same application code always gets the same tag", () => {
  assert.equal(appTag(["a", "b", "c"]), appTag(["a", "b", "c"]));
  assert.match(appTag(["a"]), /^[0-9a-f]{8}$/);
});

test("any change to the application code gives a new tag", () => {
  assert.notEqual(appTag(["a", "b", "c"]), appTag(["a", "b", "d"]));
  assert.notEqual(appTag(["a", "b", "c"]), appTag(["a", "b"]));
});

test("the overlay's newTag line is replaced and the old tag is reported", () => {
  const text = "images:\n  - name: openiotwx-app\n    newName: hub.k8s.ucar.edu/openiotwx/openiotwxng\n    newTag: edb67c3 # an old note\nother: 1\n";
  const out = withTag(text, "0a1b2c3d");
  assert.equal(out.before, "edb67c3");
  assert.match(out.text, /^ {4}newTag: 0a1b2c3d # /m);
  assert.ok(!out.text.includes("old note"));
  assert.ok(out.text.includes("other: 1"));
});

test("a missing newTag line is an error, not a silent no-op", () => {
  assert.throws(() => withTag("images: []\n", "abc"), /newTag/);
});
