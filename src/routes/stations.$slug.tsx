import { isStale, summarize } from "@/lib/platform/summary";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CopyBlock, Notice, ParamPicker, StatusDot, btnGhost, btnPrimary } from "@/components/platform-ui";
import { chordsSyncNow, editStation, getStationSharing, listVariables, newKey, removeStation, setStationParams, setStationSharing, stationView } from "@/lib/platform/api";
import { LinkShare } from "@/components/plan-share";
import { SharingRecord } from "@/components/sharing-record";
import { ago, useAsync } from "@/lib/platform/hooks";
import { metricInfo, RANGES, type Range } from "@/lib/platform/metrics";
import { cn } from "@/lib/utils";
import { confirmDialog } from "@/components/confirm-dialog";
import { openFlasherForStation } from "@/lib/wizard/flash-handoff";
import { GdexPanel } from "@/components/gdex-panel";
import { MultiChart, seriesColor } from "@/components/multi-chart";
import { PlaceForm } from "@/components/location-fields";
import { SelectBox } from "@/components/select-box";
import { MRT_AVG_KEY, MRT_DAY_OFFSET } from "@/lib/platform/mrt";

export const Route = createFileRoute("/stations/$slug")({
  head: () => ({ meta: [{ title: "Station | OpenIoTwx" }] }),
  // ?share=<secret> is the owner's view-only link: it opens a private station for whoever has it, until the owner turns it off.
  validateSearch: (s: Record<string, unknown>): { share?: string } => ({ ...(typeof s.share === "string" && s.share ? { share: s.share.slice(0, 64) } : {}) }),
  component: StationPage,
});

