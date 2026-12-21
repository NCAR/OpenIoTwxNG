import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { CopyBlock, Notice, RequireUser, btnGhost, btnPrimary } from "@/components/platform-ui";
import { TeamBoard } from "@/components/team-board";
import { confirmDialog } from "@/components/confirm-dialog";
import { ago, useAsync } from "@/lib/platform/hooks";
import { SelectBox } from "@/components/select-box";
import {
  cancelTeamInvite,
  deleteMyTeam,
  inviteToTeam,
  resendTeamInvite,
  loosePlans,
  shareStationWithTeam,
  stationsToAdd,
  unshareStation,
  movePlanToTeam,
  removeTeamMember,
  renameMyTeam,
  teamView,
  updateTeamMember,
} from "@/lib/platform/teams-api";
import { SKILLS, skillLabel } from "@/lib/platform/teams";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/teams/$id")({
  head: () => ({ meta: [{ title: "Team | OpenIoTwx" }] }),
  validateSearch: (s: Record<string, unknown>): { plan?: string } => ({ ...(typeof s.plan === "string" && /^[0-9a-f-]{36}$/.test(s.plan) ? { plan: s.plan } : {}) }),
  component: () => (
    <RequireUser>
      <TeamPage />
    </RequireUser>
  ),
});

function TeamPage() {
  const { id } = Route.useParams();
  const { plan: planParam } = Route.useSearch();
  const navigate = useNavigate();
  const view = useAsync(() => teamView({ data: { id } }), [id], 20000);
  const loose = useAsync(() => loosePlans(), [id]);
  const myStations = useAsync(() => stationsToAdd({ data: { teamId: id } }), [id]);
  const [skills, setSkills] = useState<string[]>([]);
  const [inviteRole, setInviteRole] = useState<"member" | "leader">("member");
  const [sent, setSent] = useState<{ email: string; emailed: boolean; link: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  async function act<T>(fn: () => Promise<T>, done?: string): Promise<T | undefined> {
    try {
      const r = await fn();
      if (done) toast.success(done);
      void view.reload();
      void loose.reload();
      void myStations.reload();
      return r;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not work");
    }
  }

  if (view.loading && !view.data) return <p className="mx-auto max-w-5xl px-4 py-16 text-muted">Opening the team…</p>;
  if (!view.data) {
    return (
      <main id="content" className="mx-auto max-w-5xl px-4 py-8">
        <h1 className="font-display text-4xl">Team not found</h1>
        <p className="mt-3 text-muted">It may have been removed, or you may not be in it. If you were invited, open the link from the email.</p>
        <Link to="/teams" className={`${btnGhost} mt-6`}>
          Your teams
        </Link>
      </main>
    );
  }

  const { team, role, members, invites, plans, stations } = view.data;
  const leader = role === "leader";
  const openPlan = plans.find((p) => p.id === planParam) ?? null;

  async function resend(inviteId: string) {
    setBusy(true);
    const r = await act(() => resendTeamInvite({ data: { id, inviteId } }));
    setBusy(false);
    if (r) setSent({ email: r.email, emailed: r.emailed, link: r.link });
  }

  async function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const email = String(new FormData(form).get("email") ?? "").trim();
    if (!email) return;
    setBusy(true);
    const r = await act(() => inviteToTeam({ data: { id, email, role: inviteRole, skills, planId: openPlan?.id ?? null } }));
    setBusy(false);
    if (r) {
      setSent({ email: r.email, emailed: r.emailed, link: r.link });
      form.reset();
      setSkills([]);
    }
  }

  return (
    <main id="content" className="mx-auto max-w-5xl px-4 py-8">
      <p className="text-sm text-kelp-deep">
        <Link to="/teams">Teams</Link> /
      </p>
      <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-4xl">{team.name}</h1>
        <span className="rounded-full border border-line bg-card px-3 py-1 text-sm">{leader ? "You lead this team" : "You are a member"}</span>
      </div>
      {view.error ? <div className="mt-3"><Notice>{view.error}</Notice></div> : null}

      <section className="mt-8">
        <h2 className="font-display text-2xl">People</h2>
        <ul className="mt-3 grid gap-2">
          {members.map((m) => (
            <li key={m.userId} className="rounded-2xl border border-line bg-card p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">
                    {m.name}
                    {m.you ? " (you)" : ""}
                  </p>
                  <p className="text-xs text-muted">
                    {m.role === "leader" ? "Leader" : "Member"}
                    {m.email ? ` · ${m.email}` : ""}
                    {m.skills.length ? ` · ${m.skills.map(skillLabel).join(", ")}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {leader ? (
                    <SelectBox
                      label={`Role of ${m.name}`}
                      className="min-h-10 w-auto min-w-32 rounded-full px-4 text-sm"
                      value={m.role}
                      onChange={(v) => void act(() => updateTeamMember({ data: { id, userId: m.userId, role: v as "leader" | "member" } }))}
                      options={[{ value: "member", label: "Member", hint: "Takes and ticks tasks" }, { value: "leader", label: "Leader", hint: "Invites and assigns" }]}
                    />
                  ) : null}
                  {leader || m.you ? (
                    <button
                      type="button"
                      className={btnGhost}
                      onClick={async () => {
                        const ok = await confirmDialog({
                          title: m.you ? "Leave this team?" : `Remove ${m.name}?`,
                          message: m.you ? "Your own plans leave the team with you, and tasks given to you go back to nobody." : "Their plans leave the team with them, and tasks given to them go back to nobody.",
                          confirmLabel: m.you ? "Leave" : "Remove",
                        });
                        if (!ok) return;
                        const r = await act(() => removeTeamMember({ data: { id, userId: m.userId } }));
                        if (r && m.you) void navigate({ to: "/teams" });
                      }}
                    >
                      {m.you ? "Leave" : "Remove"}
                    </button>
                  ) : null}
                </div>
              </div>
              {leader ? (
                <div className="mt-2 flex flex-wrap gap-3">
                  {SKILLS.map((s) => (
                    <label key={s.id} className="flex items-center gap-1.5 text-xs text-muted">
                      <input
                        type="checkbox"
                        className="accent-[var(--color-kelp)]"
                        checked={m.skills.includes(s.id)}
                        onChange={(e) =>
                          void act(() =>
                            updateTeamMember({ data: { id, userId: m.userId, skills: e.target.checked ? [...m.skills, s.id] : m.skills.filter((x) => x !== s.id) } }),
                          )
                        }
                      />
                      {s.label}
                    </label>
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ul>

        {leader ? (
          <div className="mt-5 rounded-2xl border border-line bg-card p-4">
            <h3 className="font-display text-lg">Invite someone by email</h3>
            <p className="mt-1 text-sm text-muted">
              They get an email from OpenIoTwx with a link{openPlan ? ", which opens the plan you have selected below" : ""}. The link works once, for 14 days, and only
              for an account with that email address.
            </p>
            <form onSubmit={invite} className="mt-3 grid gap-3">
              <div className="flex flex-wrap gap-2">
                <input
                  name="email"
                  type="email"
                  required
                  maxLength={254}
                  placeholder="name@example.org"
                  aria-label="Email address to invite"
                  className="min-h-11 min-w-0 flex-1 rounded-full border border-line bg-paper px-4 text-sm"
                />
                <SelectBox
                  label="Their role"
                  className="min-h-11 w-auto min-w-32 rounded-full px-4 text-sm"
                  value={inviteRole}
                  onChange={(v) => setInviteRole(v as "member" | "leader")}
                  options={[{ value: "member", label: "Member", hint: "Takes and ticks tasks" }, { value: "leader", label: "Leader", hint: "Invites and assigns" }]}
                />
                <button className={btnPrimary} disabled={busy}>
                  Send invitation
                </button>
              </div>
              <div className="flex flex-wrap gap-3">
                {SKILLS.map((s) => (
                  <label key={s.id} className="flex items-center gap-1.5 text-xs text-muted">
                    <input
                      type="checkbox"
                      className="accent-[var(--color-kelp)]"
                      checked={skills.includes(s.id)}
                      onChange={(e) => setSkills(e.target.checked ? [...skills, s.id] : skills.filter((x) => x !== s.id))}
                    />
                    {s.label}
                  </label>
                ))}
              </div>
            </form>
            {sent ? (
              <div className="mt-3 text-sm">
                {sent.emailed ? (
                  <p>Invitation sent to {sent.email}.</p>
                ) : (
                  <>
                    <p>
                      This site cannot send email right now, so nothing was sent to {sent.email}. Send them this link yourself. It only works for that email address:
                    </p>
                    {sent.link ? <CopyBlock label="Invitation link" text={sent.link} /> : null}
                  </>
                )}
              </div>
            ) : null}
            {invites.length ? (
              <div className="mt-4">
                <p className="text-sm font-medium">Waiting for an answer</p>
                <ul className="mt-2 grid gap-1">
                  {invites.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>
                        {i.email} <span className="text-muted">· {i.role === "leader" ? "leader" : "member"} · {i.expired ? "ran out" : "until"} {new Date(i.expiresAt).toLocaleDateString()}</span>
                      </span>
                      <span className="flex gap-3">
                      <button type="button" className="text-sm underline" disabled={busy} onClick={() => void resend(i.id)}>
                        Send again
                      </button>
                      <button type="button" className="text-sm underline" onClick={() => void act(() => cancelTeamInvite({ data: { id, inviteId: i.id } }), "Invitation cancelled")}>
                        Cancel
                      </button>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="mt-10">
        <h2 className="font-display text-2xl">Stations</h2>
        <p className="mt-1 text-sm text-muted">
          A station shared with the team can be looked at by everyone in it, even if it is private. Only its owner can change it or see its key.
        </p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {stations.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-card px-4 py-3">
              <div className="min-w-0">
                <Link to="/stations/$slug" params={{ slug: s.slug }} className="block truncate font-medium underline-offset-2 hover:underline">
                  {s.name}
                </Link>
                <span className="block text-xs text-muted">
                  {s.mine ? "Yours" : s.ownerName} · {s.status === "disabled" ? "switched off" : s.lastSeenAt ? `last heard ${ago(s.lastSeenAt)}` : "no data yet"}
                  {s.isPublic ? " · public" : " · private"}
                </span>
              </div>
              {s.canRemove ? (
                <button
                  type="button"
                  className={btnGhost}
                  onClick={() => void act(() => unshareStation({ data: { teamId: id, stationId: s.id } }), "Station taken out of the team")}
                >
                  Remove
                </button>
              ) : null}
            </li>
          ))}
          {!stations.length ? <li className="text-sm text-muted">No station in this team yet.</li> : null}
        </ul>
        {myStations.data?.length ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted">
              Add one of your stations:
            </span>
            <SelectBox
              label="Add one of your stations"
              className="min-h-10 w-auto min-w-48 rounded-full px-4 text-sm"
              value=""
              placeholder="Choose a station…"
              onChange={(v) => v && void act(() => shareStationWithTeam({ data: { stationId: v, teamId: id } }), "Station shared with the team")}
              options={myStations.data.map((s) => ({ value: s.id, label: s.name }))}
            />
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted">
            Stations you own can be added here. <Link to="/stations" className="underline">Add a station</Link> first if you have none.
          </p>
        )}
      </section>

      <section className="mt-10">
        <h2 className="font-display text-2xl">Plans and tasks</h2>
        <p className="mt-1 text-sm text-muted">Pick a plan to see who does what. Everyone in the team can open it.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {plans.map((p) => (
            <Link
              key={p.id}
              to="/teams/$id"
              params={{ id }}
              search={{ plan: p.id }}
              className={cn("rounded-2xl border bg-card px-4 py-3 text-left transition-colors hover:border-kelp", openPlan?.id === p.id ? "border-2 border-kelp" : "border-line")}
            >
              <span className="block font-medium">{p.name}</span>
              <span className="block text-xs text-muted">
                {p.done} of {p.tasks} done · saved {ago(p.updatedAt)}
              </span>
            </Link>
          ))}
          {!plans.length ? <p className="text-sm text-muted">No plan in this team yet.</p> : null}
        </div>
        {loose.data?.length ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted">
              Add one of your saved plans:
            </span>
            <SelectBox
              label="Add one of your saved plans"
              className="min-h-10 w-auto min-w-48 rounded-full px-4 text-sm"
              value=""
              placeholder="Choose a plan…"
              onChange={(v) => v && void act(() => movePlanToTeam({ data: { planId: v, teamId: id } }), "Plan added to the team")}
              options={loose.data.map((p) => ({ value: p.id, label: p.name }))}
            />
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted">
            Plans you save from the <Link to="/wizard" className="underline">wizard</Link> can be added here.
          </p>
        )}
        {openPlan ? (
          <div className="mt-6 rounded-2xl border border-line bg-paper p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-xl">{openPlan.name}</h3>
              {openPlan.mine ? (
                <button type="button" className="text-sm underline" onClick={() => void act(() => movePlanToTeam({ data: { planId: openPlan.id, teamId: null } }), "Plan taken out of the team")}>
                  Take this plan out of the team
                </button>
              ) : null}
            </div>
            <div className="mt-3">
              <TeamBoard planId={openPlan.id} onChanged={() => void view.reload()} />
            </div>
          </div>
        ) : null}
      </section>

      {leader ? (
        <section className="mt-10 rounded-2xl border border-line bg-card p-4">
          <h2 className="font-display text-xl">Team settings</h2>
          <form
            className="mt-3 flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
              if (name) void act(() => renameMyTeam({ data: { id, name } }), "Renamed");
            }}
          >
            <input name="name" defaultValue={team.name} maxLength={80} aria-label="Team name" className="min-h-11 min-w-0 flex-1 rounded-full border border-line bg-paper px-4 text-sm" />
            <button className={btnGhost}>Rename</button>
          </form>
          <button
            type="button"
            className="mt-4 text-sm text-copper underline"
            onClick={async () => {
              const ok = await confirmDialog({ title: "Delete this team?", message: "The plans stay with their owners. The task list and the invitations are lost.", confirmLabel: "Delete team" });
              if (!ok) return;
              const r = await act(() => deleteMyTeam({ data: { id } }));
              if (r) void navigate({ to: "/teams" });
            }}
          >
            Delete this team
          </button>
        </section>
      ) : null}
    </main>
  );
}
