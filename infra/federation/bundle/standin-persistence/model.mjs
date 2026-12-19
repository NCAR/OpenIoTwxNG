/**
 * STAND-IN MODEL, NOT WEATHER PHYSICS.
 *
 * This is a small deterministic model used to test the whole compute pipeline (work units, checkpoints, replicas, validation,
 * aggregation, publishing) on a laptop, without real CREDIT weights. It makes up a smooth "climate" for four variables and then
 * does damped persistence with a seeded random kick per member and step. Its forecasts mean nothing about the real weather.
 *
 * It also shows what a bundle's entrypoint must look like (see docs/COMPUTE.md, "Dropping in a real CREDIT bundle"):
 *
 *   export default function createModel({ weights, bundle }) -> { init(args), step(args), saveState?(state), loadState?(buf) }
 *
 *   weights : Buffer with the bytes of the bundle's weights file
 *   bundle  : the parsed bundle.json
 *   init({ grid, initTime, member })                    -> state   (an object of named Float64Array, one value per grid cell)
 *   step({ state, grid, initTime, member, leadStep })   -> state   (advance one step; leadStep counts from 1)
 *   Any of these may return a Promise (a real model usually does). saveState/loadState are for models whose state is not just
 *   named arrays: saveState(state) -> Buffer, loadState(Buffer) -> state. The runner checkpoints after every step with them.
 *   grid    : { n, nx, ny, lons, lats, iIdx, jIdx }  (flat arrays, row by row; iIdx/jIdx are positions in the whole model grid)
 *
 * A bundle must be self-contained: it may import only its own files and Node's built-in modules.
 */

const VARS = [
  { name: "t2m", sigma: 1.2, spread0: 0.8 }, // 2 m temperature, kelvin
  { name: "u10", sigma: 1.5, spread0: 1.0 }, // 10 m wind, east component, m/s
  { name: "v10", sigma: 1.5, spread0: 1.0 }, // 10 m wind, north component, m/s
  { name: "msl", sigma: 150, spread0: 120 }, // pressure at sea level, pascal
];

function mix(h, k) {
  k = Math.imul(k, 0xcc9e2d51);
  k = (k << 15) | (k >>> 17);
  k = Math.imul(k, 0x1b873593);
  h ^= k;
  h = (h << 13) | (h >>> 19);
  return (Math.imul(h, 5) + 0xe6546b64) | 0;
}
function hash32(seed, ...ints) {
  let h = seed | 0;
  for (const i of ints) h = mix(h, i | 0);
  h ^= ints.length;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
const uniform = (seed, ...ints) => (hash32(seed, ...ints) + 0.5) / 4294967296;
const gauss = (seed, ...ints) => Math.sqrt(-2 * Math.log(uniform(seed, ...ints, 1))) * Math.cos(2 * Math.PI * uniform(seed, ...ints, 2));

const DAY = 86_400_000;

export default function createModel({ weights, bundle }) {
  const seed = weights.readInt32LE(0);
  const damp = 0.82 + (weights[4] / 255) * 0.14; // how much of yesterday's anomaly stays: 0.82 to 0.96
  const amp = 0.8 + (weights[5] / 255) * 0.4; // how big the random kicks are: 0.8 to 1.2
  const stepMs = bundle.stepHours * 3_600_000;

  /** The made-up "normal" value of a variable at a place and time. */
  function clim(name, lat, lon, t) {
    const doy = (t % (365.25 * DAY)) / DAY;
    const hour = (t % DAY) / 3_600_000;
    const season = Math.cos((2 * Math.PI * (doy - 200)) / 365.25);
    switch (name) {
      case "t2m":
        return 288.15 - 0.55 * (lat - 35) + 9 * season * (Math.abs(lat) / 45) + 2 * Math.sin(lon * 0.1) + 3 * Math.cos((2 * Math.PI * (hour + lon / 15 - 15)) / 24);
      case "u10":
        return 3 * Math.sin(lat * 0.2 + doy * 0.05) + 1.5 * Math.cos(lon * 0.08);
      case "v10":
        return 2 * Math.cos(lon * 0.15 + doy * 0.03) + 0.05 * (lat - 35);
      default:
        return 101325 - 20 * (lat - 35) + 300 * Math.sin(lon * 0.05 + doy * 0.02);
    }
  }

  return {
    init({ grid, initTime, member }) {
      const t0 = Date.parse(initTime);
      const state = {};
      VARS.forEach((v, vi) => {
        const a = new Float64Array(grid.n);
        for (let k = 0; k < grid.n; k += 1) {
          const i = grid.iIdx[k], j = grid.jIdx[k];
          // the same analysis for every member, plus a small different nudge for each member
          a[k] = clim(v.name, grid.lats[k], grid.lons[k], t0) + amp * v.spread0 * gauss(seed, vi, i, j, 7777) + amp * v.spread0 * 0.35 * gauss(seed, vi, i, j, member, 0);
        }
        state[v.name] = a;
      });
      return state;
    },
    step({ state, grid, initTime, member, leadStep }) {
      const t0 = Date.parse(initTime);
      const tNow = t0 + leadStep * stepMs;
      const tPrev = tNow - stepMs;
      const next = {};
      VARS.forEach((v, vi) => {
        const a = new Float64Array(grid.n);
        const prev = state[v.name];
        const kick = amp * v.sigma * Math.sqrt(1 - damp * damp);
        for (let k = 0; k < grid.n; k += 1) {
          const i = grid.iIdx[k], j = grid.jIdx[k];
          a[k] = clim(v.name, grid.lats[k], grid.lons[k], tNow) + damp * (prev[k] - clim(v.name, grid.lats[k], grid.lons[k], tPrev)) + kick * gauss(seed, vi, i, j, member, leadStep);
        }
        next[v.name] = a;
      });
      return next;
    },
  };
}
