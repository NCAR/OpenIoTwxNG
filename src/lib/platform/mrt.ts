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
