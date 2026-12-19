import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { confirmDialog } from "@/components/confirm-dialog";
import { CopyBlock, Notice, btnGhost, btnPrimary } from "@/components/platform-ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getMe } from "@/lib/platform/api";
import {
  adminAddProject,
  adminDeleteProject,
  adminForecastPackage,
  adminForecastSubmitted,
  adminForecasts,
  adminLinkHub,
  adminPackageForecast,
  adminProjectStatus,
  adminProjectToken,
  adminProjects,
  adminRefreshHub,
  adminUnlinkHub,
  cancelForecastJob,
  federationOverview,
  joinComputeProject,
  leaveComputeProject,
  myForecastJobs,
  myVolunteerNodes,
  requestForecast,
} from "@/lib/platform/federation-api";
import { LEAD_CHOICES } from "@/lib/platform/federation";
import { ago, useAsync } from "@/lib/platform/hooks";
import { metricInfo } from "@/lib/platform/metrics";
import { SelectBox } from "@/components/select-box";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/federation")({
  head: () => ({
    meta: [
      { title: "Federation: linked hubs and shared compute | OpenIoTwx" },
      { name: "description", content: "Independent community hubs that link to each other, and forecast work shared with volunteers' computers." },
    ],
  }),
  component: Federation,
});

const field = "min-h-11 min-w-0 rounded-full border border-line bg-paper px-4 text-sm";

function Layer({ title, tone, children }: { title: string; tone: string; children: React.ReactNode }) {
  return (
    <div className={cn("rounded-2xl border p-4", tone)}>
      <p className="font-display text-lg">{title}</p>
      <div className="mt-1 text-sm text-muted">{children}</div>
    </div>
  );
}

