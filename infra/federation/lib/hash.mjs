/** Hashing and seeded noise shared by the runner, the stand-in model and the servers. Dependency-free. */
import { createHash } from "node:crypto";

export const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** JSON with sorted keys and no spaces, so the same data always gives the same bytes (and the same hash). */
export function stableStringify(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(",")}}`;
}

function mix(h, k) {
  k = Math.imul(k, 0xcc9e2d51);
  k = (k << 15) | (k >>> 17);
  k = Math.imul(k, 0x1b873593);
  h ^= k;
  h = (h << 13) | (h >>> 19);
  return (Math.imul(h, 5) + 0xe6546b64) | 0;
}
function fmix(h) {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
/** A 32-bit hash of a seed and some whole numbers. */
export function hash32(seed, ...ints) {
  let h = seed | 0;
  for (const i of ints) h = mix(h, i | 0);
  return fmix(h ^ ints.length);
}
/** A number strictly between 0 and 1 that depends only on its inputs (no state, so order never matters). */
export const uniform = (seed, ...ints) => (hash32(seed, ...ints) + 0.5) / 4294967296;
/** A standard normal number that depends only on its inputs. */
export function gauss(seed, ...ints) {
  const u1 = uniform(seed, ...ints, 1);
  const u2 = uniform(seed, ...ints, 2);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
