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

/*
 * The averaged MRT as shown on the board: spike filter, then the 15-minute average, then a time-of-day correction.
 *
 * 1. Spike filter. Each minute's MRT becomes the LOWEST MRT within 2 minutes before and 2 minutes after it. A spike that lasts
 *    only a minute or two (a gust against a globe that has not responded) is cancelled; a rise that holds for longer than that,
 *    which is the globe really heating, passes through.
 * 2. The mean of the last 15 minutes of that.
 * 3. Time-of-day correction (the lab's rule, NOT fitted to a reference instrument): at solar noon the average is lowered by
 *    MRT_DAY_OFFSET degrees; at night it is the air temperature; in between the weight follows the height of the sun, so the
 *    change grows toward noon and shrinks toward evening.
 */
export const MRT_DAY_OFFSET = 7;
/** The lowest-of window is 11 minutes wide (5 either side): an episode shorter than that is cancelled, a rise that lasts passes through. */
export const SPIKE_HALF_WINDOW_MIN = 5;
/** The averaged MRT is held above the globe's highest reading of the last 15 minutes plus this: in the sun the MRT is above the globe. */
export const MRT_ABOVE_GLOBE = 1.5;
/** The finished line is averaged once more over this many minutes, so that the floor following the globe's wiggles does not show. */
export const MRT_FINAL_SMOOTH_MIN = 10;

const RAD = Math.PI / 180;

/** Sun's declination in degrees for a moment (NOAA-style low-precision formula, good to about 0.01°). */
export function solarDeclinationDeg(date: Date): number {
  const n = (date.getTime() - Date.UTC(2000, 0, 1, 12)) / 86_400_000;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * RAD;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const eps = (23.439 - 4e-7 * n) * RAD;
  return Math.asin(Math.sin(eps) * Math.sin(lambda)) / RAD;
}

/** Height of the sun above the horizon in degrees (negative at night) at a place and moment. */
export function solarElevationDeg(date: Date, latDeg: number, lonDeg: number): number {
  const n = (date.getTime() - Date.UTC(2000, 0, 1, 12)) / 86_400_000;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * RAD;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const eps = (23.439 - 4e-7 * n) * RAD;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda)) / RAD;
  const gmstDeg = (((18.697374558 + 24.06570982441908 * n) % 24) * 15 + 360) % 360;
  const hour = (gmstDeg + lonDeg - ra) * RAD;
  const lat = latDeg * RAD;
  return Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hour)) / RAD;
}

/** 0 at night, 1 at solar noon, following the sun's height in between (relative to that day's noon height). */
export function daylightWeight(date: Date, latDeg: number, lonDeg: number): number {
  const noon = 90 - Math.abs(latDeg - solarDeclinationDeg(date));
  if (noon <= 0) return 0;
  const e = solarElevationDeg(date, latDeg, lonDeg);
  if (e <= 0) return 0;
  return Math.min(1, Math.sin(e * RAD) / Math.sin(noon * RAD));
}

/** The corrected value: by day the average lowered by MRT_DAY_OFFSET, by night the air temperature, blended by `weight`. */
export function correctMrtForTime(mrt: number, airC: number | null, weight: number): number {
  const night = airC ?? mrt;
  return weight * (mrt - MRT_DAY_OFFSET) + (1 - weight) * night;
}

/** Lowest value within `half` points either side of each point; gaps (null) are ignored; a point with nothing near it stays null. */
export function lowestNear(values: (number | null)[], half = SPIKE_HALF_WINDOW_MIN): (number | null)[] {
  return values.map((_, i) => {
    let m: number | null = null;
    for (let j = Math.max(0, i - half); j <= Math.min(values.length - 1, i + half); j++) {
      const v = values[j];
      if (v !== null && Number.isFinite(v) && (m === null || v < m)) m = v;
    }
    return m;
  });
}

export type FineMrtPoint = { t: number; mrt: number | null; air: number | null; globe?: number | null };
export type AveragedMrtPoint = { t: string; /** after the filter and the 15-minute mean, before the time-of-day correction */ raw: number; avg: number; min: number; max: number; n: number };

