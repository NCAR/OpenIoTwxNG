import { useEffect, useState } from "react";
import { authClient } from "@/lib/auth/client";
import { Notice, btnGhost } from "@/components/platform-ui";

type Me = { email: string; emailVerified: boolean; emailLimited: boolean };

/**
 * The account page's "confirm your email address" card. An account that has not confirmed is limited, not blocked: it can
 * sign in and plan, but cannot register stations yet. The card says so, and can send the email again (a few a day at most:
 * the server limits it, and answers the same way when it does).
 *
 * `result` is what the link in the email sent the person back with: "verified", or the name of an error.
 */
export function EmailConfirmCard({ me, result }: { me: Me; result?: { verified?: true; error?: string } }) {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cool, setCool] = useState(false);

  useEffect(() => {
    if (!cool) return;
    const t = setTimeout(() => setCool(false), 30_000);
    return () => clearTimeout(t);
  }, [cool]);

  async function again() {
    setBusy(true);
    setError(null);
    const res = await authClient.sendVerificationEmail({ email: me.email, callbackURL: "/account?verified=1" });
    setBusy(false);
    if (res.error?.status === 429) {
      setError("That is a lot of tries. Please wait a few minutes.");
      return;
    }
    // Whatever the server did with it (sent, or held back to protect the address), the answer is the same.
    setSent(true);
    setCool(true);
  }

  if (me.emailVerified) {
    return result?.verified ? (
      <p className="mt-4 rounded-xl border border-kelp bg-card px-4 py-3 text-sm" role="status" data-testid="email-status">
        Your email address is confirmed. Thank you.
      </p>
    ) : null;
  }
  if (!me.emailLimited) return null;

  return (
    <section className="mt-4 rounded-2xl border border-copper bg-card p-5" data-testid="email-confirm">
      <h2 className="font-display text-xl">Confirm your email address</h2>
      <p className="mt-2 text-sm text-muted">
        We sent a link to <strong className="text-ink">{me.email}</strong>. Until you open it you can sign in and plan your system, but you cannot register stations.
      </p>
      {result?.error ? (
        <div className="mt-3">
          <Notice>That link has expired or was already used. Send a new one below.</Notice>
        </div>
      ) : null}
      {sent ? (
        <p className="mt-3 text-sm" role="status" data-testid="email-resent">
          If that address can still be confirmed, a new email is on its way. It can take a few minutes; check your spam folder too.
        </p>
      ) : null}
      {error ? (
        <div className="mt-3">
          <Notice>{error}</Notice>
        </div>
      ) : null}
      <button type="button" className={`${btnGhost} mt-4`} disabled={busy || cool} onClick={() => void again()}>
        {busy ? "Sending…" : cool ? "Sent. Check your email" : "Send the email again"}
      </button>
    </section>
  );
}
