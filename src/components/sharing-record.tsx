import { useEffect, useState } from "react";
import { toast } from "sonner";
import { btnGhost, btnPrimary } from "@/components/platform-ui";
import { getSharingRecord, setWithheldVariables } from "@/lib/platform/api";
import { useAsync } from "@/lib/platform/hooks";
import { metricInfo, sensorGroup } from "@/lib/platform/metrics";

type RecordData = NonNullable<Awaited<ReturnType<typeof getSharingRecord>>>;
type Program = "ncar" | "gdex";

const TITLE: Record<Program, string> = { ncar: "NCAR research network", gdex: "GDEX" };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "");
const names = (list: string[]) => (list.length ? list.map((v) => metricInfo(v).label).join(", ") : "none");

/**
 * The station's sharing record: for NCAR and for GDEX, whether the station is shared now and since when, which variables are shared and which
 * are kept back (the owner can change that), and a history that is only ever added to: every join, leave and change, with the date and
 * exactly what was shared and withheld at that moment.
 */
export function SharingRecord({ stationId }: { stationId: string }) {
  const record = useAsync(() => getSharingRecord({ data: { id: stationId } }), [stationId]);
  const data = record.data;
  if (!data) return null;
  return (
    <section className="mt-4 rounded-xl border border-line bg-paper-deep p-4" aria-labelledby="sharing-record-title" data-testid="sharing-record">
      <h3 id="sharing-record-title" className="font-display text-lg">
        What you share, with whom, and when
      </h3>
      <p className="mt-1 text-sm text-muted">
        A record of what you agreed to share with the NCAR research network and with GDEX, and what you kept back. Choose here which variables are not
        shared: public data files, the network map and GDEX releases leave them out. Every change is added to the history below and never removed.
      </p>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {(["ncar", "gdex"] as const).map((p) => (
          <ProgramCard key={p} program={p} stationId={stationId} data={data} onSaved={() => void record.reload()} />
        ))}
      </div>
      <History data={data} />
    </section>
  );
}

