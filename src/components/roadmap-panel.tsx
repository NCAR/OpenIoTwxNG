import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import type { ReactNode } from "react";
import type { NavId } from "@/lib/chat/navigation";
import { ROADMAP } from "@/lib/chat/roadmap";
import { useRoadmap } from "@/lib/chat/use-roadmap";
import { cn } from "@/lib/utils";
import { configureHref } from "@/lib/wizard/plan";

/** A link to one of the site's places, by the names the chat and the roadmap use. */
export function PlaceLink({ id, className, children, flashHref }: { id: NavId | "station"; className?: string; children: ReactNode; flashHref?: string }) {
  switch (id) {
    case "wizard":
      return <Link to="/wizard" className={className}>{children}</Link>;
    case "plan":
      return <Link to="/plan" className={className}>{children}</Link>;
    case "analysis":
      return <Link to="/analysis" className={className}>{children}</Link>;
    case "forecast":
      return <Link to="/forecast" className={className}>{children}</Link>;
    case "community":
      return <Link to="/community" className={className}>{children}</Link>;
    case "library":
      return <Link to="/library" className={className}>{children}</Link>;
    case "map":
      return <Link to="/map" className={className}>{children}</Link>;
    case "deploy":
      return <Link to="/deploy" search={{ station: undefined }} className={className}>{children}</Link>;
    case "track":
      return <Link to="/track" search={{ station: undefined }} className={className}>{children}</Link>;
    case "gdex":
      return <Link to="/gdex" className={className}>{children}</Link>;
    case "signin":
      return <Link to="/login" search={{ next: "/plan" }} className={className}>{children}</Link>;
    case "flash":
      return <a href={flashHref ?? "/flash-wizard/index.html"} className={className}>{children}</a>;
    case "stations":
    case "station":
    default:
      return <Link to="/account" className={className}>{children}</Link>;
  }
}

/**
 * Where the person is on the road from the survey to the forecast. The site ticks what it can see (the plan is complete, a station is sending);
 * the steps that happen away from the computer are ticked here, or by telling the chat. The ticks are kept with the plan, on this device and, when
 * the plan is saved in the account, in the account.
 */
export function RoadmapPanel() {
  const { list, next, plan, signedIn, tick } = useRoadmap();
  const flashHref = configureHref(plan);
  return (
    <section className="no-print mt-8 rounded-2xl border border-line bg-card p-5" aria-labelledby="roadmap-title" data-testid="roadmap">
      <p className="text-sm text-kelp-deep">Where you are</p>
      <h2 id="roadmap-title" className="mt-1 font-display text-2xl">
        Your road to data
      </h2>
      <p className="mt-2 text-sm text-muted">
        Ten steps from the survey to the forecast. The site ticks the ones it can see; tick the others as you do them, or tell the chat (&ldquo;I printed the housing&rdquo;,
        &ldquo;what&rsquo;s next?&rdquo;).{" "}
        {signedIn ? "Your progress is saved with your plan in your account once you have saved it." : "Your progress is saved on this device. Sign in and save the plan to keep it in your account."}
      </p>
      <ol className="mt-4 grid gap-2">
        {list.map(({ step, done, seen }, i) => {
          const current = next?.id === step.id;
          return (
            <li
              key={step.id}
              aria-current={current ? "step" : undefined}
              data-step={step.id}
              data-state={done ? "done" : current ? "next" : "later"}
              className={cn(
                "grid gap-x-3 gap-y-1 rounded-xl border px-3 py-3 sm:grid-cols-[2rem_minmax(0,1fr)_auto]",
                current ? "border-kelp bg-brand-soft" : "border-line",
                done && "opacity-80",
              )}
            >
              <span
                aria-hidden="true"
                className={cn("grid size-7 place-items-center rounded-full text-xs font-semibold", done ? "bg-kelp text-paper" : current ? "border-2 border-kelp text-kelp-deep" : "border border-line text-muted")}
              >
                {done ? <Check className="size-4" /> : i + 1}
              </span>
              <div className="min-w-0">
                <p className="font-medium">
                  {step.title.replace(/ \(optional\)$/, "")}
                  {step.optional ? <span className="ml-2 text-xs font-normal text-muted">optional</span> : null}
                  {current ? <span className="ml-2 rounded-full bg-kelp px-2 py-0.5 text-xs font-medium text-paper">You are here</span> : null}
                </p>
                <p className="text-sm text-muted">{step.summary}</p>
                {current ? <p className="mt-1 text-sm">{step.guide}</p> : null}
              </div>
              <div className="flex flex-wrap items-center gap-3 sm:justify-end">
                {step.go && !done ? (
                  <PlaceLink id={step.go.id} flashHref={flashHref} className="text-sm text-kelp underline underline-offset-4 transition-colors hover:text-kelp-deep">
                    {step.go.label}
                  </PlaceLink>
                ) : null}
                {step.auto ? (
                  <span className="text-xs text-muted">{done ? (seen ? "Done: the site can see it" : "Done") : "Ticked by the site"}</span>
                ) : (
                  <label className="flex cursor-pointer items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4" checked={done} onChange={(e) => tick(step.id, e.target.checked)} aria-label={`${step.title}: done`} />
                    Done
                  </label>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="mt-3 text-xs text-muted">{ROADMAP.length} steps. The optional ones can be left out.</p>
    </section>
  );
}