function Federation() {
  const { user } = useCurrentUserState();
  const ov = useAsync(() => federationOverview(), [], 60000);
  const me = useAsync(() => (user ? getMe() : Promise.resolve(null)), [Boolean(user)]);
  const admin = Boolean(me.data && me.data.role !== "user");
  const o = ov.data;

  return (
    <main id="content" className="mx-auto max-w-5xl px-4 py-8">
      <h1 className="font-display text-4xl sm:text-5xl">Federation</h1>
      <p className="mt-3 max-w-3xl text-muted">
        OpenIoTwx is meant to run as many independent community hubs, not one big site. Hubs can link to each other. Heavy forecast work is done by
        independent compute projects, with the help of volunteers' computers, and the results come back to the communities that asked.
      </p>

      <section className="mt-6 grid gap-3" aria-label="How the parts fit together">
        <Layer title="Community hubs" tone="border-kelp/40 bg-card">
          Each hub keeps its own stations, accounts and community action plans. Linked hubs show each other's public stations, and nothing else.
        </Layer>
        <p className="text-center text-sm text-muted" aria-hidden>
          ↓ a steward asks for a regional forecast ↑ results and GDEX-ready data come back
        </p>
        <Layer title="Compute projects" tone="border-line bg-card">
          Independent servers that split a forecast into small jobs, check the results, and put them together. This site sends them requests and receives their
          summaries; it does not run the forecasts itself.
        </Layer>
        <p className="text-center text-sm text-muted" aria-hidden>
          ↓ small jobs ↑ checked results
        </p>
        <Layer title="Volunteer computers" tone="border-line bg-card">
          Ordinary computers lend idle time and run a forecast model that experts have already trained. Volunteers run it; they do not train or change it.
        </Layer>
      </section>

      {ov.error ? <div className="mt-4"><Notice>{ov.error}</Notice></div> : null}
      {ov.loading && !o ? <p className="mt-6 text-muted">Loading…</p> : null}

      {o ? (
        <>
          <section className="mt-10" aria-labelledby="hubs">
            <h2 id="hubs" className="font-display text-2xl">
              Linked hubs
            </h2>
            <p className="mt-2 max-w-3xl text-sm text-muted">
              This hub is <strong>{o.hub.name}</strong>
              {o.hub.region ? ` (${o.hub.region})` : ""} and shows {o.hub.stationCount} public station{o.hub.stationCount === 1 ? "" : "s"} to hubs that link to it. Linked hubs share only
              what they already show to everyone: a station's name, place and when it last reported.
            </p>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {o.peers.map((p) => (
                <li key={p.id} className="rounded-2xl border border-line bg-card p-3 text-sm">
                  <p className="font-medium">{p.name || p.url}</p>
                  <p className="text-xs text-muted">
                    {p.region ? `${p.region} · ` : ""}
                    {p.ok === false ? `Could not be reached ${ago(p.checkedAt)}${p.error ? `: ${p.error}` : ""}` : `${p.stationCount} stations · checked ${ago(p.checkedAt)}`}
                  </p>
                  <a href={p.url} target="_blank" rel="noopener noreferrer" className="text-xs underline">
                    {p.url}
                  </a>
                  {admin ? (
                    <div className="mt-2 flex gap-3 text-xs">
                      <button type="button" className="underline" onClick={() => void adminRefreshHub({ data: { id: p.id } }).then(() => ov.reload())}>
                        Check now
                      </button>
                      <button
                        type="button"
                        className="text-copper underline"
                        onClick={async () => {
                          if (await confirmDialog({ title: "Unlink this hub?", message: "Its stations stop appearing here. You can link it again later.", confirmLabel: "Unlink", danger: true })) {
                            await adminUnlinkHub({ data: { id: p.id } });
                            void ov.reload();
                          }
                        }}
                      >
                        Unlink
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
              {!o.peers.length ? <li className="text-sm text-muted">No other hub is linked yet.</li> : null}
            </ul>
            {o.stations.length ? (
              <div className="mt-4">
                <h3 className="font-display text-lg">Stations at linked hubs</h3>
                <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {o.stations.slice(0, 60).map((s) => (
                    <li key={`${s.hubUrl}/${s.slug}`} className="rounded-2xl border border-line bg-card p-3 text-sm">
                      <Link to="/linked/$hub/$slug" params={{ hub: s.hubId, slug: s.slug }} className="font-medium underline">
                        {s.name}
                      </Link>
                      <p className="text-xs text-muted">
                        {s.hub} · {s.lat.toFixed(2)}, {s.lon.toFixed(2)} · {s.lastSeen ? `reported ${ago(s.lastSeen)}` : "no report yet"}
                      </p>
                      {Object.keys(s.values).length ? (
                        <p className="mt-1 text-xs">
                          {Object.entries(s.values)
                            .slice(0, 3)
                            .map(([k, x]) => `${metricInfo(k).label} ${Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(1)}${metricInfo(k).unit ? " " + metricInfo(k).unit : ""}`)
                            .join(" · ")}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {o.stations.length > 60 ? <p className="mt-2 text-xs text-muted">Showing 60 of {o.stations.length}.</p> : null}
              </div>
            ) : null}
            {admin ? <LinkHub onDone={() => void ov.reload()} /> : null}
          </section>

          <section className="mt-10" aria-labelledby="compute">
            <h2 id="compute" className="font-display text-2xl">
              Compute projects
            </h2>
            <ul className="mt-3 grid gap-3 sm:grid-cols-2">
              {o.projects.map((p) => (
                <li key={p.id} className="rounded-2xl border border-line bg-card p-4 text-sm">
                  <p className="font-display text-lg">{p.name}</p>
                  <p className="text-xs text-muted">
                    {p.kind === "credit-boinc" ? "CREDIT forecasts on BOINC" : "BOINC central"}
                    {p.region ? ` · ${p.region}` : ""} · {p.volunteers} volunteer computer{p.volunteers === 1 ? "" : "s"}
                    {p.lastPolledAt ? ` · last in touch ${ago(p.lastPolledAt)}` : " · has not connected yet"}
                  </p>
                  {p.description ? <p className="mt-2">{p.description}</p> : null}
                  <a href={p.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs underline">
                    {p.url}
                  </a>
                </li>
              ))}
              {!o.projects.length ? (
                <li className="text-sm text-muted">No compute project is registered yet. An administrator can register one below, once a project server exists.</li>
              ) : null}
            </ul>
          </section>

          {user ? (
            <Requests projects={o.projects} />
          ) : (
            <p className="mt-8 rounded-2xl border border-line bg-card p-4 text-sm">
              <Link to="/login" search={{ next: "/federation" }} className="underline">
                Sign in
              </Link>{" "}
              to ask for a regional forecast or to lend a computer.
            </p>
          )}
          {admin ? <Projects onChanged={() => void ov.reload()} /> : null}
          {admin ? <ForecastPackages /> : null}
        </>
      ) : null}
    </main>
  );
}

/** Finished forecasts, packaged for the research data archive (GDEX): a manifest with the model, region, times, variables, checksum and licence. */
function ForecastPackages() {
  const list = useAsync(() => adminForecasts(), []);
  async function prepare(id: string) {
    try {
      await adminPackageForecast({ data: { id } });
      toast.success("Packaged for GDEX");
      void list.reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not package that forecast");
    }
  }
  async function download(id: string) {
    const m = await adminForecastPackage({ data: { id } });
    if (!m) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(m, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${m.id}.manifest.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
  async function submitted(id: string) {
    try {
      await adminForecastSubmitted({ data: { id } });
      void list.reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not record that");
    }
  }
  return (
    <section className="mt-10" aria-labelledby="gdexf" data-testid="forecast-packages">
      <h2 id="gdexf" className="font-display text-2xl">
        Forecasts for GDEX
      </h2>
      <p className="mt-1 text-sm text-muted">
        A finished forecast can be packaged for the NCAR research data archive: one file that says what the forecast is, where it can be downloaded and its checksum.
        Send it through the archive's{" "}
        <a href="https://gdex.ucar.edu/resources/submit-data/" target="_blank" rel="noopener noreferrer" className="underline">
          submission form
        </a>
        , then tick "Sent" here.
      </p>
      <ul className="mt-3 grid gap-2">
        {(list.data ?? []).map((f) => (
          <li key={f.jobId} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-card p-3 text-sm">
            <span>
              <strong>{f.regionName}</strong> · {f.project} · {f.leadHours} h, {f.members} members · from {new Date(f.initTime).toUTCString().slice(5, 22)} UTC
            </span>
            <span className="flex flex-wrap items-center gap-2">
              {f.packaged === "submitted" ? <span className="text-xs text-muted">Sent to GDEX</span> : null}
              <button className={btnGhost} onClick={() => void prepare(f.jobId)}>
                {f.packaged === "none" ? "Package for GDEX" : "Rebuild package"}
              </button>
              {f.packaged !== "none" ? (
                <button className={btnGhost} onClick={() => void download(f.jobId)}>
                  Download manifest
                </button>
              ) : null}
              {f.packaged === "ready" ? (
                <button className={btnGhost} onClick={() => void submitted(f.jobId)}>
                  Sent
                </button>
              ) : null}
            </span>
          </li>
        ))}
        {list.data && !list.data.length ? <li className="text-sm text-muted">No finished forecasts yet.</li> : null}
      </ul>
    </section>
  );
}

function LinkHub({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const url = String(new FormData(form).get("url") ?? "").trim();
    setBusy(true);
    try {
      await adminLinkHub({ data: { url } });
      toast.success("Hub linked");
      form.reset();
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not link that hub");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="mt-4 flex flex-wrap gap-2 rounded-2xl border border-line bg-paper p-3">
      <input name="url" required placeholder="https://another-hub.example.org" aria-label="Address of the hub to link" className={cn(field, "flex-1")} />
      <button className={btnPrimary} disabled={busy}>
        Link a hub
      </button>
    </form>
  );
}

type PublicProject = { id: string; name: string };

function Requests({ projects }: { projects: PublicProject[] }) {
  const jobs = useAsync(() => myForecastJobs(), [], 15000);
  const nodes = useAsync(() => myVolunteerNodes(), []);
  const [busy, setBusy] = useState(false);
  const [joined, setJoined] = useState<{ name: string; url: string } | null>(null);

  async function request(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const n = (k: string) => Number(f.get(k));
    setBusy(true);
    try {
      await requestForecast({
        data: {
          projectId: String(f.get("project")),
          regionName: String(f.get("region") ?? "").trim(),
          bbox: { west: n("west"), south: n("south"), east: n("east"), north: n("north") },
          leadHours: n("lead"),
          members: n("members"),
        },
      });
      toast.success("Forecast requested");
      void jobs.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not request that");
    } finally {
      setBusy(false);
    }
  }

  async function join(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const r = await joinComputeProject({ data: { projectId: String(f.get("project")), label: String(f.get("label") ?? "") } });
      setJoined({ name: r.name, url: r.url });
      void nodes.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not join");
    }
  }

  if (!projects.length) return null;
  return (
    <section className="mt-10 grid gap-8 lg:grid-cols-2" aria-label="Your requests and volunteering">
      <div>
        <h2 className="font-display text-2xl">Ask for a regional forecast</h2>
        <p className="mt-1 text-sm text-muted">Pick a box on the map (up to 20° each way). The project picks it up, volunteers' computers run it, and the checked summary appears below.</p>
        <form onSubmit={request} className="mt-3 grid gap-2 rounded-2xl border border-line bg-card p-4">
          <SelectBox
            name="project"
            required
            label="Project"
            className="max-w-none min-h-11 rounded-full px-4 text-sm"
            defaultValue={projects[0]?.id}
            options={projects.map((p) => ({ value: p.id, label: p.name }))}
          />
          <input name="region" required maxLength={80} placeholder="Name of the region" aria-label="Name of the region" className={field} />
          <div className="grid grid-cols-2 gap-2">
            {(["west", "south", "east", "north"] as const).map((k) => (
              <input key={k} name={k} type="number" step="any" required placeholder={`${k} (degrees)`} aria-label={k} className={field} />
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <SelectBox
              name="lead"
              label="How far ahead"
              className="max-w-none min-h-11 rounded-full px-4 text-sm"
              defaultValue="168"
              options={LEAD_CHOICES.map((h) => ({ value: String(h), label: `${h / 24} days ahead` }))}
            />
            <input name="members" type="number" min={1} max={50} defaultValue={10} aria-label="Number of forecast variations" className={field} />
          </div>
          <p className="text-xs text-muted">More variations give a better picture of how sure the forecast is, and take more volunteer time.</p>
          <button className={btnPrimary} disabled={busy}>
            Request forecast
          </button>
        </form>

        <h3 className="mt-6 font-display text-lg">Your requests</h3>
        <ul className="mt-2 grid gap-2">
          {jobs.data?.map((j) => (
            <li key={j.id} className="rounded-2xl border border-line bg-card p-3 text-sm">
              <p className="font-medium">
                {j.regionName} · {j.leadHours / 24} days · {j.project}
              </p>
              <p className="text-xs text-muted">
                {STATUS[j.status]} {j.status === "running" ? `${j.progress}%` : ""} · asked {ago(j.createdAt)}
              </p>
              {j.error ? <p className="mt-1 text-xs text-copper">{j.error}</p> : null}
              {j.summary ? (
                <p className="mt-1 text-xs text-muted">
                  {j.summary.members} variations · {j.summary.variables.length} variables
                  {j.resultUrl ? (
                    <>
                      {" · "}
                      <a href={j.resultUrl} target="_blank" rel="noopener noreferrer" className="underline">
                        Download
                      </a>
                    </>
                  ) : null}
                </p>
              ) : null}
              {j.status === "queued" ? (
                <button type="button" className="mt-1 text-xs underline" onClick={() => void cancelForecastJob({ data: { id: j.id } }).then(() => jobs.reload(), (e) => toast.error(e instanceof Error ? e.message : "Could not cancel"))}>
                  Cancel
                </button>
              ) : null}
            </li>
          ))}
          {jobs.data && !jobs.data.length ? <li className="text-sm text-muted">Nothing requested yet.</li> : null}
        </ul>
      </div>

      <div>
        <h2 className="font-display text-2xl">Lend a computer</h2>
        <p className="mt-1 text-sm text-muted">
          Say which project your computer will help. You then add the project in the free BOINC program on that computer. It only works when the computer is idle.
        </p>
        <form onSubmit={join} className="mt-3 grid gap-2 rounded-2xl border border-line bg-card p-4">
          <SelectBox
            name="project"
            required
            label="Project"
            className="max-w-none min-h-11 rounded-full px-4 text-sm"
            defaultValue={projects[0]?.id}
            options={projects.map((p) => ({ value: p.id, label: p.name }))}
          />
          <input name="label" maxLength={60} placeholder="Name of the computer, for example library laptop" aria-label="Name of the computer" className={field} />
          <button className={btnPrimary}>List my computer</button>
        </form>
        {joined ? (
          <div className="mt-3 rounded-2xl border border-line bg-paper p-3 text-sm">
            <p>
              Listed. On that computer, install BOINC from boinc.berkeley.edu, choose "Add project", and use this address for <strong>{joined.name}</strong>:
            </p>
            <CopyBlock label="Project address" text={joined.url} />
          </div>
        ) : null}
        <ul className="mt-3 grid gap-2">
          {nodes.data?.map((n) => (
            <li key={n.id} className="flex items-center justify-between gap-2 rounded-2xl border border-line bg-card p-3 text-sm">
              <span>
                {n.label || "Unnamed computer"} <span className="text-muted">· {n.project}</span>
              </span>
              <button type="button" className="text-xs underline" onClick={() => void leaveComputeProject({ data: { id: n.id } }).then(() => nodes.reload())}>
                Remove
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-muted">
          Volunteer machines run a forecast model that was trained elsewhere; they do not train it. Their results are checked before they are used.
        </p>
      </div>
    </section>
  );
}

const STATUS = {
  queued: "Waiting for the project",
  claimed: "Picked up by the project",
  running: "Running on volunteer computers",
  validating: "Results being checked",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
} as const;

function Projects({ onChanged }: { onChanged: () => void }) {
  const list = useAsync(() => adminProjects(), []);
  const [token, setToken] = useState<{ name: string; token: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setBusy(true);
    try {
      const r = await adminAddProject({
        data: {
          name: String(f.get("name") ?? ""),
          kind: f.get("kind") === "boinc-central" ? "boinc-central" : "credit-boinc",
          url: String(f.get("url") ?? ""),
          region: String(f.get("region") ?? ""),
          description: String(f.get("description") ?? ""),
        },
      });
      setToken({ name: String(f.get("name")), token: r.token });
      form.reset();
      void list.reload();
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add the project");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-10 rounded-2xl border border-copper/60 bg-card p-4" aria-labelledby="admin-projects">
      <h2 id="admin-projects" className="font-display text-xl">
        Administrators: compute projects
      </h2>
      <p className="mt-1 text-sm text-muted">
        A project server collects its jobs from this site with a token, at <code>/api/federation/jobs/next</code>, and reports back to <code>/api/federation/jobs/&lt;id&gt;</code>. See
        docs/FEDERATION.md.
      </p>
      {token ? (
        <div className="mt-3 rounded-2xl border border-line bg-paper p-3 text-sm">
          <p>
            Token for <strong>{token.name}</strong>. It is shown once. Copy it into the project's settings now; if it is lost, make a new one.
          </p>
          <CopyBlock label="Project token" text={token.token} />
        </div>
      ) : null}
      <ul className="mt-3 grid gap-2">
        {list.data?.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-paper p-3 text-sm">
            <span>
              {p.name} <span className="text-xs text-muted">· {p.status}</span>
            </span>
            <span className="flex gap-3 text-xs">
              <button type="button" className="underline" onClick={() => void adminProjectToken({ data: { id: p.id } }).then((r) => setToken({ name: p.name, token: r.token }))}>
                New token
              </button>
              <button type="button" className="underline" onClick={() => void adminProjectStatus({ data: { id: p.id, status: p.status === "active" ? "paused" : "active" } }).then(() => { void list.reload(); onChanged(); })}>
                {p.status === "active" ? "Pause" : "Resume"}
              </button>
              <button
                type="button"
                className="text-copper underline"
                onClick={async () => {
                  if (await confirmDialog({ title: "Delete this project?", message: "Its requests and volunteer lists are deleted with it.", confirmLabel: "Delete", danger: true })) {
                    await adminDeleteProject({ data: { id: p.id } });
                    void list.reload();
                    onChanged();
                  }
                }}
              >
                Delete
              </button>
            </span>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="mt-3 grid gap-2 sm:grid-cols-2">
        <input name="name" required minLength={2} maxLength={80} placeholder="Project name" aria-label="Project name" className={field} />
        <input name="url" required placeholder="https://project.example.org" aria-label="Project server address" className={field} />
        <SelectBox
          name="kind"
          label="Kind"
          className="max-w-none min-h-11 rounded-full px-4 text-sm"
          defaultValue="credit-boinc"
          options={[
            { value: "credit-boinc", label: "CREDIT on BOINC", hint: "Forecast projects on volunteer computers" },
            { value: "boinc-central", label: "BOINC central", hint: "A general BOINC project server" },
          ]}
        />
        <input name="region" maxLength={80} placeholder="Region it serves (optional)" aria-label="Region" className={field} />
        <input name="description" maxLength={400} placeholder="One line about the project" aria-label="Description" className={cn(field, "sm:col-span-2")} />
        <button className={cn(btnGhost, "sm:col-span-2")} disabled={busy}>
          Register project
        </button>
      </form>
    </section>
  );
}
