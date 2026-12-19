/**
 * The shared maths of a forecast: the model grid, one member's run, rounding, and the known-answer ("canary") check.
 * Used by the runner, the aggregator, the bundle builder and the tests, so they can never disagree.
 */
import { sha256 } from "../lib/hash.mjs";

export class RegionError extends Error {}

const r6 = (x) => Math.round(x * 1e6) / 1e6;
const EPS = 1e-9;

export function gridSize(manifest) {
  const g = manifest.grid;
  return { nxTot: Math.round((g.east - g.west) / g.resolutionDeg) + 1, nyTot: Math.round((g.north - g.south) / g.resolutionDeg) + 1 };
}

/** The model cells inside a box. Throws RegionError if the box is outside the model's area or holds no grid point. */
export function buildGrid(manifest, region) {
  const g = manifest.grid;
  const res = g.resolutionDeg;
  const { nxTot, nyTot } = gridSize(manifest);
  const i0 = Math.ceil((region.west - g.west) / res - EPS);
  const i1 = Math.floor((region.east - g.west) / res + EPS);
  const j0 = Math.ceil((region.south - g.south) / res - EPS);
  const j1 = Math.floor((region.north - g.south) / res + EPS);
  if (i0 < 0 || j0 < 0 || i1 > nxTot - 1 || j1 > nyTot - 1) {
    throw new RegionError(`The region is outside the model's area (${g.west} to ${g.east} east, ${g.south} to ${g.north} north)`);
  }
  if (i1 < i0 || j1 < j0) throw new RegionError("The region is too small to hold a grid point");
  const nx = i1 - i0 + 1;
  const ny = j1 - j0 + 1;
  const n = nx * ny;
  const lons = new Float64Array(n), lats = new Float64Array(n), iIdx = new Int32Array(n), jIdx = new Int32Array(n);
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const k = j * nx + i;
      iIdx[k] = i0 + i;
      jIdx[k] = j0 + j;
      lons[k] = r6(g.west + (i0 + i) * res);
      lats[k] = r6(g.south + (j0 + j) * res);
    }
  }
  return { n, nx, ny, i0, j0, lons, lats, iIdx, jIdx, west: r6(g.west + i0 * res), south: r6(g.south + j0 * res), resolutionDeg: res };
}

/** The box a work unit computes: the job's box plus a margin of `halo` cells, kept inside the model's area. */
export function tileRegion(manifest, bbox, halo) {
  const g = manifest.grid;
  const m = halo * g.resolutionDeg;
  return { west: Math.max(g.west, bbox.west - m), south: Math.max(g.south, bbox.south - m), east: Math.min(g.east, bbox.east + m), north: Math.min(g.north, bbox.north + m) };
}

/** What is written for a value: rounded to two decimals and stored as 32 bits, so replicas on different machines agree. */
export const quantize = (v) => Math.fround(Math.round(v * 100) / 100);

export function snapshot(state, variables, n) {
  const out = {};
  for (const name of variables) {
    const f = new Float32Array(n);
    const s = state[name];
    for (let k = 0; k < n; k += 1) f[k] = quantize(s[k]);
    out[name] = f;
  }
  return out;
}

export const bytesOf = (f32) => Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
export const floats = (buf) => new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));

export const CANARY_INIT = "2000-01-01T00:00:00.000Z";
export const CANARY_STEPS = 2;

/** The known-answer test: a tiny fixed forecast whose result is recorded in bundle.json. If it differs, this machine must not be trusted. */
export async function canaryHash(model, manifest) {
  const res = manifest.grid.resolutionDeg;
  const g = manifest.grid;
  const grid = buildGrid(manifest, { west: g.west, south: g.south, east: g.west + 3 * res, north: g.south + 3 * res });
  const member = manifest.canary.seed;
  let state = await model.init({ grid, initTime: CANARY_INIT, member });
  const chunks = [];
  for (let s = 1; s <= CANARY_STEPS; s += 1) {
    state = await model.step({ state, grid, initTime: CANARY_INIT, member, leadStep: s });
    const snap = snapshot(state, manifest.variables, grid.n);
    for (const v of manifest.variables) chunks.push(bytesOf(snap[v]));
  }
  return sha256(Buffer.concat(chunks));
}

export const round4 = (x) => Math.round(x * 1e4) / 1e4;
export const isoZ = (t) => new Date(t).toISOString();
