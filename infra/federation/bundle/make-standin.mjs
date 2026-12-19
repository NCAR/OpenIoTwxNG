/**
 * Builds (or rebuilds) a bundle folder around the stand-in model: writes weights.bin and bundle.json with every hash filled in.
 *   node bundle/make-standin.mjs [folder]      default: bundle/standin-persistence
 * Rebuild after changing model.mjs. test/bundle.test.mjs fails if the committed bundle no longer matches its hashes.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hash32, sha256 } from "../lib/hash.mjs";
import { sourceSha256 } from "./loader.mjs";
import { canaryHash } from "../runner/core.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

/** A fresh seed derives the weights; the same seed always gives the same bytes. */
export function standinWeights(seedText = "openiotwx-standin-persistence/1") {
  let seed = 0;
  for (const c of seedText) seed = hash32(seed, c.codePointAt(0));
  const buf = Buffer.alloc(4096);
  for (let i = 0; i < buf.length; i += 4) buf.writeUInt32LE(hash32(seed, i), i);
  return buf;
}

export async function buildStandin(dir = resolve(HERE, "standin-persistence"), opts = {}) {
  mkdirSync(dir, { recursive: true });
  const modelSrc = resolve(HERE, "standin-persistence", "model.mjs");
  if (resolve(dir) !== resolve(HERE, "standin-persistence")) copyFileSync(modelSrc, resolve(dir, "model.mjs"));
  return finalizeBundle(dir, opts);
}

/** Given a folder that already holds model.mjs, write weights.bin and bundle.json with all hashes (also used by tests to make variants). */
export async function finalizeBundle(dir, { seedText, version = "1.0.0", canarySeed = 4242 } = {}) {
  const weights = standinWeights(seedText);
  writeFileSync(resolve(dir, "weights.bin"), weights);
  const manifest = {
    id: "standin-persistence",
    model: "standin",
    version,
    description: "A deterministic stand-in model for testing the compute pipeline. It is not weather physics and its forecasts mean nothing.",
    standin: true,
    variables: ["t2m", "u10", "v10", "msl"],
    grid: { west: -130, south: 20, east: -60, north: 55, resolutionDeg: 1 },
    stepHours: 6,
    entrypoint: "model.mjs",
    entrypointSha256: sourceSha256(readFileSync(resolve(dir, "model.mjs"))),
    weights: "weights.bin",
    weightsSha256: sha256(weights),
    canary: { seed: canarySeed, sha256: "0".repeat(64) },
  };
  const mod = await import(`${pathToFileURL(resolve(dir, "model.mjs")).href}?build=${Date.now()}`);
  const model = await mod.default({ weights, bundle: manifest });
  manifest.canary.sha256 = await canaryHash(model, manifest);
  writeFileSync(resolve(dir, "bundle.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const m = await buildStandin(process.argv[2] ? resolve(process.argv[2]) : undefined);
  console.log(`Built ${m.id}@${m.version}: weights ${m.weightsSha256.slice(0, 12)}…, canary ${m.canary.sha256.slice(0, 12)}…`);
}
