import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { FlowSteps } from "@/components/flow-steps";
import { confirmDialog } from "@/components/confirm-dialog";
import { Notice, RequireUser, btnPrimary } from "@/components/platform-ui";
import { SelectBox } from "@/components/select-box";
import { createStations, listMyStations, newKey } from "@/lib/platform/api";
import { useAsync } from "@/lib/platform/hooks";
import { openFlasherForStation } from "@/lib/wizard/flash-handoff";
import { useDraft } from "@/lib/wizard/store";

export const Route = createFileRoute("/configure")({
  head: () => ({ meta: [{ title: "Step 1: Configure | OpenIoTwx" }] }),
  validateSearch: (q: Record<string, unknown>) => ({
    station: typeof q.station === "string" ? q.station : undefined,
    from: q.from === "plan" ? ("plan" as const) : undefined,
    link: typeof q.link === "string" ? q.link : undefined,
  }),
  component: () => (
    <RequireUser>
      <Configure />
    </RequireUser>
  ),
});

const NEW = "__new";
const field =
  "min-h-11 w-full max-w-sm rounded-xl border border-line bg-paper px-3 text-sm text-ink transition-colors hover:border-kelp focus-visible:border-kelp focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kelp";

/**
 * Step 1. A station has to exist before its board is flashed: the station is what holds the name and the key, and the flasher
 * is filled in from it. So this page registers the station (or picks one you already have), makes its key, and opens the
 * flasher with everything but the Wi-Fi already filled in.
 */
function Configure() {
  const { station: wanted, from } = Route.useSearch();
  const navigate = useNavigate();
  const mine = useAsync(() => listMyStations(), []);
  const siteName = useDraft((s) => s.siteName);
  const [choice, setChoice] = useState<string>(wanted ?? NEW);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const stations = (mine.data ?? []).filter((s) => s.source === "device");

  // The plan's site name is a good first name for the station.
  useEffect(() => {
    if (siteName && !name) setName(siteName.slice(0, 80));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteName]);

  async function go(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      let slug: string;
      let key: string;
      if (choice === NEW || !stations.some((s) => s.slug === choice)) {
        const n = name.trim();
        if (!n) {
          toast.error("Give the station a name first.");
          return;
        }
        const [row] = await createStations({ data: { stations: [{ name: n }] } });
        slug = row.station.slug;
        key = row.apiKey;
      } else {
        const st = stations.find((s) => s.slug === choice)!;
        if (
          st.last_seen_at &&
          !(await confirmDialog({
            title: "Flash a board with a new key?",
            message: "This makes a new key for the station. A board flashed earlier stops uploading until it is flashed again.",
            confirmLabel: "Continue",
          }))
        )
          return;
        slug = st.slug;
        key = await newKey({ data: { id: st.id } });
      }
      if (!openFlasherForStation({ slug, key, from })) {
        toast.error("This browser would not keep the settings for the flasher. Open the station's page and use New API key instead.");
        void navigate({ to: "/deploy", search: { station: slug } });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not set the station up");
    } finally {
      setBusy(false);
    }
  }

  const isNew = choice === NEW || !stations.some((s) => s.slug === choice);
  return (
    <main id="content" className="mx-auto max-w-5xl px-4 py-8">
      <FlowSteps current={1} station={wanted} />
      <h1 className="font-display text-4xl sm:text-5xl">Configure your station</h1>
      <p className="mt-3 max-w-2xl text-muted">
        Name the station first. That registers it in your account and makes its key. The flasher then opens already set up for it, and you
        only type the Wi-Fi name and password. The key goes to the flasher by itself and is never shown.
      </p>
      {mine.error ? <div className="mt-4"><Notice>{mine.error}</Notice></div> : null}
      <form onSubmit={go} className="mt-6 grid max-w-xl gap-4 rounded-2xl border border-line bg-card p-5" noValidate>
        {stations.length ? (
          <div className="grid gap-1 text-sm">
            <span>Which station is this board for?</span>
            <SelectBox
              label="Station"
              value={isNew ? NEW : choice}
              onChange={setChoice}
              options={[
                { value: NEW, label: "A new station" },
                ...stations.map((s) => ({ value: s.slug, label: s.name, hint: s.last_seen_at ? "Flashing again makes a new key" : "Waiting for its first reading" })),
              ]}
            />
          </div>
        ) : null}
        {isNew ? (
          <label className="grid gap-1 text-sm">
            Station name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="North lot, harbor road" className={field} autoFocus />
          </label>
        ) : null}
        <div>
          <button className={btnPrimary} disabled={busy || mine.loading}>
            {busy ? "Getting ready…" : "Continue to the flasher"}
          </button>
        </div>
      </form>
      <p className="mt-4 max-w-2xl text-sm text-muted">
        Boards that connect by cable, cellular or radio, and the Raspberry Pi gateway, use the flasher directly from the Flash menu.
      </p>
    </main>
  );
}
