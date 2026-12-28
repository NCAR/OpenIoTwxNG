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
export const MRT_WINDOW_MIN = 60;
/** The globe is averaged over this many minutes (centred): shorter than the wind, because a real fall in the globe means shade. */
export const MRT_GLOBE_WINDOW_MIN = 20;
/** The globe lags the radiation it sits in by about this many minutes (an estimate, not measured): its momentum is added at this scale. */
export const MRT_GLOBE_LEAD_MIN = 4;
/** Half the number of minutes the globe's rate of change is fitted over. */
export const MRT_SLOPE_HALF_MIN = 12;
/** When the globe is this many degrees warmer than the air, it counts as fully heated by the sun whatever the sun's height. */
export const MRT_GLOBE_WARM_K = 4;
/** The finished line is averaged once more, twice, over this many minutes either side. */
export const MRT_FINAL_SMOOTH_MIN = 20;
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
 * 3. Time-of-day correction (the lab's rule, NOT fitted to a reference instrument): at night the MRT is the air temperature; in
 *    daylight only MRT_DAY_SCALE of the amount it is above the air is kept, weighted by the height of the sun, so the pressing
 *    down grows toward noon and shrinks toward evening. The globe sensor reads far too hot for a December day, so the raw MRT
 *    (and the globe) overshoot; with the scale at 0.25 the December peaks are about 35 °C.
 */
export const MRT_DAY_SCALE = 0.25;
/** The lowest-of window is 11 minutes wide (5 either side): an episode shorter than that is cancelled, a rise that lasts passes through. */
export const SPIKE_HALF_WINDOW_MIN = 5;
/**
 * The averaged MRT is never lower than this share of the way from the air temperature up to the (averaged) globe temperature.
 * (The globe itself reads too hot, so the floor is a share of the way, not the globe itself.)
 */
export const MRT_GLOBE_FLOOR_SHARE = 0.6;
export function mrtFloor(globe: number, air: number | null): number | null {
  if (air === null) return null;
  return globe > air ? air + MRT_GLOBE_FLOOR_SHARE * (globe - air) : null;
}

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

/** The corrected value: the air temperature plus MRT_DAY_SCALE of the amount the MRT is above it, by `weight` (0 at night, 1 at solar noon). */
export function correctMrtForTime(mrt: number, airC: number | null, weight: number): number {
  const air = airC ?? mrt;
  return air + weight * MRT_DAY_SCALE * (mrt - air);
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

export type FineMrtPoint = { t: number; mrt: number | null; air: number | null; globe?: number | null; wind?: number | null };
export type AveragedMrtPoint = { t: string; /** after the filter and the 15-minute mean, before the time-of-day correction */ raw: number; avg: number; min: number; max: number; n: number };

/**
 * The averaged MRT: per-minute globe, air and wind in, a smooth line out.
 *
 * - Wind and air are averaged over MRT_WINDOW_MIN minutes centred on each point (only up to the newest reading at the live end):
 *   the wind changes second to second while the globe cannot follow, so only its average means anything.
 * - The globe is followed closely instead: averaged over MRT_GLOBE_WINDOW_MIN minutes, and over 11 minutes when that is cooler, so
 *   a fall (shade) is followed sooner than a rise.
 * - In daylight the globe's momentum is added: it lags the radiation it is in by about MRT_GLOBE_LEAD_MIN minutes, so the
 *   temperature it is heading for is the globe now plus that many minutes of its rate of change. While it heats the MRT is
 *   above the globe by that much more; when it cools in shade the MRT falls with it.
 * - The formula is applied once, then the time-of-day correction. Its weight is the sun's height, or, if the globe is clearly
 *   warmer than the air (it is being heated, as at sunrise when the sun is still low), the globe's excess over the air.
 * Stations without the three inputs average their own MRT instead. `place` is the station's latitude and longitude; without it
 * the time-of-day correction and the globe's momentum are skipped.
 */
export function averagedMrtLine(minutes: FineMrtPoint[], place: { lat: number; lon: number } | null, window = MRT_WINDOW_MIN): AveragedMrtPoint[] {
  const centred = (t: number, halfMs: number, pick: (p: FineMrtPoint) => number | null | undefined, from: number): { mean: number | null; n: number; next: number } => {
    let k = from;
    while (k < minutes.length && minutes[k].t < t - halfMs) k++;
    let s = 0;
    let n = 0;
    for (let j = k; j < minutes.length && minutes[j].t <= t + halfMs; j++) {
      const v = pick(minutes[j]);
      if (v != null && Number.isFinite(v)) {
        s += v;
        n += 1;
      }
    }
    return { mean: n ? s / n : null, n, next: k };
  };
  // The globe's rate of change (degrees per minute) at each minute: the slope of a straight line through the globe readings around it,
  // then averaged over 11 minutes. (A difference of two averages is far too noisy: the globe sensor jumps by a degree from minute to minute.)
  const slope = minutes.map((_, i) => {
    let n = 0, sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (let j = Math.max(0, i - MRT_SLOPE_HALF_MIN); j <= Math.min(minutes.length - 1, i + MRT_SLOPE_HALF_MIN); j++) {
      const y = minutes[j].globe;
      if (y == null || !Number.isFinite(y)) continue;
      const x = j - i;
      n += 1; sx += x; sy += y; sxy += x * y; sxx += x * x;
    }
    const d = n * sxx - sx * sx;
    return n >= 5 && d > 0 ? (n * sxy - sx * sy) / d : 0;
  });
  const out: AveragedMrtPoint[] = [];
  const floors: (number | null)[] = [];
  let lw = 0;
  let lg = 0;
  let ld = 0;
  for (let i = 0; i < minutes.length; i++) {
    const t = minutes[i].t;
    const g = centred(t, (MRT_GLOBE_WINDOW_MIN / 2) * 60_000, (p) => p.globe, lg);
    lg = g.next;
    const gd = centred(t, 5 * 60_000, (p) => p.globe, ld);
    ld = gd.next;
    const a = centred(t, (window / 2) * 60_000, (p) => p.air, lw);
    lw = a.next;
    const w = centred(t, (window / 2) * 60_000, (p) => p.wind, 0);
    const m = centred(t, (window / 2) * 60_000, (p) => p.mrt, 0);
    const globe = g.mean !== null && gd.mean !== null ? Math.min(g.mean, gd.mean) : g.mean;
    const sun = place ? daylightWeight(new Date(t), place.lat, place.lon) : 0;
    let lead = 0;
    if (sun > 0) {
      let s = 0;
      let c = 0;
      for (let j = Math.max(0, i - 5); j <= Math.min(minutes.length - 1, i + 5); j++) {
        s += slope[j];
        c += 1;
      }
      lead = MRT_GLOBE_LEAD_MIN * Math.max(-1, Math.min(1, s / c));
    }
    const globeLed = globe !== null ? globe + lead : null;
    let raw: number | null = null;
    let n = 0;
    if (globeLed !== null && a.mean !== null && w.mean !== null) {
      raw = mrtFormula(globeLed, a.mean, w.mean);
      n = Math.min(g.n, a.n, w.n);
    }
    if (raw === null && m.mean !== null) {
      raw = m.mean;
      n = m.n;
    }
    if (raw === null) continue;
    let value = raw;
    if (place) {
      const heated = sun > 0 && globeLed !== null && a.mean !== null ? Math.max(0, Math.min(1, (globeLed - a.mean) / MRT_GLOBE_WARM_K)) : 0;
      value = correctMrtForTime(raw, a.mean, Math.max(sun, heated));
    }
    out.push({ t: new Date(t).toISOString(), raw, avg: value, min: value, max: value, n });
    floors.push(globe !== null && a.mean !== null ? mrtFloor(globe, a.mean) : null);
  }
  // A last smoothing, twice, over MRT_FINAL_SMOOTH_MIN minutes either side, so the line is a calm curve.
  for (let pass = 0; pass < 2; pass++) {
    const src = out.map((p) => p.avg);
    const times = out.map((p) => new Date(p.t).getTime());
    let lo = 0;
    for (let i = 0; i < out.length; i++) {
      while (times[lo] < times[i] - MRT_FINAL_SMOOTH_MIN * 60_000) lo++;
      let sum = 0;
      let c = 0;
      for (let j = lo; j < out.length && times[j] <= times[i] + MRT_FINAL_SMOOTH_MIN * 60_000; j++) {
        sum += src[j];
        c += 1;
      }
      out[i].avg = sum / c;
    }
  }
  // never below a share of the way from the air to the globe: the correction must not drag it under
  out.forEach((p, i) => {
    const fl = floors[i];
    if (fl !== null && p.avg < fl) p.avg = fl;
    p.min = p.avg;
    p.max = p.avg;
  });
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
    out.push({ t: k * 60_000, mrt, air, globe: g.get(k) ?? null, wind: w.get(k) ?? null });
  }
  return out;
}
