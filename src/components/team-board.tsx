import { toast } from "sonner";
import { assignPlanTask, claimPlanTask, planBoard, tickPlanTask } from "@/lib/platform/teams-api";
import { useAsync } from "@/lib/platform/hooks";
import { skillForTask, skillLabel, canAssign, canTick } from "@/lib/platform/teams";
import { TASK_GROUPS } from "@/lib/wizard/plan";
import { Notice, btnGhost } from "@/components/platform-ui";
import { cn } from "@/lib/utils";

/**
 * The shared task list of one plan: every task has one person and a done mark. A team leader gives tasks out; anyone in the team can take a
 * task nobody has; whoever has a task (or a leader) ticks it. Tasks that need a printer point at the people who have one.
 */
export function TeamBoard({ planId, onChanged }: { planId: string; onChanged?: () => void }) {
  const board = useAsync(() => planBoard({ data: { planId } }), [planId], 15000);
  const b = board.data;

  async function act(fn: () => Promise<unknown>) {
    try {
      await fn();
      await board.reload();
      onChanged?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not work");
    }
  }

  if (board.loading && !b) return <p className="text-sm text-muted">Opening the task list…</p>;
  if (!b) return <Notice>{board.error ?? "This plan is not available to you."}</Notice>;

  const nameOf = (uid: string | null) => (uid ? (b.people.find((p) => p.userId === uid)?.name ?? "Someone who left") : null);
  const done = b.tasks.filter((t) => t.done).length;
  const leader = canAssign(b.role);

  return (
    <div>
      <p className="text-sm text-muted">
        {done} of {b.tasks.length} done
        {b.tasks.length ? ` · ${b.tasks.filter((t) => !t.assignee).length} not given to anyone yet` : ""}
      </p>
      {!b.tasks.length ? <p className="mt-3 text-sm text-muted">This plan has no task list yet. Finish its wizard answers and save it again.</p> : null}
      {TASK_GROUPS.map((group) => {
        const items = b.tasks.filter((t) => t.group === group);
        if (!items.length) return null;
        return (
          <section key={group} className="mt-5">
            <h3 className="font-display text-lg">{group}</h3>
            <ul className="mt-2 grid gap-2">
              {items.map((t) => {
                const need = skillForTask(t.id);
                const mayTick = canTick({ role: b.role, userId: b.you, assignee: t.assignee });
                const options = [...b.people].sort((x, y) => Number(need ? y.skills.includes(need) : 0) - Number(need ? x.skills.includes(need) : 0));
                return (
                  <li key={t.id} className="rounded-2xl border border-line bg-card p-3">
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-kelp)]"
                        checked={t.done}
                        disabled={!mayTick}
                        aria-label={`Done: ${t.label}`}
                        title={mayTick ? undefined : "Only the person who has this task, or a team leader, can tick it"}
                        onChange={(e) => void act(() => tickPlanTask({ data: { planId, taskId: t.id, done: e.target.checked } }))}
                      />
                      <div className="min-w-0 flex-1">
                        <p className={cn("text-sm font-medium", t.done && "text-muted line-through")}>{t.label}</p>
                        {t.detail ? <p className="mt-0.5 text-xs text-muted">{t.detail}</p> : null}
                        {need ? <p className="mt-1 text-xs text-kelp-deep">Needs someone with a printer</p> : null}
                        {t.done && t.doneBy ? <p className="mt-1 text-xs text-muted">Done by {nameOf(t.doneBy)}</p> : null}
                      </div>
                      <div className="shrink-0 text-right text-sm">
                        {leader ? (
                          <select
                            aria-label={`Who does: ${t.label}`}
                            className="min-h-10 max-w-44 rounded-full border border-line bg-paper px-3 text-sm"
                            value={t.assignee ?? ""}
                            onChange={(e) => void act(() => assignPlanTask({ data: { planId, taskId: t.id, assignee: e.target.value || null } }))}
                          >
                            <option value="">Nobody yet</option>
                            {options.map((p) => (
                              <option key={p.userId} value={p.userId}>
                                {p.name}
                                {need && p.skills.includes(need) ? ` (${skillLabel(need).toLowerCase()})` : ""}
                              </option>
                            ))}
                          </select>
                        ) : t.assignee ? (
                          <span className={cn(t.assignee === b.you && "font-medium text-kelp-deep")}>{t.assignee === b.you ? "You" : nameOf(t.assignee)}</span>
                        ) : (
                          <button type="button" className={btnGhost} onClick={() => void act(() => claimPlanTask({ data: { planId, taskId: t.id } }))}>
                            I'll take it
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
