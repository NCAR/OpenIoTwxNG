import { createFileRoute, Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { Notice, btnGhost, btnPrimary } from "@/components/platform-ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { joinWithInvite, peekInvite } from "@/lib/platform/teams-api";
import { useAsync } from "@/lib/platform/hooks";

export const Route = createFileRoute("/join/$token")({
  head: () => ({ meta: [{ title: "Join a team | OpenIoTwx" }, { name: "robots", content: "noindex" }] }),
  component: Join,
});

const WHY = {
  expired: "This invitation has expired. Ask the team leader to send a new one.",
  used: "This invitation was already used.",
  revoked: "This invitation was cancelled. Ask the team leader for a new one.",
  unknown: "This invitation link is not valid. Check that the whole address was copied.",
} as const;

function Join() {
  const { token } = Route.useParams();
  const here = useRouterState({ select: (s) => s.location.href });
  const navigate = useNavigate();
  const { user, isPending } = useCurrentUserState();
  const invite = useAsync(() => peekInvite({ data: { token } }), [token]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function join() {
    setBusy(true);
    setProblem(null);
    try {
      const r = await joinWithInvite({ data: { token } });
      toast.success("You are in the team");
      void navigate({ to: "/teams/$id", params: { id: r.teamId }, search: r.planId ? { plan: r.planId } : {} });
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Could not join");
    } finally {
      setBusy(false);
    }
  }

  const i = invite.data;
  return (
    <main id="content" className="mx-auto max-w-xl px-4 py-12">
      <h1 className="font-display text-4xl">Join a team</h1>
      {invite.loading && !i ? <p className="mt-4 text-muted">Checking the invitation…</p> : null}
      {invite.error ? <div className="mt-4"><Notice>{invite.error}</Notice></div> : null}
      {i && i.status !== "ok" ? <p className="mt-4 rounded-2xl border border-line bg-card p-4">{WHY[i.status]}</p> : null}
      {i && i.status === "ok" ? (
        <div className="mt-4 rounded-2xl border border-line bg-card p-5">
          <p>
            {i.inviter ? <strong>{i.inviter}</strong> : "Someone"} invited <strong>{i.email}</strong> to the team <strong>{i.teamName}</strong>, to plan and set up
            a weather station together.
          </p>
          {isPending ? (
            <p className="mt-4 text-sm text-muted">Checking your session…</p>
          ) : user ? (
            <>
              <p className="mt-3 text-sm text-muted">You are signed in. You can only join with the email address the invitation was sent to.</p>
              <button className={`${btnPrimary} mt-4`} onClick={() => void join()} disabled={busy}>
                Join {i.teamName}
              </button>
            </>
          ) : (
            <>
              <p className="mt-3 text-sm text-muted">Sign in, or create an account, using the email address above. You will come straight back here.</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link to="/login" search={{ next: here }} className={btnPrimary}>
                  Sign in or create an account
                </Link>
              </div>
            </>
          )}
          {problem ? <div className="mt-4"><Notice>{problem}</Notice></div> : null}
        </div>
      ) : null}
      <p className="mt-6">
        <Link to="/" className={btnGhost}>
          OpenIoTwx home
        </Link>
      </p>
    </main>
  );
}
