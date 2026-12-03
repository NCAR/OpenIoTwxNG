import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth/client";

/**
 * The second step of signing in: the 6-digit code from the authenticator app, or one of the one-time backup codes.
 * It runs after the password was right (`needsSecondStep`); the server answers with a session only when the code is.
 * What went wrong is never spelled out beyond "that code did not work", so a wrong guess teaches nothing.
 */
export function TwoFactorStep({ onDone, onCancel }: { onDone: () => void | Promise<void>; onCancel?: () => void }) {
  const [backup, setBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const raw = String(new FormData(e.currentTarget).get("code") ?? "");
    const code = backup ? raw.trim() : raw.replace(/\s+/g, "");
    setError(null);
    if (!code) return setError(backup ? "Enter one of your backup codes." : "Enter the 6-digit code from your app.");
    if (!backup && !/^\d{6}$/.test(code)) return setError("The code is 6 digits.");
    setBusy(true);
    const res = backup ? await authClient.twoFactor.verifyBackupCode({ code }) : await authClient.twoFactor.verifyTotp({ code });
    if (res.error) {
      setBusy(false);
      setError(
        backup
          ? "That backup code didn't work, or it was already used."
          : "That code didn't work. Use the newest code in your app (it changes every 30 seconds) and try again.",
      );
      return;
    }
    await onDone();
  }

  return (
    <form method="post" onSubmit={submit} noValidate className="mt-6 grid gap-4 rounded-2xl border border-line bg-card p-5" data-testid="two-factor-step">
      <p className="text-sm text-muted">
        {backup
          ? "Enter one of the backup codes you saved when you turned on two-step sign-in. Each one works once."
          : "Open your authenticator app and enter the 6-digit code for OpenIoTwx."}
      </p>
      <label className="grid gap-1 text-sm">
        {backup ? "Backup code" : "6-digit code"}
        <input
          key={backup ? "backup" : "totp"}
          name="code"
          inputMode={backup ? "text" : "numeric"}
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={backup ? 24 : 7}
          autoFocus
          className="min-h-11 rounded-xl border border-line bg-paper px-3 font-mono text-lg tracking-widest"
        />
      </label>
      {error ? (
        <p role="alert" className="rounded-xl border border-copper px-3 py-2 text-sm">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={busy}
        className="btn-glow min-h-12 rounded-full bg-kelp px-5 text-sm font-medium text-paper disabled:opacity-60"
      >
        {busy ? "Checking…" : "Continue"}
      </button>
      <div className="flex flex-wrap justify-between gap-3 text-sm">
        <button
          type="button"
          className="text-kelp underline underline-offset-4 transition-colors duration-150 hover:text-kelp-deep"
          onClick={() => {
            setBackup(!backup);
            setError(null);
          }}
        >
          {backup ? "Use my authenticator app" : "Use a backup code instead"}
        </button>
        {onCancel ? (
          <button type="button" className="text-muted underline underline-offset-4 hover:text-ink" onClick={onCancel}>
            Back
          </button>
        ) : null}
      </div>
    </form>
  );
}
