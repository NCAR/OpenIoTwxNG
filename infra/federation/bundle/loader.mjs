/**
 * Frozen model bundles. A bundle is a folder:
 *
 *   bundle.json   what it is and how to check it (below)
 *   <weights>     the trained weights, never changed after training ("HPC trains models, volunteers run inference only")
 *   <entrypoint>  a .mjs file that turns the weights into a model (see standin-persistence/model.mjs for the contract)
 *
 * bundle.json: { id, model, version, variables[], grid{west,south,east,north,resolutionDeg}, stepHours, entrypoint, weights,
 *                weightsSha256, entrypointSha256, canary{seed,sha256}, standin? }
 *
 * The loader refuses a bundle whose files do not match their hashes, so a damaged or tampered download never produces a forecast.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { sha256 } from "../lib/hash.mjs";

export class BundleError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "BundleError";
    this.code = code;
  }
}

const HEX64 = /^[0-9a-f]{64}$/;
const finite = (v) => typeof v === "number" && Number.isFinite(v);

/** Source files are hashed with Windows line endings turned into plain ones, so a checkout on any system gives the same hash. */
export const sourceSha256 = (buf) => sha256(Buffer.from(buf.toString("utf8").replace(/\r\n/g, "\n"), "utf8"));

export function checkManifest(m) {
  const bad = (why) => {
    throw new BundleError("manifest", `bundle.json: ${why}`);
  };
  if (!m || typeof m !== "object") bad("not an object");
  if (typeof m.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(m.id)) bad("id must be lowercase letters, digits, . _ -");
  if (typeof m.model !== "string" || !m.model) bad("model is missing");
  if (typeof m.version !== "string" || !m.version) bad("version is missing");
  if (!Array.isArray(m.variables) || !m.variables.length || m.variables.length > 40 || !m.variables.every((v) => typeof v === "string" && /^[a-z0-9_]{1,40}$/.test(v))) bad("variables must list 1 to 40 names (a-z, 0-9, _)");
  const g = m.grid ?? {};
  if (![g.west, g.south, g.east, g.north, g.resolutionDeg].every(finite) || !(g.west < g.east) || !(g.south < g.north) || !(g.resolutionDeg > 0)) bad("grid needs west < east, south < north and a resolutionDeg above 0");
  if (!Number.isInteger(m.stepHours) || m.stepHours < 1 || m.stepHours > 24 || 24 % m.stepHours !== 0) bad("stepHours must be a whole number of hours that divides 24");
  for (const k of ["entrypoint", "weights"]) {
    const p = m[k];
    if (typeof p !== "string" || !p || p.startsWith("/") || p.startsWith("\\") || p.split(/[\\/]/).includes("..") || /^[a-zA-Z]:/.test(p)) bad(`${k} must be a file inside the bundle folder`);
  }
  if (!HEX64.test(m.weightsSha256 ?? "")) bad("weightsSha256 must be 64 hex characters");
  if (m.entrypointSha256 !== undefined && !HEX64.test(m.entrypointSha256)) bad("entrypointSha256 must be 64 hex characters");
  if (!m.canary || !Number.isInteger(m.canary.seed) || !HEX64.test(m.canary.sha256 ?? "")) bad("canary needs an integer seed and a 64-hex sha256");
  return m;
}

function inside(dir, rel) {
  const root = resolve(dir);
  const full = resolve(root, rel);
  if (full !== root && !full.startsWith(root + sep)) throw new BundleError("manifest", `${rel} points outside the bundle`);
  return full;
}

/** Read a bundle folder and check every file against its hash. Throws BundleError (code "missing", "manifest", "weights", "entrypoint"). */
export function loadBundle(dir) {
  const manifestPath = resolve(dir, "bundle.json");
  if (!existsSync(manifestPath)) throw new BundleError("missing", `No bundle.json in ${dir}`);
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch {
    throw new BundleError("manifest", "bundle.json is not valid JSON");
  }
  const manifest = checkManifest(parsed);
  const weightsPath = inside(dir, manifest.weights);
  const entryPath = inside(dir, manifest.entrypoint);
  if (!existsSync(weightsPath)) throw new BundleError("missing", `Weights file ${manifest.weights} is missing`);
  if (!existsSync(entryPath)) throw new BundleError("missing", `Entrypoint ${manifest.entrypoint} is missing`);
  const weights = readFileSync(weightsPath);
  if (sha256(weights) !== manifest.weightsSha256) throw new BundleError("weights", "The weights file does not match its hash: the bundle is damaged or has been changed");
  if (manifest.entrypointSha256 && sourceSha256(readFileSync(entryPath)) !== manifest.entrypointSha256) throw new BundleError("entrypoint", "The entrypoint does not match its hash: the bundle is damaged or has been changed");
  return { dir: resolve(dir), manifest, weights, entryPath };
}

/** Import the entrypoint and build the model. */
export async function importModel(bundle) {
  const mod = await import(`${pathToFileURL(bundle.entryPath).href}?h=${bundle.manifest.weightsSha256.slice(0, 12)}`);
  if (typeof mod.default !== "function") throw new BundleError("entrypoint", "The entrypoint must export a default function createModel()");
  const model = await mod.default({ weights: bundle.weights, bundle: bundle.manifest });
  if (!model || typeof model.init !== "function" || typeof model.step !== "function") throw new BundleError("entrypoint", "createModel() must return an object with init() and step()");
  return model;
}

/** What a work unit says about the bundle it needs. The runner refuses to run a different one. */
export const bundleRef = (bundle) => ({ id: bundle.manifest.id, version: bundle.manifest.version, weightsSha256: bundle.manifest.weightsSha256 });

export function checkBundleRef(bundle, ref) {
  const m = bundle.manifest;
  if (!ref || ref.id !== m.id || ref.version !== m.version || ref.weightsSha256 !== m.weightsSha256) {
    throw new BundleError("mismatch", `This work unit needs bundle ${ref?.id}@${ref?.version}, but ${m.id}@${m.version} is installed`);
  }
}
