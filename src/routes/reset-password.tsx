import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth/client";

export const Route = createFileRoute("/reset-password")({
  head: () => ({ meta: [{ title: "Choose a new password | OpenIoTwx" }] }),
  validateSearch: (s: Record<string, unknown>): { token?: string; error?: string } => ({
    ...(typeof s.token === "string" && s.token ? { token: s.token } : {}),
    ...(typeof s.error === "string" && s.error ? { error: s.error } : {}),
  }),
  component: ResetPassword,
});

const MIN = 10;

function ResetPassword() {
  const { token, error: linkError } = Route.useSearch();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!token) return;
    const form = new FormData(e.currentTarget);
    const password = String(form.get("password") ?? "");
    const again = String(form.get("again") ?? "");
    setError(null);
    if (password.length < MIN) {
      setError(`That password is too short. Use ${MIN} characters or more.`);
      return;
    }
    if (password !== again) {
      setError("The two passwords are not the same.");
      return;
    }
    setBusy(true);
    const res = await authClient.resetPassword({ newPassword: password, token });
    setBusy(false);
    if (res.error) {
      setError(
        res.error.code === "INVALID_TOKEN"
          ? "This link has expired or was already used. Ask for a new one."
          : (res.error.message ?? "That didn't work. Ask for a new link and try again."),
      );
      return;
    }
    setDone(true);
  }

  const usable = Boolean(token) && !linkError;

  return (
    <main id="content" className="mx-auto grid max-w-md px-4 py-14">
      <p className="text-sm text-kelp-deep">Your account</p>
      <h1 className="mt-1 font-display text-4xl">Choose a new password</h1>
      {done ? (
        <div className="mt-3 grid gap-3 rounded-2xl border border-line bg-card p-5" data-testid="reset-done">
          <p>Your password is changed, and every device was signed out.</p>
          <Link to="/login" search={{ next: "/account" }} className="btn-glow inline-flex min-h-12 items-center justify-center rounded-full bg-kelp px-5 text-sm font-medium text-paper">
            Sign in
          </Link>
        </div>
      ) : !usable ? (
        <div className="mt-3 grid gap-3 rounded-2xl border border-copper bg-card p-5" role="alert" data-testid="reset-bad-link">
          <p>This link has expired, was already used, or is not complete.</p>
          <Link to="/forgot-password" className="text-kelp underline underline-offset-4 hover:text-kelp-deep">
            Send me a new link
          </Link>
        </div>
      ) : (
        <form method="post" onSubmit={submit} noValidate className="mt-6 grid gap-4 rounded-2xl border border-line bg-card p-5">
          <label className="grid gap-1 text-sm">
            New password
            <input name="password" type="password" autoComplete="new-password" className="min-h-11 rounded-xl border border-line bg-paper px-3" />
            <span className="text-xs text-muted">At least {MIN} characters.</span>
          </label>
          <label className="grid gap-1 text-sm">
            New password again
            <input name="again" type="password" autoComplete="new-password" className="min-h-11 rounded-xl border border-line bg-paper px-3" />
          </label>
          {error ? (
            <p role="alert" className="rounded-xl border border-copper px-3 py-2 text-sm">
              {error}
              {error.startsWith("This link") ? (
                <>
                  {" "}
                  <Link to="/forgot-password" className="underline underline-offset-4">
                    Send me a new link
                  </Link>
                </>
              ) : null}
            </p>
          ) : null}
          <button type="submit" disabled={busy} className="btn-glow min-h-12 rounded-full bg-kelp px-5 text-sm font-medium text-paper disabled:opacity-60">
            {busy ? "One moment…" : "Change my password"}
          </button>
        </form>
      )}
    </main>
  );
}
