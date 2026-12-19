import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import { STANDIN } from "../testkit/fixtures.mjs";

const ROOT = join(import.meta.dirname, "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

/** Are the tags of an XML fragment (or file with several top-level elements) opened and closed in order? */
function wellFormed(text) {
  const stack = [];
  const clean = text.replace(/<!--[\s\S]*?-->/g, "");
  for (const m of clean.matchAll(/<(\/?)([A-Za-z_][\w.-]*)([^>]*?)(\/?)>/g)) {
    const [, close, name, , self] = m;
    if (self) continue;
    if (close) {
      if (stack.pop() !== name) return `unexpected </${name}>`;
    } else stack.push(name);
  }
  return stack.length ? `unclosed <${stack.pop()}>` : "";
}

function allFiles(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? (n === "node_modules" ? [] : allFiles(p)) : [p];
  });
}

describe("the BOINC project files", () => {
  for (const f of ["boinc/project.xml.snippet", "boinc/config.xml.snippet", "boinc/templates/credit_tile_in", "boinc/templates/credit_tile_out", "boinc/app/job.xml"]) {
    it(`${f} is well-formed XML`, () => assert.equal(wellFormed(read(f)), ""));
  }
  it("the templates match the work the generator creates (two input files, two outputs, two copies that must agree)", () => {
    const tin = read("boinc/templates/credit_tile_in");
    assert.match(tin, /<open_name>unit\.json<\/open_name>/);
    assert.match(tin, /<open_name>bundle-ref\.json<\/open_name>/);
    assert.match(tin, /<min_quorum>2<\/min_quorum>/);
    const tout = read("boinc/templates/credit_tile_out");
    assert.match(tout, /<open_name>forecast\.tar<\/open_name>/);
    assert.match(tout, /<open_name>summary\.json<\/open_name>/);
    assert.match(read("boinc/config.xml.snippet"), /script_validator --app credit_tile/);
    assert.match(read("boinc/config.xml.snippet"), /script_assimilator --app credit_tile/);
    assert.match(read("boinc/app/job.xml"), /<fraction_done_filename>fraction_done\.txt/);
  });
});

describe("the shell scripts and the container file", () => {
  const scripts = ["boinc/validate_init.sh", "boinc/validate_compare.sh", "boinc/assimilate.sh", "volunteer/run_container.sh", "volunteer/install-linux.sh"];
  for (const f of scripts) {
    it(`${f} has valid shell syntax and Unix line endings`, (t) => {
      assert.ok(!read(f).includes("\r"), "no carriage returns");
      assert.match(read(f), /^#!\/usr\/bin\/env bash/);
      const r = spawnSync("bash", ["-n", join(ROOT, f)], { encoding: "utf8" });
      if (r.error) return t.skip("no bash here");
      assert.equal(r.status, 0, r.stderr);
    });
  }
  it("the container runs as a non-root user, and the wrapper locks it down (no network, no capabilities, read-only)", () => {
    const c = read("volunteer/Containerfile");
    assert.match(c, /^USER runner$/m);
    const w = read("volunteer/run_container.sh");
    for (const flag of ["--network=none", "--read-only", "--cap-drop=all", "--security-opt=no-new-privileges"]) assert.ok(w.includes(flag), flag);
  });
  it("the installer refuses a non-https address and never carries an account key of its own", () => {
    const s = read("volunteer/install-linux.sh");
    assert.match(s, /https:\/\/\*\) ;;/);
    assert.ok(!/account_key\s*=\s*['"][A-Za-z0-9]{8,}/i.test(s));
    assert.match(s, /read -rsp/);
  });
});

describe("secrets and the folder as a whole", () => {
  it("no file outside the tests holds a token or key (the tests use obviously fake tokens)", () => {
    for (const f of allFiles(ROOT)) {
      const rel = relative(ROOT, f);
      if (/\.(png|bin|tar)$/.test(f) || rel.startsWith("test") ) continue;
      const text = readFileSync(f, "utf8");
      assert.ok(!/fedp_[A-Za-z0-9_-]{16,}/.test(text), `${relative(ROOT, f)} looks like it holds a project token`);
      assert.ok(!/BEGIN (RSA |OPENSSH )?PRIVATE KEY/.test(text), relative(ROOT, f));
    }
  });
  it("has no dependencies, and the committed bundle says plainly that it is a stand-in", () => {
    const pkg = JSON.parse(read("package.json"));
    assert.equal(pkg.dependencies, undefined);
    assert.equal(pkg.devDependencies, undefined);
    assert.equal(pkg.type, "module");
    const b = JSON.parse(readFileSync(join(STANDIN, "bundle.json"), "utf8"));
    assert.equal(b.standin, true);
    assert.match(b.description, /not weather physics/);
    assert.match(read("bundle/standin-persistence/model.mjs"), /STAND-IN MODEL, NOT WEATHER PHYSICS/);
  });
});