/**
 * Per-minute MRT (and air, globe) in, the averaged MRT out, one point per input minute that has an answer. `place` is the
 * station's latitude and longitude; without it the time-of-day correction cannot be worked out and is skipped.
 * Steps: lowest of +-5 minutes, 15-minute mean, time-of-day correction, a floor at the globe's highest value of the last 15
 * minutes plus MRT_ABOVE_GLOBE, and last a 10-minute mean so that the floor following the globe's wiggles does not show.
 */
export function averagedMrtLine(minutes: FineMrtPoint[], place: { lat: number; lon: number } | null, window = MRT_WINDOW_MIN): AveragedMrtPoint[] {
  const filtered = lowestNear(minutes.map((m) => m.mrt));
  const pre: { i: number; raw: number; value: number; n: number }[] = [];
  let lo = 0;
  for (let i = 0; i < minutes.length; i++) {
    while (minutes[lo].t <= minutes[i].t - window * 60_000) lo++;
    let s = 0;
    let n = 0;
    let sa = 0;
    let na = 0;
    let gTop = -Infinity;
    for (let j = lo; j <= i; j++) {
      const f = filtered[j];
      if (f !== null) {
        s += f;
        n += 1;
      }
      const a = minutes[j].air;
      if (a !== null && Number.isFinite(a)) {
        sa += a;
        na += 1;
      }
      const gv = minutes[j].globe;
      if (gv != null && Number.isFinite(gv) && gv > gTop) gTop = gv;
    }
    if (!n) continue;
    const raw = s / n;
    const air = na ? sa / na : null;
    let value = place ? correctMrtForTime(raw, air, daylightWeight(new Date(minutes[i].t), place.lat, place.lon)) : raw;
    // never below the globe: the correction must not drag it under, and the globe can rise faster than its own mean
    if (gTop > -Infinity) value = Math.max(value, gTop + MRT_ABOVE_GLOBE);
    pre.push({ i, raw, value, n });
  }
  const out: AveragedMrtPoint[] = [];
  let k = 0;
  for (let p = 0; p < pre.length; p++) {
    const t = minutes[pre[p].i].t;
    while (minutes[pre[k].i].t <= t - MRT_FINAL_SMOOTH_MIN * 60_000) k++;
    let sum = 0;
    for (let q = k; q <= p; q++) sum += pre[q].value;
    const v = sum / (p - k + 1);
    out.push({ t: new Date(t).toISOString(), raw: pre[p].raw, avg: v, min: v, max: v, n: pre[p].n });
  }
  return out;
}

/** One reading series by minute: time in ms (start of the minute) and the mean in that minute. */
export type MinuteSeries = { t: number; v: number }[];

/**
 * The per-minute table the averaged line is made from. Each minute's MRT is the formula on that minute's globe, air and wind
 * (air is carried forward up to 10 minutes, as the air sensor reports less often). Without the three inputs the station's own
 * MRT readings are used instead.
 */
export function minuteGrid(src: { globe?: MinuteSeries; air?: MinuteSeries; wind?: MinuteSeries; mrt?: MinuteSeries }, fromMs: number, toMs: number): FineMrtPoint[] {
  const idx = (s?: MinuteSeries) => new Map((s ?? []).map((p) => [Math.floor(p.t / 60_000), p.v]));
  const g = idx(src.globe);
  const a = idx(src.air);
  const w = idx(src.wind);
  const m = idx(src.mrt);
  const useInputs = Boolean(src.globe && src.air && src.wind);
  const out: FineMrtPoint[] = [];
  let lastAir: number | null = null;
  let lastAirK = -Infinity;
  for (let k = Math.floor(fromMs / 60_000); k <= Math.floor(toMs / 60_000); k++) {
    const av = a.get(k);
    if (av !== undefined) {
      lastAir = av;
      lastAirK = k;
    }
    const air = k - lastAirK <= 10 ? lastAir : null;
    let mrt: number | null = null;
    if (useInputs) {
      const gv = g.get(k);
      const wv = w.get(k);
      if (gv !== undefined && air !== null && wv !== undefined) mrt = mrtFormula(gv, air, wv);
    } else {
      mrt = m.get(k) ?? null;
    }
    out.push({ t: k * 60_000, mrt, air, globe: g.get(k) ?? null });
  }
  return out;
}