function StationPage() {
  const { slug } = Route.useParams();
  const { share } = Route.useSearch();
  const navigate = useNavigate();
  const [range, setRange] = useState<Range>("24h");
  const [picked, setPicked] = useState<string[]>([]);
  const [sort, setSort] = useState<"az" | "za" | "new">("az"); // the order of the tiles on the board: A to Z unless the reader chooses otherwise
  const slots = useRef<Record<string, number>>({}); // which palette colour each variable on the chart has
  const [newApiKey, setNewApiKey] = useState<string | null>(null);
  // What the reader picked (the variables on the chart and the time range) is remembered in this browser, per station, so a refresh keeps it.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    setRestored(false);
    try {
      const saved = JSON.parse(localStorage.getItem(`station-board:${slug}`) ?? "null") as { range?: string; picked?: unknown } | null;
      if (saved && typeof saved.range === "string" && saved.range in RANGES) setRange(saved.range as Range);
      if (saved && (saved as { sort?: string }).sort && ["az", "za", "new"].includes((saved as { sort: string }).sort)) setSort((saved as { sort: "az" | "za" | "new" }).sort);
      if (saved && Array.isArray(saved.picked)) setPicked(saved.picked.filter((x): x is string => typeof x === "string").slice(0, 6));
    } catch {
      // unreadable or blocked storage: start fresh
    }
    setRestored(true);
  }, [slug]);
  useEffect(() => {
    if (!restored) return;
    try {
      localStorage.setItem(`station-board:${slug}`, JSON.stringify({ range, picked, sort }));
    } catch {
      // storage full or blocked: the choice simply is not remembered
    }
  }, [slug, restored, range, picked, sort]);
  const view = useAsync(() => stationView({ data: { slug, range, metrics: picked, share } }), [slug, range, picked.join(","), share], 20000);

  if (view.loading && !view.data) return <p className="mx-auto max-w-5xl px-4 py-16 text-muted">Loading station…</p>;
  if (!view.data) {
    return (
      <main id="content" className="mx-auto max-w-5xl px-4 py-8">
        <h1 className="font-display text-4xl">Station not found</h1>
        <p className="mt-3 text-muted">
          It may be private, or it may have been removed. If it's yours, sign in first. If you were sent a link, it may have been turned off: ask for a new one.
        </p>
        <Link to="/stations" className={`${btnGhost} mt-6`}>
          See public stations
        </Link>
      </main>
    );
  }

  const { station, multi, canEdit, viaLink, mrt } = view.data;
  const metrics = Object.entries(station.last_values).sort((a, b) =>
    sort === "new" ? new Date(b[1].t).getTime() - new Date(a[1].t).getTime() || metricInfo(a[0]).label.localeCompare(metricInfo(b[0]).label, undefined, { sensitivity: "base", numeric: true })
    : (sort === "za" ? -1 : 1) * metricInfo(a[0]).label.localeCompare(metricInfo(b[0]).label, undefined, { sensitivity: "base", numeric: true }),
  );
  // The chart's default is the first variable in the station's own order, not the sorted one, so sorting the board never changes the chart.
  // The averaged MRT can be put on the chart like a variable: it is listed last, so the chart's default variable is unchanged.
  const names = [...Object.keys(station.last_values), ...(mrt ? [MRT_AVG_KEY] : [])];
  // The variables on the chart: what the reader picked, or the first one until they pick.
  const shown = picked.filter((k) => names.includes(k));
  const chosen = shown.length ? shown : names.slice(0, 1);
  // Each variable on the chart gets its own colour from the fixed palette: the first free one, kept while it stays on the chart, so no
  // two variables ever share a colour and the others do not change colour when one is added or removed.
  for (const k of Object.keys(slots.current)) if (!chosen.includes(k)) delete slots.current[k];
  const taken = new Set(Object.values(slots.current));
  for (const k of chosen) {
    if (slots.current[k] !== undefined) continue;
    let n = 0;
    while (taken.has(n)) n += 1;
    slots.current[k] = n;
    taken.add(n);
  }
  const colorOf = (k: string) => seriesColor(slots.current[k] ?? 0);
  const toggle = (k: string) => setPicked(chosen.includes(k) ? (chosen.length > 1 ? chosen.filter((x) => x !== k) : chosen) : [...chosen, k].slice(0, 6));
  const summary = summarize(station.last_values, Date.now(), mrt ? (mrt.calibrated ?? mrt.avg) : null);
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  async function act<T>(fn: () => Promise<T>, done?: string): Promise<T | undefined> {
    try {
      const r = await fn();
      if (done) toast.success(done);
      void view.reload();
      return r;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't work");
    }
  }

  return (
    <main id="content" className="mx-auto max-w-5xl px-4 py-8">
      {view.error ? <Notice>{view.error}</Notice> : null}
      <p className="text-sm text-kelp-deep">
        <Link to={canEdit ? "/account" : "/stations"}>{canEdit ? "My system" : "Stations"}</Link> /
      </p>
      <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-4xl">{station.name}</h1>
        <StatusDot station={station} />
      </div>
      {station.description ? <p className="mt-2 max-w-2xl text-muted">{station.description}</p> : null}
      <p className="mt-1 text-sm text-muted">
        {station.is_public ? "Shared publicly" : "Private"} · last heard {ago(station.last_seen_at)}
        {station.latitude != null && station.longitude != null
          ? ` · ${station.latitude.toFixed(3)}, ${station.longitude.toFixed(3)}`
          : ""}
      </p>

      {summary.length ? (
        <p className="mt-5 max-w-2xl rounded-2xl border border-line bg-card p-4 text-sm" aria-label="Conditions right now">
          <span className="font-medium">Right now: </span>
          {summary.join(" ")}
        </p>
      ) : null}

      {metrics.length ? (
        <div className="mt-6 flex items-center justify-end gap-2 text-sm text-muted">
          <span>Sort</span>
          <SelectBox
            label="Sort the readings"
            className="min-h-9 w-auto min-w-36 rounded-full px-3 text-sm"
            value={sort}
            onChange={(v) => setSort(v as "az" | "za" | "new")}
            options={[
              { value: "az", label: "A to Z" },
              { value: "za", label: "Z to A" },
              { value: "new", label: "Newest first" },
            ]}
          />
        </div>
      ) : null}

      {metrics.length ? (
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
          {metrics.map(([k, x]) => {
            const m = metricInfo(k);
            const on = chosen.includes(k);
            const old = isStale(x.t); // not heard for over 30 minutes: shown in grey
            return (
              <button
                key={k}
                type="button"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/x-metric", k);
                  e.dataTransfer.effectAllowed = "copy";
                }}
                onClick={() => toggle(k)}
                aria-pressed={on}
                title="Click to add or remove it from the chart, or drag it onto the chart"
                className={cn("relative cursor-grab rounded-xl border bg-card px-2.5 py-2 text-left active:cursor-grabbing", on ? "border-2 border-kelp" : "border-line")}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 break-words text-[11px] leading-tight text-muted" title={m.label}>{m.label}</p>
                  {on ? <span className="mt-0.5 size-3 shrink-0 rounded-full" style={{ background: colorOf(k) }} aria-hidden /> : null}
                </div>
                <p className={cn("mt-0.5 font-display text-lg leading-tight tabular-nums", old && "text-muted/60")} title={old ? "Last reading is more than 30 minutes old" : undefined}>
                  {Math.round(x.v * 100) / 100}
                  <span className="ml-1 text-xs text-muted">{m.unit}</span>
                </p>
                <p className="text-[11px] leading-tight text-muted">{ago(x.t)}</p>
              </button>
            );
          }).flatMap((tile, i) => {
            // The averaged MRT sits right after the live MRT tile.
            const k = metrics[i][0];
            if (!mrt || k !== mrt.key) return [tile];
            return [
              tile,
              <div
                key={`${k}-avg`}
                className={cn("relative rounded-xl border bg-card px-2.5 py-2 text-left", chosen.includes(MRT_AVG_KEY) ? "border-2 border-kelp" : "border-line")}
              >
              <button
                type="button"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/x-metric", MRT_AVG_KEY);
                  e.dataTransfer.effectAllowed = "copy";
                }}
                onClick={() => toggle(MRT_AVG_KEY)}
                aria-pressed={chosen.includes(MRT_AVG_KEY)}
                className="block w-full cursor-grab text-left active:cursor-grabbing"
                title={`Averaged and calibrated mean radiant temperature (${mrt.n} readings).${mrt.calibrated != null ? ` ${Math.round(mrt.avg * 10) / 10} °C before the time-of-day correction.` : ""} Click to add or remove it from the chart, or drag it onto the chart.`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 break-words text-[11px] leading-tight text-muted">{mrt.calibrated != null ? "Avg MRT cal" : "Avg MRT"}</p>
                  {chosen.includes(MRT_AVG_KEY) ? <span className="mt-0.5 size-3 shrink-0 rounded-full" style={{ background: colorOf(MRT_AVG_KEY) }} aria-hidden /> : null}
                </div>
                <p className="mt-0.5 font-display text-lg leading-tight tabular-nums">
                  {Math.round((mrt.calibrated ?? mrt.avg) * 10) / 10}
                  <span className="ml-1 text-xs text-muted">°C</span>
                </p>
              </button>
              <p className="text-[11px] leading-tight text-muted">
                averaged and{" "}
                <Link to="/mrt-calibration" className="text-kelp underline underline-offset-2">
                  calibrated
                </Link>
              </p>
              </div>,
            ];
          })}
        </div>
      ) : (
        <p className="mt-6 rounded-2xl border border-line bg-card p-4 text-sm text-muted">
          Nothing received yet.{" "}
          {canEdit ? "Use the key you were given (or make a new one below) to send a first reading." : ""}
        </p>
      )}

      {chosen.length ? (
        <section className="mt-6">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-xl">{chosen.map((k) => metricInfo(k).label).join(" · ")}</h2>
              <p className="text-xs text-muted">Click variables above to add them (up to 6), or drag one onto the chart.</p>
            </div>
            <div className="flex gap-1" role="group" aria-label="Time range">
              {(Object.keys(RANGES) as Range[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={r === range}
                  onClick={() => setRange(r)}
                  className={cn(
                    "min-h-9 rounded-full px-3 text-xs",
                    r === range ? "bg-kelp text-paper" : "border border-line bg-card",
                  )}
                >
                  {RANGES[r].label}
                </button>
              ))}
            </div>
          </div>
          <MultiChart
            data={multi}
            order={chosen.filter((k) => multi[k])}
            colorOf={colorOf}
            hours={RANGES[range].hours}
            onDropMetric={(k) => names.includes(k) && !chosen.includes(k) && setPicked([...chosen, k].slice(0, 6))}
          />
          {viaLink ? null : <Downloads station={station} hours={RANGES[range].hours} />}
        </section>
      ) : null}

      {canEdit ? (
        <section className="mt-10 rounded-2xl border border-line bg-card p-5">
          <h2 className="font-display text-xl">Manage</h2>
          {station.source === "chords" && station.remote ? (
            <div className="mt-1 text-sm text-muted">
              <p>
                Imported from {station.remote.portal}, instrument {station.remote.instrumentId}. Last update{" "}
                {ago(station.remote.lastSync ?? null)}, checked every {station.remote.everyMin ?? 15} min.
              </p>
              {station.remote.lastError ? <p className="mt-1 text-copper">Last problem: {station.remote.lastError}</p> : null}
              <button
                className={`${btnGhost} mt-3`}
                onClick={() =>
                  act(async () => {
                    const r = await chordsSyncNow({ data: { id: station.id } });
                    toast.success(`Pulled ${r.rows} values`);
                  })
                }
              >
                Update now
              </button>
            </div>
          ) : (
            <p className="mt-1 text-sm text-muted">
              Key {station.api_key_hint}… · CHORDS instrument id {station.chords_id} · limit {station.rate_limit_per_min} uploads a minute
              {station.status === "disabled" ? " · disabled by an administrator" : ""}
            </p>
          )}
          <LocationEditor station={station} onSaved={() => void view.reload()} />
          {station.source === "device" ? (
            <GatewayPanel
              station={station}
              onSave={(gatewayId) => act(() => editStation({ data: { id: station.id, gatewayId } }), gatewayId ? "Device ID saved" : "Device ID cleared")}
            />
          ) : null}
          {canEdit && station.source !== "chords" ? <StationSharePanel station={station} /> : null}
          {station.source === "chords" ? (
            <p className="mt-4 rounded-xl bg-paper-deep p-3 text-sm text-muted">
              This is a private view of an instrument on another CHORDS portal. Its data belongs to the portal that publishes it, so it can't be shared or added to the NCAR network from here.
            </p>
          ) : (
          <NcarPanel station={station} onChange={(on) => act(() => editStation({ data: { id: station.id, ncarNetwork: on } }), on ? "Joined the NCAR network" : "Left the NCAR network")} />
          )}
          {station.source === "device" ? <GdexPanel stationId={station.id} /> : null}
          {canEdit && station.source === "device" ? (
            <SharingRecord key={`${station.ncar_network}-${station.gdex_consent}-${station.gdex_consent_at}-${station.ncar_joined_at}`} stationId={station.id} />
          ) : null}
          {station.source === "device" ? <ParamsEditor station={station} onSaved={() => void view.reload()} /> : null}
          <div className="mt-4 flex flex-wrap gap-2">
            {station.source !== "chords" || station.is_public ? (
            <button
              className={btnGhost}
              onClick={() =>
                act(
                  () => editStation({ data: { id: station.id, isPublic: !station.is_public } }),
                  station.is_public ? "Now private" : "Now shared publicly",
                )
              }
            >
              {station.is_public ? "Make private" : "Share publicly"}
            </button>
            ) : null}
            {station.source === "device" ? (
            <button
              className={btnGhost}
              onClick={async () => {
                if (!(await confirmDialog({ title: "Make a new key?", message: "The station stops uploading until you put the new key on it.", confirmLabel: "Make new key" }))) return;
                const key = await act(() => newKey({ data: { id: station.id } }));
                if (key) setNewApiKey(key);
              }}
            >
              New API key
            </button>
            ) : null}
            {station.source === "device" && canEdit ? (
            <button
              className={btnPrimary}
              onClick={async () => {
                if (
                  station.last_seen_at &&
                  !(await confirmDialog({
                    title: "Flash a board with a new key?",
                    message: "This makes a new key for the station. A board flashed earlier stops uploading until it is flashed again.",
                    confirmLabel: "Continue",
                  }))
                )
                  return;
                const key = await act(() => newKey({ data: { id: station.id } }));
                if (!key) return;
                // The flasher gets the station name, this site and the key inside this browser tab (the key is never put in the address).
                if (!openFlasherForStation({ slug: station.slug, key })) toast.error("This browser would not keep the settings for the flasher. Use New API key and copy it instead.");
              }}
            >
              Flash a board for this station
            </button>
            ) : null}
            <button
              className={btnGhost}
              onClick={async () => {
                const imported = station.source === "chords";
                if (!(await confirmDialog(imported
                  ? { title: "Remove this station?", message: `${station.name} is removed from your account along with the data copied here. The instrument and its data on the CHORDS portal are not affected.`, confirmLabel: "Remove station", danger: true }
                  : { title: "Delete this station?", message: `${station.name} and all its data will be deleted. This can't be undone.`, confirmLabel: "Delete station", danger: true }))) return;
                await removeStation({ data: { id: station.id } });
                void navigate({ to: "/account" });
              }}
            >
              Delete
            </button>
          </div>
          {newApiKey ? (
            <>
              <CopyBlock label="New API key (shown once)" text={newApiKey} />
              <CopyBlock
                label="Test it"
                text={`curl -X POST ${origin}/api/ingest -H "x-api-key: ${newApiKey}" -H "content-type: application/json" -d '{"values":{"temp_c":20}}'`}
              />
            </>
          ) : null}
        </section>
      ) : null}
    </main>
  );
}

