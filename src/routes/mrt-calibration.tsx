import { createFileRoute, Link } from "@tanstack/react-router";
import {
  MRT_DAY_SCALE,
  MRT_FINAL_SMOOTH_MIN,
  MRT_GLOBE_FLOOR_SHARE,
  MRT_GLOBE_LEAD_MIN,
  MRT_GLOBE_WINDOW_MIN,
  MRT_WINDOW_MIN,
} from "@/lib/platform/mrt";

export const Route = createFileRoute("/mrt-calibration")({
  head: () => ({ meta: [{ title: "How Avg MRT is calibrated | OpenIoTwx" }] }),
  component: MrtCalibrationPage,
});

function MrtCalibrationPage() {
  return (
    <main id="content" className="mx-auto max-w-3xl px-4 py-8">
      <p className="text-sm text-kelp-deep">Documentation</p>
      <h1 className="mt-2 font-display text-4xl sm:text-5xl">How Avg MRT is averaged and calibrated</h1>
      <p className="mt-4 text-muted">
        The Avg MRT on a station page is the mean radiant temperature (MRT) after it has been averaged and corrected for the time of day.
        This page explains each step so the number can be checked, questioned and improved.
      </p>

      <section className="mt-8 rounded-2xl border border-line bg-card p-5">
        <h2 className="font-display text-2xl">Why not just show the station's MRT?</h2>
        <p className="mt-2 text-sm text-muted">
          The station computes MRT from three readings: the black-globe temperature, the air temperature and the wind speed. Wind speed
          matters a lot in that formula, and a short gust changes the result by tens of degrees while the globe itself hardly moves. The
          raw MRT therefore flickers. The globe, on the other hand, is the part that really feels the sun, so a real rise or fall of
          the globe (sunrise, shade, a cloud) has to show up in the result.
        </p>
      </section>

      <section className="mt-4 rounded-2xl border border-line bg-card p-5">
        <h2 className="font-display text-2xl">The steps</h2>
        <ol className="mt-2 list-decimal space-y-3 pl-5 text-sm text-muted">
          <li>
            <strong className="text-ink">One reading per minute.</strong> Globe, air and wind readings are averaged into one value per minute. The air
            sensor reports less often, so its last value is carried forward for up to 10 minutes.
          </li>
          <li>
            <strong className="text-ink">Wind and air are averaged over about {MRT_WINDOW_MIN} minutes</strong> (centred on each moment). This removes the gust
            effect.
          </li>
          <li>
            <strong className="text-ink">The globe is followed more closely.</strong> It is averaged over {MRT_GLOBE_WINDOW_MIN} minutes, and over 11 minutes
            when that is cooler, so a drop of the globe (shade) is seen quickly.
          </li>
          <li>
            <strong className="text-ink">The globe's rate of change is added in daylight.</strong> A globe takes a few minutes to catch up with the radiation
            it sits in, so while it is rising or falling fast, its value is moved ahead by about {MRT_GLOBE_LEAD_MIN} minutes of that trend. This is
            why the line is already high in the early morning while the globe is still warming up, and falls soon after the sun is blocked.
          </li>
          <li>
            <strong className="text-ink">The standard formula</strong> (ISO 7726, globe diameter 38 mm, emissivity 0.95) turns the averaged globe, air and
            wind into an MRT.
          </li>
          <li>
            <strong className="text-ink">The correction for the time of day.</strong> At night the MRT is set to the air temperature. In daylight only
            {" "}{Math.round(MRT_DAY_SCALE * 100)}% of the amount it is above the air temperature is kept, in proportion to the height of the sun: no pressing down at
            sunrise and sunset, the full effect at solar noon. The globe sensor reads far too hot for a winter day, so without this the
            line reaches about 60 °C; with it the December peaks are about 35 °C. The sun's height is computed from the station's latitude, longitude and the date. The same weight is also applied
            when the globe is clearly warmer than the air, whatever the sun's height.
          </li>
          <li>
            <strong className="text-ink">A last smoothing</strong> over {MRT_FINAL_SMOOTH_MIN} minutes either side, applied twice, so the line is a calm curve (it also means a change shows up a little later than it happened).
          </li>
          <li>
            <strong className="text-ink">A floor.</strong> The result is never lower than {Math.round(MRT_GLOBE_FLOOR_SHARE * 100)}% of the way from the air temperature up to the
            globe temperature, so a real warming or shade drop of the globe is always followed.
          </li>
        </ol>
      </section>

      <section className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-5">
        <h2 className="font-display text-2xl">What this is, and what it is not</h2>
        <p className="mt-2 text-sm text-ink">
          The time-of-day correction is an empirical rule set by the lab (night equal to the air temperature, only {Math.round(MRT_DAY_SCALE * 100)}% of the heat above the air kept at solar noon). It has
          not been fitted to a side-by-side run with a reference instrument. Treat the value as an averaged, corrected estimate, and use the
          raw MRT variable when you need the uncorrected numbers. When a reference comparison exists, only the constants in
          <code className="mx-1 rounded bg-paper-deep px-1">src/lib/platform/mrt.ts</code> need to change.
        </p>
      </section>

      <p className="mt-6 text-sm">
        <Link to="/stations" className="text-kelp underline underline-offset-4">
          Back to the stations
        </Link>
      </p>
    </main>
  );
}
