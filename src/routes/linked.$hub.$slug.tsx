import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { LineChart } from "@/components/charts";
import { SelectBox } from "@/components/select-box";
import { linkedStation } from "@/lib/platform/federation-api";
import { ago, useAsync } from "@/lib/platform/hooks";
import { metricInfo } from "@/lib/platform/metrics";

export const Route = createFileRoute("/linked/$hub/$slug")({
  head: () => ({ meta: [{ title: "A station at a linked hub | OpenIoTwx" }] }),
  component: LinkedStation,
});

const RANGES = [
  { value: "6h", label: "Last 6 hours" },
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
];

const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1));

/**
 * A station that lives at another, linked hub, seen through this one: its shared latest readings, and a short chart read live from its own
 * hub. Nothing here is copied or stored beyond the hub's regular public list; the station's own page stays at its hub.
 */
function LinkedStation() {
  const { hub, slug } = Route.useParams();
  const [metric, setMetric] = useState<string | undefined>(undefined);
  const [range, setRange] = useState<"6h" | "24h" | "7d">("24h");
  const view = useAsync(() => linkedStation({ data: { hubId: hub, slug, metric, range } }), [hub, slug, metric, range]);
  const v = view.data;

  if (view.loading && !v) return <main id="content" className="mx-auto max-w-4xl px-4 py-8 text-sm text-muted">Loading…</main>;
  if (!v) {
    return (
      <main id="content" className="mx-auto max-w-4xl px-4 py-8">
        <h1 className="font-display text-3xl">Station not found</h1>
        <p className="mt-2 text-sm text-muted">This station is no longer at a linked hub, or the hub was unlinked.</p>
        <Link to="/federation" className="mt-4 inline-block underline">
          Back to Federation
        </Link>
      </main>
    );
  }
  const names = Object.keys(v.station.values);
  const info = v.metric ? metricInfo(v.metric) : null;
  return (
    <main id="content" className="mx-auto max-w-4xl px-4 py-8">
      <p className="text-sm text-kelp-deep">
        <Link to="/federation" className="underline">
          Federation
        </Link>{" "}
        · {v.hub.name}
      </p>
      <h1 className="mt-1 font-display text-4xl">{v.station.name}</h1>
      <p className="mt-1 text-sm text-muted">
        At the linked hub <strong className="text-ink">{v.hub.name}</strong> · {v.station.lat.toFixed(2)}, {v.station.lon.toFixed(2)} ·{" "}
        {v.station.lastSeen ? `reported ${ago(v.station.lastSeen)}` : "no report yet"}
      </p>

      <section className="mt-6" aria-labelledby="now">
        <h2 id="now" className="font-display text-xl">
          Shared readings
        </h2>
        {names.length ? (
          <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {names.slice(0, 12).map((k) => {
              const i = metricInfo(k);
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setMetric(k)}
                  aria-pressed={v.metric === k}
                  className={`rounded-xl border px-3 py-2 text-left transition-colors duration-150 ${v.metric === k ? "border-kelp bg-card" : "border-line bg-card hover:border-kelp"}`}
                >
                  <dt className="text-xs text-muted">{i.label}</dt>
                  <dd className="font-display text-xl tabular-nums">
                    {fmt(v.station.values[k])} <span className="text-sm text-muted">{i.unit}</span>
                  </dd>
                </button>
              );
            })}
          </dl>
        ) : (
          <p className="mt-2 text-sm text-muted">This station has shared no recent readings.</p>
        )}
      </section>

      {v.metric && info ? (
        <section className="mt-6" aria-labelledby="chart">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="chart" className="font-display text-xl">
              {info.label}
            </h2>
            <SelectBox value={range} onChange={(r) => setRange(r as "6h" | "24h" | "7d")} options={RANGES} label="Time range" className="w-48" />
          </div>
          {v.error ? <p className="mt-2 rounded-xl border border-copper bg-card px-4 py-3 text-sm">The hub could not be reached for the chart: {v.error}</p> : null}
          {v.series ? (
            <LineChart
              className="mt-3"
              label={info.label}
              unit={info.unit}
              history={v.series.points.map((p) => ({ t: p.t, v: p.avg }))}
              forecast={[]}
              height={220}
            />
          ) : null}
        </section>
      ) : null}

      <p className="mt-8 text-sm">
        <a href={v.station.url} target="_blank" rel="noopener noreferrer" className="underline">
          Open this station on {v.hub.name} ↗
        </a>
      </p>
      <p className="mt-2 text-xs text-muted">Only what the station's owner shares publicly is shown. The readings and chart belong to {v.hub.name}.</p>
    </main>
  );
}