type StationData = NonNullable<Awaited<ReturnType<typeof stationView>>>["station"];

function Downloads({ station, hours }: { station: StationData; hours: number }) {
  const [custom, setCustom] = useState({ start: "", end: "" });
  const range = custom.start ? `start=${custom.start}&end=${custom.end || new Date().toISOString().slice(0, 16)}` : `start=${new Date(Date.now() - hours * 3600_000).toISOString().slice(0, 19)}`;
  const base = `/instruments/${station.chords_id}`;
  const link = "text-kelp underline underline-offset-4";
  return (
    <div className="mt-3 rounded-2xl border border-line bg-card p-4 text-sm">
      <p className="font-medium">Download this data</p>
      <p className="mt-1 text-muted">
        {custom.start ? "Your dates." : "The range shown above."} All variables, one row per time.
      </p>
      <div className="mt-2 flex flex-wrap gap-4">
        <a className={link} href={`${base}.csv?${range}`}>CSV</a>
        <a className={link} href={`${base}.json?${range}`}>JSON</a>
        <a className={link} href={`${base}.geojson?${range}`}>GeoJSON</a>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-muted">
        <label className="flex items-center gap-1">
          From
          <input type="datetime-local" value={custom.start} onChange={(e) => setCustom({ ...custom, start: e.target.value })} className="min-h-9 rounded-lg border border-line bg-paper px-2 text-ink" />
        </label>
        <label className="flex items-center gap-1">
          To
          <input type="datetime-local" value={custom.end} onChange={(e) => setCustom({ ...custom, end: e.target.value })} className="min-h-9 rounded-lg border border-line bg-paper px-2 text-ink" />
        </label>
        {custom.start ? (
          <button type="button" className="text-kelp underline underline-offset-4 transition-colors duration-150 hover:text-kelp-deep" onClick={() => setCustom({ start: "", end: "" })}>
            Use the shown range
          </button>
        ) : null}
      </div>
      <p className="mt-3 text-xs text-muted">
        The same files are available to other programs at <code>{base}.csv</code> (the CHORDS address format).
      </p>
    </div>
  );
}

