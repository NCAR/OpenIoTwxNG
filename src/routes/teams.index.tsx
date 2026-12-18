import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Notice, RequireUser, btnGhost, btnPrimary } from "@/components/platform-ui";
import { createMyTeam, listMyTeams } from "@/lib/platform/teams-api";
import { useAsync } from "@/lib/platform/hooks";

export const Route = createFileRoute("/teams/")({
  head: () => ({ meta: [{ title: "Teams | OpenIoTwx" }] }),
  component: () => (
    <RequireUser>
      <Teams />
    </RequireUser>
  ),
});

function Teams() {
  const teams = useAsync(() => listMyTeams(), []);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
    if (!name) return;
    setBusy(true);
    try {
      const { id } = await createMyTeam({ data: { name } });
      void navigate({ to: "/teams/$id", params: { id } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not make the team");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main id="content" className="mx-auto max-w-5xl px-4 py-8">
      <p className="text-sm text-kelp-deep">
        <Link to="/account">My system</Link> /
      </p>
      <h1 className="mt-1 font-display text-4xl">Teams</h1>
      <p className="mt-3 max-w-2xl text-muted">
        A station goes up faster with more than one person. Make a team, invite people by email, and give each task in your plan to someone. You can plan and add stations
        without a team; make one only when you want to work with others.
      </p>
      {teams.error ? <div className="mt-4"><Notice>{teams.error}</Notice></div> : null}
      {teams.loading && !teams.data ? <p className="mt-6 text-muted">Opening your teams…</p> : null}
      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {teams.data?.map((t) => (
          <Link key={t.id} to="/teams/$id" params={{ id: t.id }} className="rounded-2xl border border-line bg-card p-4 transition-colors hover:border-kelp">
            <p className="font-display text-xl">{t.name}</p>
            <p className="mt-1 text-sm text-muted">
              {t.role === "leader" ? "You lead this team" : "You are a member"} · {t.members} {t.members === 1 ? "person" : "people"} · {t.plans}{" "}
              {t.plans === 1 ? "plan" : "plans"}
            </p>
          </Link>
        ))}
        {teams.data && !teams.data.length ? <p className="text-sm text-muted">You are not in a team yet. Make one below, or open the link from an invitation email.</p> : null}
      </div>
      <form onSubmit={create} className="mt-8 flex max-w-xl flex-wrap gap-2">
        <input
          name="name"
          required
          maxLength={80}
          placeholder="Name a new team, for example the school science club"
          aria-label="New team name"
          className="min-h-11 min-w-0 flex-1 rounded-full border border-line bg-paper px-4 text-sm"
        />
        <button className={btnPrimary} disabled={busy}>
          Make a team
        </button>
      </form>
      <p className="mt-6">
        <Link to="/account" className={btnGhost}>
          Back to my system
        </Link>
      </p>
    </main>
  );
}
