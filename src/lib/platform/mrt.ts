/**
 * The averaged mean radiant temperature (MRT) shown beside the live one on a station page.
 *
 * The station sends an MRT every few seconds; the globe behind it takes about 15 minutes to respond, so the raw numbers flicker
 * while the real value does not. The board therefore also shows the average of the last 15 minutes, with a correction applied.
 *
 * THE CORRECTION IS A PLACEHOLDER. It is not fitted to any measurement: there is no side-by-side run of this station's globe
 * with a reference instrument yet. Until there is, the board says "provisional" next to it. When real numbers exist, change
 * the two numbers below (calibrated = factor × average + offset) and set `provisional` to false.
 */
export const MRT_WINDOW_MIN = 15;
export const MRT_CALIBRATION = { factor: 0.97, offset: 0.5, provisional: true } as const;
/** Fewer readings than this in the window is too little to average. */
export const MRT_MIN_READINGS = 3;
/** The variable names a station may use for MRT (the same ones the plain-language summary reads). */
export const MRT_KEYS = ["mrt_c", "mrt"] as const;

export type MrtAverage = {
  /** The variable the average was taken from. */
  key: string;
  /** Average of the last MRT_WINDOW_MIN minutes, before any correction. */
  avg: number;
  n: number;
  /** The average with the correction applied. */
  calibrated: number;
  provisional: boolean;
};

export function calibrateMrt(avg: number, c: { factor: number; offset: number } = MRT_CALIBRATION): number {
  return c.factor * avg + c.offset;
}

/** From a raw window average and a count, the figure for the board, or null when there are too few readings. */
export function mrtAverage(key: string, avg: number | null | undefined, n: number): MrtAverage | null {
  if (avg == null || !Number.isFinite(avg) || n < MRT_MIN_READINGS) return null;
  return { key, avg, n, calibrated: calibrateMrt(avg), provisional: MRT_CALIBRATION.provisional };
}
