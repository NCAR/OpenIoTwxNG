import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { FlowSteps } from "@/components/flow-steps";
import { hasFlasherSetup } from "@/lib/wizard/flasher-setup";
import { buildPlan, configureHref } from "@/lib/wizard/plan";
import { useDraft } from "@/lib/wizard/store";

export const Route = createFileRoute("/flash")({
  head: () => ({ meta: [{ title: "Step 2: Flash | OpenIoTwx" }] }),
  component: FlashPage,
});

/**
 * Step 2 is the flasher's own second page, which needs the settings made in step 1. So this address is not a page of its own:
 * with settings it goes straight to the flasher's flashing page; without them it says to configure first.
 */
function FlashPage() {
  const answers = useDraft((state) => state.answers);
  const siteName = useDraft((state) => state.siteName);
  const configure = configureHref(buildPlan(answers, siteName));
  const [state, setState] = useState<"checking" | "configure">("checking");
  useEffect(() => {
    if (hasFlasherSetup()) window.location.replace(`${import.meta.env.BASE_URL}flash-wizard/flash.html`);
    else setState("configure");
  }, []);
  return (
    <main id="content" className="mx-auto max-w-5xl px-4 py-8">
      <FlowSteps current={2} />
      {state === "checking" ? (
        <p className="mt-6 text-muted">Opening the flasher…</p>
      ) : (
        <section className="rounded-2xl border border-line bg-card p-6" role="status">
          <h1 className="font-display text-3xl sm:text-4xl">Configure your station first</h1>
          <p className="mt-3 max-w-2xl text-muted">
            Flashing needs the settings you make in step 1: the station, its key and the Wi-Fi. Configure it, and the flashing page opens
            right after.
          </p>
          <a
            href={configure}
            className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full bg-kelp px-5 text-sm font-medium text-paper transition-[filter] duration-150 not-disabled:hover:brightness-110"
          >
            Go to Configure
          </a>
        </section>
      )}
    </main>
  );
}
