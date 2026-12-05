import { useEffect } from "react";
import { noteSignedInUser } from "@/lib/auth/forget";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { savePlanProgress } from "@/lib/platform/api";
import { useDraft } from "@/lib/wizard/store";

const PLAN_KEY = "openiotwx-plan-id";

/**
 * Keeps the person's progress along the road with their saved plan in their account. When the ticks change, and they are signed in and have a saved
 * plan (the one they saved last or opened), the ticks are saved with that plan, a moment later so a few quick ticks make one request. It makes no
 * new plan and does not touch the plan's words. Mounted once, in the page's frame, so ticks made in the chat are kept too.
 */
export function RoadmapSync() {
  const { user } = useCurrentUserState();
  // A different person on the same device and tab gets none of the last person's settings, chat or plan.
  useEffect(() => {
    if (user) noteSignedInUser(user.id);
  }, [user]);
  useEffect(() => {
    if (!user) return;
    let timer: number | undefined;
    const unsubscribe = useDraft.subscribe((state, previous) => {
      if (!state.hydrated || state.roadmap === previous.roadmap) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        let id: string | null = null;
        try {
          id = window.localStorage.getItem(PLAN_KEY);
        } catch {
          /* no stored plan id: the progress stays on this device */
        }
        if (!id) return;
        void savePlanProgress({ data: { id, roadmap: useDraft.getState().roadmap } }).catch(() => undefined);
      }, 800);
    });
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [user]);
  return null;
}
