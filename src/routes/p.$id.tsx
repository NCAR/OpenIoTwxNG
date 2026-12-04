import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Printer } from "lucide-react";
import { useMemo } from "react";
import { confirmDialog } from "@/components/confirm-dialog";
import { PlanShare } from "@/components/plan-share";
import { btnGhost, btnPrimary } from "@/components/platform-ui";
import { getSharedPlan } from "@/lib/platform/api";
import { CONFIGS } from "@/lib/wizard/catalog";
import { TASK_GROUPS, buildPlan, planToText, statusLabel } from "@/lib/wizard/plan";
import { sanitizeDraft, useDraft } from "@/lib/wizard/store";

/**
 * A plan someone shared, opened from its link or QR code. Open to everyone: no account, nothing to sign in to. It is a read-only copy of
 * the plan as it was saved; "Open in the planner" puts a copy in your own draft so you can change it.
 */
export const Route = createFileRoute("/p/$id")({
  loader: async ({ params }) => {
    try {
      return await getSharedPlan({ data: { publicId: params.id } });
    } catch {
      return null; // a malformed id is the same as a plan that is not shared
    }
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: `${loaderData?.name ?? "Shared plan"} | OpenIoTwx` },
      // A shared link is for the people it was given to, not for search engines.
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SharedPlan,
});

function SharedPlan() {
  const shared = Route.useLoaderData();
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const draft = useMemo(() => (shared ? sanitizeDraft(shared.data) : null), [shared]);
  const plan = useMemo(() => (draft ? buildPlan(draft.answers, draft.siteName || shared?.name || "") : null), [draft, shared]);

  if (!shared || !draft || !plan || !plan.ready || !plan.recommendation) {
    return (
      <main id="content" className="mx-auto max-w-3xl px-4 py-14">
        <h1 className="font-display text-4xl">This plan is not available</h1>
        <p className="mt-3 text-muted">
          The link may be wrong, or the person who made the plan has stopped sharing it. Ask them for a new link or QR code.
        </p>
        <Link to="/wizard" className={`${btnPrimary} mt-6 inline-flex`}>
          Make a plan of your own
        </Link>
      </main>
    );
  }

  const cfg = CONFIGS[plan.recommendation.configId];
  const place = draft.answers.location.label;

  async function openInPlanner() {
    const mine = useDraft.getState();
    if (mine.answers.intent && !(await confirmDialog({ title: "Replace your draft?", message: "Opening this plan puts a copy in your planner and replaces the words in your current draft on this device.", confirmLabel: "Open it" }))) return;
    if (!draft) return;
    mine.loadShared(draft);
    void navigate({ to: "/plan" });
  }

  return (
    <main id="content" className="mx-auto max-w-4xl px-4 py-10">
      <p className="text-sm text-kelp-deep">Shared plan · id <span className="font-mono">{shared.public_id}</span></p>
      <h1 className="mt-1 font-display text-4xl sm:text-5xl">{plan.siteName}</h1>
      <p className="mt-3 max-w-2xl text-muted">
        {cfg.name} · {plan.stationCount} station{plan.stationCount === 1 ? "" : "s"} · {cfg.tag}
        {place ? ` · ${place}` : ""}. Saved {new Date(shared.updated_at).toLocaleDateString("en-US", { dateStyle: "long" })}.
      </p>
      <div className="no-print mt-5 flex flex-wrap gap-2">
        <button className={btnPrimary} onClick={() => void openInPlanner()}>
          Open in the planner
        </button>
        <button className={btnGhost} onClick={() => window.print()}>
          <Printer className="mr-1.5 inline size-4" aria-hidden="true" />
          Print
        </button>
      </div>

      <section className="mt-8 grid gap-3">
        <h2 className="font-display text-2xl">Why this station</h2>
        {plan.recommendation.conflicts.length ? (
          <ul className="grid gap-1 rounded-xl border border-copper px-4 py-3 text-sm">
            {plan.recommendation.conflicts.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        ) : null}
        <ul className="grid gap-2 text-sm">
          {plan.recommendation.reasons.map((r) => (
            <li key={r} className="border-l-2 border-line pl-3">
              {r}
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-8">
        <h2 className="font-display text-2xl">Sensors</h2>
        <ul className="mt-3 grid gap-2 text-sm">
          {plan.sensors.map((s) => (
            <li key={s.id} className="rounded-xl border border-line bg-card px-4 py-3">
              <span className="font-medium">{s.name}</span> <span className="text-muted">({s.iface}, {statusLabel(s.status)}). {s.note}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-8">
        <h2 className="font-display text-2xl">Checklist</h2>
        {TASK_GROUPS.map((group) => {
          const tasks = plan.tasks.filter((t) => t.group === group);
          if (!tasks.length) return null;
          return (
            <div key={group} className="mt-4">
              <h3 className="eyebrow">{group}</h3>
              <ul className="mt-2 grid gap-1.5 text-sm">
                {tasks.map((t) => (
                  <li key={t.id} className="border-l-2 border-line pl-3">
                    {t.label}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </section>

      <section className="mt-8">
        <h2 className="font-display text-2xl">Goal posts</h2>
        <ul className="mt-3 grid gap-2 text-sm">
          {draft.goals.map((g) => (
            <li key={g.id} className="border-l-2 border-line pl-3">
              {g.text}
            </li>
          ))}
        </ul>
      </section>

      <section className="no-print mt-8">
        <h2 className="font-display text-2xl">Pass it on</h2>
        <div className="mt-3">
          <PlanShare publicId={id} name={plan.siteName} enabled />
        </div>
        <details className="mt-6">
          <summary className="cursor-pointer text-sm text-kelp underline underline-offset-4">The whole plan as plain text</summary>
          <pre className="mt-3 max-w-full overflow-x-auto whitespace-pre-wrap rounded-xl border border-line bg-paper-deep p-4 text-xs">
            {planToText(draft.answers, plan, draft.goals, {}, draft.goalLog)}
          </pre>
        </details>
      </section>
    </main>
  );
}