function ParamsEditor({ station, onSaved }: { station: StationData; onSaved: () => void }) {
  const [vars, setVars] = useState<{ shortname: string; name: string; units: string; category: string }[]>([]);
  const [selected, setSelected] = useState<string[]>(station.expected_metrics);
  const [strict, setStrict] = useState(station.strict_metrics);
  const [busy, setBusy] = useState(false);
  const load = () => void listVariables().then(setVars).catch(() => undefined);
  useEffect(load, []);
  return (
    <details className="mt-5 rounded-xl border border-line bg-paper p-4">
      <summary className="cursor-pointer text-sm font-medium transition-colors duration-150 hover:text-kelp">
        Variables this station reports ({station.expected_metrics.length})
      </summary>
      <p className="mt-2 text-sm text-muted">
        Tick what this station measures. Turn on "only accept these" to reject anything else a device sends.
      </p>
      <div className="mt-3">
        <ParamPicker variables={vars} selected={selected} onChange={setSelected} onCatalogChange={load} />
      </div>
      <label className="mt-4 flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4" checked={strict} onChange={(e) => setStrict(e.target.checked)} />
        Only accept the ticked variables
      </label>
      <button
        type="button"
        className={`${btnPrimary} mt-4`}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await setStationParams({ data: { id: station.id, metrics: selected, strict } });
            toast.success("Saved");
            onSaved();
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Could not save");
          } finally {
            setBusy(false);
          }
        }}
      >
        Save variables
      </button>
    </details>
  );
}

