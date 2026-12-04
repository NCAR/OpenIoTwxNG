import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { PasswordField } from "@/components/password-field";
import { TwoFactorStep } from "@/components/two-factor-step";
import { authClient, needsSecondStep } from "@/lib/auth/client";
import { authFeatures } from "@/lib/auth/features";
import { useAsync } from "@/lib/platform/hooks";

export const Route = createFileRoute("/login")({
  head: () => ({ meta: [{ title: "Sign in | OpenIoTwx" }] }),
  validateSearch: (s: Record<string, unknown>) => ({
    // Same-site paths only: "//host" and "/\\host" would be read by browsers as another site.
    next: typeof s.next === "string" && /^\/(?![\\/])/.test(s.next) ? s.next : "/account",
  }),
  component: Login,
});

function Login() {
  const { next } = Route.useSearch();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The password was right and this account has two-step sign-in: ask for the code before a session starts.
  const [needCode, setNeedCode] = useState(false);
  // Is "Forgot your password?" worth offering? Only where the site can send email.
  const features = useAsync(() => authFeatures(), []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const confirm = String(form.get("confirm") ?? "");
    const name = String(form.get("name") ?? "").trim() || email.split("@")[0];
    setError(null);
    // The browser's own pop-ups ("Please lengthen this text…") look like nothing else on the site,
    // so the form checks itself and answers in the site's own message.
    if (mode === "in" && (!email || !password)) {
      setError("Wrong email or password.");
      return;
    }
    if (mode === "up") {
      if (!/^\S+@\S+\.\S+$/.test(email)) {
        setError("That email address doesn't look right.");
        return;
      }
      if (password.length < 10) {
        setError("That password is too short. Use 10 characters or more.");
        return;
      }
      // Only checked now, when the button is pressed, not while they type.
      if (password !== confirm) {
        setError("The two passwords don't match. Type them again.");
        return;
      }
    }
    setBusy(true);
    const res =
      mode === "up"
        ? await authClient.signUp.email({ email, password, name, callbackURL: "/account?verified=1" })
        : await authClient.signIn.email({ email, password });
    if (res.error) {
      setBusy(false);
      // Signing in never says which part was wrong or what the rules are.
      setError(mode === "in" ? "Wrong email or password." : (res.error.message ?? "That didn't work. Check the details and try again."));
      return;
    }
    if (mode === "in" && needsSecondStep(res.data)) {
      setBusy(false);
      setNeedCode(true);
      return;
    }
    // Full navigation so every server-rendered surface sees the new session.
    window.location.replace(next);
  }

  if (needCode) {
    return (
      <main id="content" className="mx-auto grid max-w-md px-4 py-14">
        <p className="text-sm text-kelp-deep">Your account</p>
        <h1 className="mt-1 font-display text-4xl">Enter your code</h1>
        <TwoFactorStep onDone={() => window.location.replace(next)} onCancel={() => setNeedCode(false)} />
      </main>
    );
  }

  const switchTo = (m: "in" | "up") => {
    setMode(m);
    setError(null);
  };
  const tab = (m: "in" | "up", label: string) => (
    <button
      type="button"
      role="tab"
      id={`tab-${m}`}
      aria-selected={mode === m}
      aria-controls="auth-panel"
      tabIndex={mode === m ? 0 : -1}
      onClick={() => switchTo(m)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          const other = m === "in" ? "up" : "in";
          switchTo(other);
          document.getElementById(`tab-${other}`)?.focus();
        }
      }}
      className={`relative z-10 min-h-11 rounded-full px-4 text-sm font-medium transition-colors duration-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kelp ${
        mode === m ? "text-paper" : "text-muted hover:text-ink"
      }`}
    >
      {label}
    </button>
  );

  return (
    <main id="content" className="mx-auto grid max-w-md px-4 py-14">
      <p className="text-sm text-kelp-deep">Your account</p>
      <div key={`head-${mode}`} className="step-in">
        <h1 className="mt-1 font-display text-4xl">{mode === "in" ? "Welcome back" : "Create an account"}</h1>
        <p className="mt-3 text-muted">
          {mode === "in"
            ? "Pick up your plans and stations where you left them."
            : "Save your plan, register your stations, and see their data from any device."}
        </p>
      </div>
      <div role="tablist" aria-label="Sign in or sign up" className="relative mt-6 grid grid-cols-2 gap-1 rounded-full border border-line bg-paper-deep p-1">
        <span
          aria-hidden="true"
          className={`absolute inset-y-1 left-1 w-[calc(50%-0.375rem)] rounded-full bg-kelp shadow-sm transition-transform duration-300 ease-out ${
            mode === "up" ? "translate-x-[calc(100%+0.25rem)]" : "translate-x-0"
          }`}
        />
        {tab("in", "Sign in")}
        {tab("up", "Sign up")}
      </div>
      <form
        id="auth-panel"
        role="tabpanel"
        aria-labelledby={`tab-${mode}`}
        method="post"
        onSubmit={submit}
        noValidate
        className="mt-4 rounded-2xl border border-line bg-card p-5"
      >
        <Fold open={mode === "up"}>
          <label className="grid gap-1 text-sm">
            Name
            <input name="name" autoComplete="name" tabIndex={mode === "up" ? 0 : -1} className="min-h-11 rounded-xl border border-line bg-paper px-3" />
          </label>
        </Fold>
        <div className="pb-4">
          <label className="grid gap-1 text-sm">
            Email
            <input name="email" type="email" autoComplete="email" className="min-h-11 rounded-xl border border-line bg-paper px-3" />
          </label>
        </div>
        <div className="pb-4">
          <PasswordField
            key={`pw-${mode}`}
            id="password"
            name="password"
            label="Password"
            autoComplete={mode === "in" ? "current-password" : "new-password"}
            hint={mode === "up" ? "At least 10 characters." : undefined}
          />
        </div>
        <Fold open={mode === "up"}>
          <PasswordField id="confirm" name="confirm" label="Confirm password" autoComplete="new-password" />
        </Fold>
        {mode === "in" && features.data?.email ? (
          <div className="-mt-1 pb-4">
            <Link to="/forgot-password" className="text-sm text-kelp underline underline-offset-4 hover:text-kelp-deep">
              Forgot your password?
            </Link>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="mb-4 rounded-xl border border-copper px-3 py-2 text-sm">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={busy}
          className="btn-glow mt-2 min-h-12 w-full rounded-full bg-kelp px-5 text-sm font-medium text-paper disabled:opacity-60"
        >
          {busy ? "One moment…" : mode === "in" ? "Sign in" : "Create account"}
        </button>
      </form>
      <p className="mt-5 text-center text-sm text-muted">
        {mode === "in" ? "Is this your first time? " : "Already have an account? "}
        <button
          type="button"
          onClick={() => switchTo(mode === "in" ? "up" : "in")}
          className="font-medium text-kelp underline underline-offset-4 transition-colors duration-150 hover:text-kelp-deep"
        >
          {mode === "in" ? "Sign up" : "Sign in"}
        </button>
      </p>
    </main>
  );
}

/** A part of the form that opens and closes smoothly (a row that grows from 0 to its height) instead of popping in. Closed, it can't be tabbed to or read. */
function Fold({ open, children }: { open: boolean; children: React.ReactNode }) {
  // While it opens or closes the part is clipped to its height; once it is fully open it is not, so a field's focus ring is not cut off.
  const [settled, setSettled] = useState(open);
  useEffect(() => {
    if (!open) {
      setSettled(false);
      return;
    }
    const id = window.setTimeout(() => setSettled(true), 320);
    return () => window.clearTimeout(id);
  }, [open]);
  return (
    <div
      className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}
      aria-hidden={!open}
      inert={!open}
    >
      <div className={`-mx-1.5 min-h-0 px-1.5 ${settled ? "overflow-visible" : "overflow-hidden"}`}>
        <div className="pb-4">{children}</div>
      </div>
    </div>
  );
}