function ProgramCard({ program, stationId, data, onSaved }: { program: Program; stationId: string; data: RecordData; onSaved: () => void }) {
  const state = data[program];
  // GDEX takes only what NCAR has: what is withheld from NCAR is withheld from GDEX too, and cannot be chosen again here.
  const fromNcar = program === "gdex" ? data.ncar.withheld : [];
  const [withheld, setWithheld] = useState<string[]>(state.withheld);
  const [busy, setBusy] = useState(false);
  useEffect(() => setWithheld(state.withheld), [state.withheld]);
  const dirty = JSON.stringify([...withheld].sort()) !== JSON.stringify([...state.withheld].sort());
  // The variables, grouped by the sensor that sends them, so a long list is a few short ones.
  const groups = (() => {
    const by = new Map<string, { id: string; label: string; keys: string[] }>();
    for (const v of data.variables) {
      const g = sensorGroup(v);
      const e = by.get(g.id) ?? { ...g, keys: [] };
      e.keys.push(v);
      by.set(g.id, e);
    }
    return [...by.values()].sort((x, y) => (x.id === "station" ? 1 : y.id === "station" ? -1 : x.label.localeCompare(y.label)));
  })();

  async function save() {
    setBusy(true);
    try {
      await setWithheldVariables({ data: { id: stationId, program, withheld } });
      toast.success(state.on ? "Saved, and added to the history" : "Saved. It applies when the station joins");
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-line bg-card p-3" data-testid={`sharing-${program}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="font-medium">{TITLE[program]}</h4>
        <p className={`text-sm ${state.on ? "text-kelp-deep" : "text-muted"}`}>{state.on ? `Shared since ${when(state.since)}` : "Not shared"}</p>
      </div>
      {program === "gdex" && state.on && "steward" in state ? (
        <p className="mt-1 text-xs text-muted">
          Steward {state.steward || "—"} · licence {state.license}
        </p>
      ) : null}
      {data.variables.length ? (
        <fieldset className="mt-3 grid gap-2">
          <legend className="text-xs text-muted">{state.on ? "Variables shared (untick to keep one back)" : "Variables that will be shared when you join (untick to keep one back)"}</legend>
          {groups.map(({ id, label, keys }) => {
            const open = keys.filter((v) => !fromNcar.includes(v));
            const shared = open.filter((v) => !withheld.includes(v));
            const allShared = open.length > 0 && shared.length === open.length;
            return (
              <details key={id} className="rounded-lg border border-line bg-paper px-3 py-2" open={groups.length === 1 || (dirty && keys.some((k) => withheld.includes(k) !== state.withheld.includes(k)))}>
                <summary className="flex cursor-pointer flex-wrap items-baseline justify-between gap-2 text-sm font-medium">
                  <span>{label}</span>
                  <span className="text-xs font-normal text-muted">
                    {shared.length} of {keys.length} shared
                  </span>
                </summary>
                {open.length ? (
                  <button
                    type="button"
                    className="mt-1 text-xs text-kelp underline underline-offset-4"
                    disabled={busy}
                    onClick={() => setWithheld((now) => (allShared ? [...new Set([...now, ...open])] : now.filter((x) => !open.includes(x))))}
                  >
                    {allShared ? "Keep all of these back" : "Share all of these"}
                  </button>
                ) : null}
                <div className="mt-1 grid gap-1.5">
                  {keys.map((v) => {
                    const locked = fromNcar.includes(v);
                    const on = !locked && !withheld.includes(v);
                    return (
                      <label key={v} className={`flex items-center gap-2 text-sm ${locked ? "text-muted" : ""}`} title={v}>
                        <input
                          type="checkbox"
                          className="size-4"
                          checked={on}
                          disabled={locked || busy}
                          onChange={(e) => setWithheld((now) => (e.target.checked ? now.filter((x) => x !== v) : [...now, v]))}
                        />
                        <span>
                          {metricInfo(v).label}
                          {locked ? " · kept back from NCAR, so not in GDEX" : ""}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </details>
            );
          })}
        </fieldset>
      ) : (
        <p className="mt-3 text-sm text-muted">No variables yet. They appear here once the station sends its first reading.</p>
      )}
      {dirty ? (
        <div className="mt-3 flex gap-2">
          <button className={btnPrimary} disabled={busy} onClick={() => void save()}>
            Save my choices
          </button>
          <button className={btnGhost} disabled={busy} onClick={() => setWithheld(state.withheld)}>
            Undo
          </button>
        </div>
      ) : null}
    </div>
  );
}

function History({ data }: { data: RecordData }) {
  const verb = (action: string, program: Program) =>
    action === "grant" ? `Agreed to share with ${TITLE[program]}` : action === "revoke" ? `Stopped sharing with ${TITLE[program]}` : `Changed what is shared with ${TITLE[program]}`;
  return (
    <details className="mt-4">
      <summary className="cursor-pointer text-sm font-medium text-kelp underline underline-offset-4">History ({data.history.length})</summary>
      {data.history.length ? (
        <ol className="mt-3 grid gap-2" data-testid="sharing-history">
          {data.history.map((h) => (
            <li key={h.id} className="rounded-lg border border-line bg-card px-3 py-2 text-sm">
              <p className="font-medium">
                {verb(h.action, h.program)} <span className="font-normal text-muted">· {when(h.at)}</span>
              </p>
              {h.action === "revoke" ? (
                <p className="text-muted">Nothing is shared with {TITLE[h.program]} from this point.</p>
              ) : (
                <>
                  <p>
                    <span className="text-muted">Shared:</span> {names(h.shared_variables)}
                  </p>
                  <p>
                    <span className="text-muted">Kept back:</span> {names(h.withheld_variables)}
                  </p>
                </>
              )}
              {h.program === "gdex" && h.steward ? (
                <p className="text-xs text-muted">
                  Steward {h.steward} · licence {h.license}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-sm text-muted">Nothing has been shared yet. Joining the NCAR network or GDEX adds the first line.</p>
      )}
    </details>
  );
}
