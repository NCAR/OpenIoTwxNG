#!/usr/bin/env node
/**
 * Publish the app to NCAR's registry for CIRRUS, by hand, in one command (GitHub Actions is not allowed at NCAR).
 *
 *   npm run release:cirrus              build the image, push it, and put the new tag in the CIRRUS overlay
 *   npm run release:cirrus -- --dry-run build the image only: nothing is pushed and no file is changed
 *
 * What it does, in order:
 *   1. Works out the image tag from the application code itself (src, migrations, scripts, public, the package files and
 *      the Dockerfile): the same code always gets the same tag, and a change to any of it gets a new one. If the overlay
 *      already uses that tag there is nothing to release.
 *   2. Builds the image (the same Dockerfile CIRRUS runs).
 *   3. Pushes it to hub.k8s.ucar.edu/openiotwx/openiotwxng:<tag>. You must be signed in first:
 *        docker login hub.k8s.ucar.edu -u <your-ucar-email>      (the password is the "CLI secret" in your Harbor profile)
 *   4. Writes the tag into deploy/k8s/overlays/cirrus/kustomization.yaml.
 *
 * It never commits and never pushes to git: you read the one-line change, then commit and push it. Argo CD deploys it from
 * there. Then look at the image's vulnerability scan in Harbor (the project "openiotwx").
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REGISTRY = "hub.k8s.ucar.edu";
export const IMAGE = `${REGISTRY}/openiotwx/openiotwxng`;
/** Everything that ends up inside the image. A change to any of these is a new release. */
export const APP_PATHS = ["src", "migrations", "scripts", "public", "package.json", "package-lock.json", "Dockerfile", "vite.config.ts", "tsconfig.json", ".dockerignore"];

/** The tag: 8 hex characters from the git hashes of the application paths. Same code, same tag. */
export function appTag(hashes) {
  return createHash("sha1").update(hashes.join("\n")).digest("hex").slice(0, 8);
}

/** Put a new tag in the overlay's `newTag:` line and say what the line was. */
export function withTag(text, tag) {
  const re = /^(\s*newTag:\s*)([A-Za-z0-9._-]+)(.*)$/m;
  const m = text.match(re);
  if (!m) throw new Error('No "newTag:" line found in the overlay.');
  return { before: m[2], text: text.replace(re, `$1${tag} # the application code's hash (npm run release:cirrus)`) };
}

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: "utf8", stdio: opts.show ? "inherit" : ["ignore", "pipe", "pipe"], ...opts });
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  process.chdir(root);
  const dry = process.argv.includes("--dry-run");
  const overlay = "deploy/k8s/overlays/cirrus/kustomization.yaml";
  const fail = (m) => {
    console.error(`\nStopped: ${m}`);
    process.exit(1);
  };

  const present = APP_PATHS.filter((p) => run("git", ["ls-files", "--error-unmatch", p]).status === 0 || run("git", ["ls-files", p]).stdout.trim());
  const dirty = run("git", ["status", "--porcelain", "--", ...present]).stdout.trim();
  if (dirty && !dry) fail(`these application files have changes that are not committed, so the tag would not match the image:\n${dirty}\nCommit them first.`);
  if (dirty) console.log(`Note: uncommitted application changes (a real release refuses these; the tag below is for the committed code):\n${dirty}\n`);

  const hashes = present.map((p) => run("git", ["rev-parse", `HEAD:${p}`]).stdout.trim());
  const tag = appTag(hashes);
  const full = `${IMAGE}:${tag}`;
  const current = withTag(readFileSync(overlay, "utf8"), tag);
  console.log(`Application code: ${present.length} paths  ->  tag ${tag}\nImage: ${full}\nOverlay now uses: ${current.before}`);
  if (current.before === tag && !dry) {
    console.log("\nThe overlay already uses this tag: nothing new to release.");
    return;
  }

  if (run("docker", ["info", "--format", "{{.ServerVersion}}"]).status !== 0) fail("Docker is not running. Start Docker Desktop and run this again.");

  console.log("\nBuilding the image (the first build takes a few minutes)...");
  if (run("docker", ["build", "-t", full, "."], { show: true }).status !== 0) fail("the image did not build.");

  if (dry) {
    console.log(`\nDry run: built ${full} locally. Nothing was pushed and no file was changed.`);
    return;
  }

  console.log(`\nPushing ${full} ...`);
  const push = run("docker", ["push", full], { show: true });
  if (push.status !== 0) fail(`the push failed. If it says "unauthorized", sign in first:\n  docker login ${REGISTRY} -u <your-ucar-email>\n(the password is the "CLI secret" in your Harbor profile).`);

  writeFileSync(overlay, current.text);
  console.log(`\nDone. ${overlay} now uses tag ${tag} (it was ${current.before}).

Next:
  1. Look at the change:   git diff ${overlay}
  2. Commit it and push it (the CIRRUS branch and main). Argo CD then rolls out the new pods.
  3. In Harbor, project "openiotwx": open the new tag and check that its vulnerability scan is clean.
  4. After a minute, check https://openiotwx.k8s.ucar.edu/api/health`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