function LocationEditor({ station, onSaved }: { station: StationData; onSaved: () => void }) {
  return (
    <details className="mt-5 rounded-xl border border-line bg-paper p-4" open={station.latitude == null}>
      <summary className="cursor-pointer text-sm font-medium transition-colors duration-150 hover:text-kelp">
        Location {station.latitude != null && station.longitude != null ? `(${station.latitude.toFixed(3)}, ${station.longitude.toFixed(3)}${station.elevation_m != null ? `, ${Math.round(station.elevation_m)} m` : ""})` : "(not set)"}
      </summary>
      <p className="mt-2 text-sm text-muted">
        Where the station is. A forecast is picked for this spot, and the Stations map and downloads carry it. The elevation (metres above sea level) goes into a GDEX release as the station&apos;s altitude, and you can leave it empty.
      </p>
      <div className="mt-3">
        <PlaceForm
          stationId={station.id}
          initial={{ latitude: station.latitude, longitude: station.longitude, elevation: station.elevation_m }}
          onSaved={onSaved}
        />
      </div>
    </details>
  );
}

/** Opting a station into the NCAR research network. It is explicit, reversible and needs a location. */
/** The owner's view-only link for this station: make it, copy it or scan its QR code, replace it, and turn it off when they want. */
function StationSharePanel({ station }: { station: StationData }) {
  const sharing = useAsync(() => getStationSharing({ data: { id: station.id } }), [station.id]);
  const [busy, setBusy] = useState(false);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const state = sharing.data;
  const link = state?.token ? `${origin}/stations/${station.slug}?share=${state.token}` : "";

  async function change(enabled: boolean, renew = false) {
    try {
      await setStationSharing({ data: { id: station.id, enabled, renew } });
      toast.success(enabled ? (renew ? "New link made. The old one no longer works." : "View-only link is on") : "The link is turned off");
      await sharing.reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not change sharing");
    }
  }

  return (
    <section className="mt-4 rounded-xl border border-line bg-paper-deep p-4" aria-labelledby="station-share-title">
      <h3 id="station-share-title" className="font-display text-lg">
        Share a view-only link
      </h3>
      <p className="mt-1 text-sm text-muted">
        Give anyone a link, or a QR code, to see this station and its readings without signing in, for as long as you want. They cannot change
        anything. Turn it off whenever you like and the link stops working at once. This does not make the station public or put it on the NCAR network.
      </p>
      <div className="mt-3">
        {!state ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : state.token ? (
          <LinkShare
            link={link}
            name={station.name}
            subject="station"
            enabled={state.enabled}
            onToggle={(next) => change(next)}
            onRenew={() => change(true, true)}
          />
        ) : (
          <button
            className={btnGhost}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await change(true);
              setBusy(false);
            }}
          >
            Create a view-only link
          </button>
        )}
      </div>
    </section>
  );
}

