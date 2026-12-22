/**
 * The averaged mean radiant temperature (MRT) shown beside the live one on a station page.
 *
 * The station sends an MRT every few seconds; the globe behind it takes about 15 minutes to respond, so the raw numbers flicker
 * while the real value does not. The board therefore also shows the average of the last 15 minutes.
 *
 * There is NO correction yet: none has been fitted, because there is no side-by-side run of this station's globe with a
 * reference instrument. `MRT_CALIBRATION` is therefore null and the board shows the plain average. When real numbers exist, set it
 * to { factor, offset } (calibrated = factor × average + offset); the board then labels the tile "Avg MRT cal" by itself.
 */
export const MRT_WINDOW_MIN = 15;
export const MRT_CALIBRATION: { factor: number; offset: number } | null = null;
/** Fewer readings than this in the window is too little to average. */
export const MRT_MIN_READINGS = 3;
/**
 * Which of a station's variables is its MRT. Exact names win ("mrt_c", "mrt"); otherwise a name that ends in "mrt", such as
 * "gbt_ws_mrt" (what the RP2040 station's globe board sends) or "mrt_calculated_mrt".
 */
export function findMrtKey(keys: string[]): string | undefined {
  return keys.find((k) => k === "mrt_c") ?? keys.find((k) => k === "mrt") ?? keys.find((k) => /(^|_)mrt(_c)?$/i.test(k));
}

export type MrtAverage = {
  /** The variable the average was taken from. */
  key: string;
  /** Average of the last MRT_WINDOW_MIN minutes, before any correction. */
  avg: number;
  n: number;
  /** The average with the correction applied, or null while no correction has been fitted. */
  calibrated: number | null;
};

export function calibrateMrt(avg: number, c: { factor: number; offset: number } | null = MRT_CALIBRATION): number | null {
  return c ? c.factor * avg + c.offset : null;
}

/** From a raw window average and a count, the figure for the board, or null when there are too few readings. */
export function mrtAverage(key: string, avg: number | null | undefined, n: number): MrtAverage | null {
  if (avg == null || !Number.isFinite(avg) || n < MRT_MIN_READINGS) return null;
  return { key, avg, n, calibrated: calibrateMrt(avg) };
}

/** The key the averaged MRT goes by on the chart. It is worked out from the MRT series, not stored. */
export const MRT_AVG_KEY = "mrt_avg15";

type Pt = { t: string; avg: number; min: number; max: number };

/**
 * The averaged MRT over time, for the chart: each point is the mean of the MRT points in the 15 minutes up to it (with the
 * correction applied, if one is set). Points are equal-sized time buckets, so an equal mean of them is the mean of the window.
 * Where the buckets are an hour wide (long ranges) a window holds only the point itself, so the line is simply the hourly mean.
 */
export function rollingMrtAverage(points: Pt[], minutes = MRT_WINDOW_MIN): Pt[] {
  const ms = minutes * 60_000;
  const times = points.map((p) => new Date(p.t).getTime());
  const out: Pt[] = [];
  let lo = 0;
  for (let i = 0; i < points.length; i++) {
    while (times[lo] <= times[i] - ms) lo++;
    let sum = 0;
    let mn = Infinity;
    let mx = -Infinity;
    for (let j = lo; j <= i; j++) {
      sum += +points[j].avg;
      mn = Math.min(mn, +points[j].min);
      mx = Math.max(mx, +points[j].max);
    }
    const n = i - lo + 1;
    const f = (v: number) => calibrateMrt(v) ?? v;
    out.push({ t: points[i].t, avg: f(sum / n), min: f(mn), max: f(mx) });
  }
  return out;
}

/*
 * MRT from averaged readings.
 *
 * The station works out MRT from the globe, air and wind readings of one moment (ISO 7726, forced or natural convection).
 * The wind reading changes second to second but the globe takes minutes to respond, so a gust gives a "hot" moment that is not
 * real: on the live data a wind step from 0.4 to 1.8 m/s moved the MRT by 40 °C while the globe moved 0.5 °C. The averaged MRT
 * is therefore worked out the other way round: average the three readings over the window first, then apply the formula once.
 * The numbers below are the station firmware's (adafruit-rp2040featherRFM.ino: MRT_GLOBE_DIAMETER_M, MRT_GLOBE_EMISSIVITY).
 */
export const GLOBE = { diameterM: 0.038, emissivity: 0.95 } as const;
const SIGMA = 5.670374419e-8;

/** ISO 7726 MRT in °C from globe, air (both °C) and wind (m/s) - the same formula the station uses. Null when it has no real answer. */
export function mrtFormula(globeC: number, airC: number, windMs: number, d: number = GLOBE.diameterM, eps: number = GLOBE.emissivity): number | null {
  if (![globeC, airC, windMs].every(Number.isFinite) || windMs < 0) return null;
  const hNatural = 1.4 * Math.pow(Math.abs(airC - globeC) / d, 0.25);
  const hForced = windMs > 0 ? (6.3 * Math.pow(windMs, 0.6)) / Math.pow(d, 0.4) : 0;
  const h = Math.max(hNatural, hForced);
  const inner = Math.pow(globeC + 273.15, 4) + (h / (eps * SIGMA)) * (globeC - airC);
  return inner < 0 ? null : Math.pow(inner, 0.25) - 273.15;
}

export type MrtInputs = { globe: string; air: string; wind: string };

/**
 * Which of a station's variables are the three MRT inputs. The RP2040 station uses the TMP117 as the globe, the first BME680 as air
 * and the WS302 for wind, and other stations may name them plainly. Null unless all three are there.
 */
export function findMrtInputs(keys: string[]): MrtInputs | null {
  const globe = keys.find((k) => /^tmp117_temperature$/i.test(k)) ?? keys.find((k) => /(^|_)globe_temp(erature)?(_c)?$/i.test(k));
  const air = keys.find((k) => /^bme680_temperature$/i.test(k)) ?? keys.find((k) => /^(temp_c|temperature)$/i.test(k));
  const wind = keys.find((k) => /(^|_)ws302_ws$/i.test(k)) ?? keys.find((k) => /^(wind_ms|ws)$/i.test(k));
  return globe && air && wind ? { globe, air, wind } : null;
}

function windowMean(points: Pt[], t: number, ms: number): number | null {
  let s = 0;
  let n = 0;
  for (const p of points) {
    const x = new Date(p.t).getTime();
    if (x <= t && x > t - ms) {
      s += +p.avg;
      n += 1;
    }
  }
  return n ? s / n : null;
}

/**
 * The averaged-MRT line for the chart: at each globe point, the mean of each input over the last window, put through the formula.
 * Points where an input has nothing in the window are left out. With hour-wide buckets this is the formula on the hourly means.
 */
export function mrtFromInputs(series: { globe: Pt[]; air: Pt[]; wind: Pt[] }, minutes = MRT_WINDOW_MIN): Pt[] {
  const ms = minutes * 60_000;
  const out: Pt[] = [];
  for (const g of series.globe) {
    const t = new Date(g.t).getTime();
    const tg = windowMean(series.globe, t, ms);
    const ta = windowMean(series.air, t, ms);
    const va = windowMean(series.wind, t, ms);
    if (tg === null || ta === null || va === null) continue;
    const m = mrtFormula(tg, ta, va);
    if (m === null) continue;
    const v = calibrateMrt(m) ?? m;
    out.push({ t: g.t, avg: v, min: v, max: v });
  }
  return out;
}
