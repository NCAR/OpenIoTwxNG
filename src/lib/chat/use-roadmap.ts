import { useEffect, useMemo, useState } from "react";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { listMyStations } from "@/lib/platform/api";
import { buildPlan } from "@/lib/wizard/plan";
import { useDraft } from "@/lib/wizard/store";
import { nextStep, statuses, type RoadmapInput, type StepId } from "./roadmap.ts";

/** What the site can see on its own for the road (the survey, the plan, a station sending, GDEX consent), plus the steps the person ticked. */
export function roadmapInput(args: {
  answers: { intent: unknown };
  planReady: boolean;
  stations: { reporting: boolean; gdex: boolean }[];
  ticks: Record<string, boolean>;
}): RoadmapInput {
  return {
    surveyDone: Boolean(args.answers.intent),
    planReady: args.planReady,
    reporting: args.stations.some((s) => s.reporting),
    gdexConsent: args.stations.some((s) => s.gdex),
    ticks: args.ticks as RoadmapInput["ticks"],
  };
}

/** The road, for a page: where the person is, what is next, and a way to tick a step. */
export function useRoadmap() {
  const { user } = useCurrentUserState();
  const answers = useDraft((s) => s.answers);
  const siteName = useDraft((s) => s.siteName);
  const ticks = useDraft((s) => s.roadmap);
  const setStep = useDraft((s) => s.setRoadmapStep);
  const [stations, setStations] = useState<{ reporting: boolean; gdex: boolean }[]>([]);

  useEffect(() => {
    if (!user) {
      setStations([]);
      return;
    }
    let alive = true;
    listMyStations()
      .then((rows) => alive && setStations(rows.filter((r) => r.source === "device").map((r) => ({ reporting: Boolean(r.last_seen_at), gdex: Boolean(r.gdex_consent) }))))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [user]);

  const plan = useMemo(() => buildPlan(answers, siteName), [answers, siteName]);
  const input = useMemo(() => roadmapInput({ answers, planReady: plan.ready && Boolean(plan.recommendation), stations, ticks }), [answers, plan, stations, ticks]);
  const list = useMemo(() => statuses(input), [input]);
  const next = useMemo(() => nextStep(list), [list]);
  return { signedIn: Boolean(user), plan, input, list, next, tick: (id: StepId, done: boolean) => setStep(id, done) };
}