function NcarPanel({ station, onChange }: { station: StationData; onChange: (on: boolean) => void }) {
  const placed = station.latitude != null && station.longitude != null;
  return (
    <section className="mt-4 rounded-xl border border-line bg-paper-deep p-4">
      <h3 className="font-display text-lg">NCAR research network</h3>
      {station.ncar_network ? (
        <>
          <p className="mt-1 text-sm text-muted">
            This station is part of the network{station.ncar_joined_at ? ` since ${new Date(station.ncar_joined_at).toLocaleDateString()}` : ""}. Its
            readings are shared openly on the network map and with the research hub. You can leave at any time. Leaving also makes the station private again; data already shared stays shared.
          </p>
          <button className={`${btnGhost} mt-3`} onClick={async () => {
              if (await confirmDialog({ title: "Leave the NCAR network?", message: "The station becomes private again, so its page and any link to it stop working for others. Data already shared stays shared.", confirmLabel: "Leave network" })) onChange(false);
            }}>
            Leave the network
          </button>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">
            Want this station to be part of the NCAR research? Joining shares its readings and position openly (it also makes the station public; leaving makes it private again) so
            researchers can use them next to the other stations.
          </p>
          <button className={`${btnPrimary} mt-3`} disabled={!placed} onClick={() => onChange(true)}>
            Join the NCAR network
          </button>
          {!placed ? <p className="mt-2 text-sm text-copper">Set the station's location above first.</p> : null}
        </>
      )}
    </section>
  );
}

/** Links an MQTT device (an Atom Lite, or a Raspberry Pi gateway's station id) to this station, so the MQTT bridge can file its messages here. */
function GatewayPanel({ station, onSave }: { station: StationData; onSave: (gatewayId: string | null) => void }) {
  const input = "min-h-10 w-full rounded-lg border border-line bg-paper px-3 text-sm";
  const [value, setValue] = useState(station.gateway_id ?? "");
  return (
    <details className="group mt-3 rounded-lg border border-line bg-paper-deep px-3 py-2">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium text-muted transition-colors duration-150 hover:text-ink">
        <span aria-hidden="true" className="text-xs transition-transform duration-200 group-open:rotate-90">▶</span>
        Advanced: MQTT device ID
      </summary>
      <p className="mt-2 text-sm text-muted">
        For stations that publish over MQTT instead of uploading with a key. An Atom Lite: enter its device ID (the ID you gave
        the flasher, like <code>m5atom/esp32/aabbffee</code>). A radio station heard by a Raspberry Pi gateway: enter the station
        id the gateway reports (the part after <code>sensors/</code> on the MQTT topic). Its readings will land here.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-1 basis-56 gap-1 text-sm">
          Device ID
          <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="m5atom/esp32/aabbffee" className={input} />
        </label>
        <button className={btnGhost} onClick={() => onSave(value.trim() || null)}>
          Save device ID
        </button>
      </div>
    </details>
  );
}
