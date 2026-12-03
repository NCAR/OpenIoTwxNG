import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth/client";
import { authFeatures } from "@/lib/auth/features";
import { useAsync } from "@/lib/platform/hooks";

export const Route = createFileRoute("/forgot-password")({
  head: () => ({ meta: [{ title: "Forgot your password | OpenIoTwx" }] }),
  component: ForgotPassword,
});

function ForgotPassword() {
  const features = useAsync(() => authFeatures(), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setError("That email address doesn't look right.");
      return;
    }
    setBusy(true);
    const res = await authClient.requestPasswordReset({ email, redirectTo: "/reset-password" });
    setBusy(false);
    // The same answer whether or not the address has an account, so this page cannot be used to find out who is registered.
    // Only "too many tries" is different, and it says nothing about the address.
    if (res.error?.status === 429) {
      setError("That is a lot of tries. Please wait a few minutes and try again.");
      return;
    }
    setSent(true);
  }

  const noMail = features.data && !features.data.email;

  return (
    <main id="content" className="mx-auto grid max-w-md px-4 py-14">
      <p className="text-sm text-kelp-deep">Your account</p>
      <h1 className="mt-1 font-display text-4xl">Forgot your password?</h1>
      {noMail ? (
        <p className="mt-3 rounded-xl border border-line bg-card p-4 text-muted" data-testid="reset-unavailable">
          This site is not set up to send email, so a password cannot be reset here. Please{" "}
          <Link to="/contact" className="text-kelp underline underline-offset-4">
            contact us
          </Link>{" "}
          and we will help.
        </p>
      ) : sent ? (
        <div className="mt-3 grid gap-3 rounded-2xl border border-line bg-card p-5" data-testid="reset-sent">
          <p>If there is an account for that address, we have sent it a link to choose a new password. The link works once, for an hour.</p>
          <p className="text-sm text-muted">It can take a few minutes. Check your spam folder too.</p>
        </div>
      ) : (
        <>
          <p className="mt-3 text-muted">Enter the email address of your account and we will send you a link to choose a new password.</p>
          <form method="post" onSubmit={submit} noValidate className="mt-6 grid gap-4 rounded-2xl border border-line bg-card p-5">
            <label className="grid gap-1 text-sm">
              Email
              <input name="email" type="email" autoComplete="email" className="min-h-11 rounded-xl border border-line bg-paper px-3" />
            </label>
            {error ? (
              <p role="alert" className="rounded-xl border border-copper px-3 py-2 text-sm">
                {error}
              </p>
            ) : null}
            <button type="submit" disabled={busy} className="btn-glow min-h-12 rounded-full bg-kelp px-5 text-sm font-medium text-paper disabled:opacity-60">
              {busy ? "One moment…" : "Send me a link"}
            </button>
          </form>
        </>
      )}
      <Link to="/login" search={{ next: "/account" }} className="mt-4 text-left text-sm text-kelp underline underline-offset-4 hover:text-kelp-deep">
        Back to sign in
      </Link>
    </main>
  );
}
