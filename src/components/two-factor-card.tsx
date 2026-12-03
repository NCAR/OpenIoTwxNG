import { useEffect, useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth/client";
import { Notice, btnGhost, btnPrimary } from "@/components/platform-ui";

type Me = {
  twoFactorEnabled: boolean;
  /** A staff role is waiting for two-step sign-in. */
  twoFactorRequired: boolean;
  /** Staff must keep it on. */
  twoFactorMandatory: boolean;
  staffRole: "user" | "admin" | "superadmin";
};

type Step = "idle" | "password" | "scan" | "codes";
type Intent = "enable" | "codes" | "disable";

/** The QR code, drawn from the module matrix as one SVG path. Black on white with a quiet zone, so any app can scan it. */
function Qr({ text }: { text: string }) {
  const [path, setPath] = useState<{ d: string; size: number } | null>(null);
  useEffect(() => {
    let live = true;
    void import("qrcode").then((qr) => {
      if (!live) return;
      const { size, data } = qr.create(text, { errorCorrectionLevel: "M" }).modules;
      let d = "";
      for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) if (data[y * size + x]) d += `M${x + 4} ${y + 4}h1v1h-1z`;
      }
      setPath({ d, size: size + 8 });
    });
    return () => {
      live = false;
    };
  }, [text]);
  if (!path) return <div className="size-48 animate-pulse rounded-lg bg-paper-deep" aria-hidden="true" />;
  return (
    <svg
      role="img"
      aria-label="QR code to scan with your authenticator app"
      viewBox={`0 0 ${path.size} ${path.size}`}
      className="size-48 rounded-lg border border-line"
      shapeRendering="crispEdges"
      data-testid="totp-qr"
    >
      <rect width={path.size} height={path.size} fill="#fff" />
      <path d={path.d} fill="#000" />
    </svg>
  );
}

const group = (secret: string) => secret.replace(/(.{4})/g, "$1 ").trim();

/**
 * Two-step sign-in on the account page: turn it on (scan a QR code, confirm with a code, keep the backup codes), make
 * new backup codes, or turn it off. Each of those asks for the password again, so a borrowed, signed-in browser cannot
 * change it. Administrators cannot turn it off: the staff role only counts while it is on.
 */
export function TwoFactorCard({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const [step, setStep] = useState<Step>("idle");
  const [intent, setIntent] = useState<Intent>("enable");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [uri, setUri] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);

  const secret = (() => {
    try {
      return new URL(uri).searchParams.get("secret") ?? "";
    } catch {
      return "";
    }
  })();

  const ask = (next: Intent) => {
    setIntent(next);
    setStep("password");
    setError(null);
    setNote(null);
  };
  const reset = () => {
    setStep("idle");
    setUri("");
    setCodes([]);
    setSaved(false);
    setError(null);
  };

  async function submitPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password") ?? "");
    if (!password) return setError("Enter your password.");
    setBusy(true);
    setError(null);
    try {
      if (intent === "enable") {
        const res = await authClient.twoFactor.enable({ password });
        if (res.error || !res.data) return setError("That password isn't right.");
        if (res.data.method !== "totp") return setError("This site is not set up for authenticator apps. Tell an administrator.");
        setUri(res.data.totpURI);
        setCodes(res.data.backupCodes);
        setStep("scan");
      } else if (intent === "codes") {
        const res = await authClient.twoFactor.generateBackupCodes({ password });
        if (res.error || !res.data) return setError("That password isn't right.");
        setCodes(res.data.backupCodes);
        setSaved(false);
        setStep("codes");
      } else {
        const res = await authClient.twoFactor.disable({ password });
        if (res.error) return setError("That password isn't right.");
        reset();
        setNote("Two-step sign-in is off.");
        onChanged();
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\s+/g, "");
    if (!/^\d{6}$/.test(code)) return setError("The code is 6 digits.");
    setBusy(true);
    setError(null);
    try {
      const res = await authClient.twoFactor.verifyTotp({ code });
      if (res.error) return setError("That code didn't work. Use the newest code in your app and try again.");
      setStep("codes");
    } finally {
      setBusy(false);
    }
  }

  const download = () => {
    const text = `OpenIoTwx backup codes\nEach code works once. Keep this file somewhere safe and private.\n\n${codes.join("\n")}\n`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    a.download = "openiotwx-backup-codes.txt";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const status = me.twoFactorEnabled ? "On" : me.twoFactorRequired ? "Required" : "Off";

  return (
    <section aria-labelledby="two-factor" className="mt-8 rounded-2xl border border-line bg-card p-5" data-testid="two-factor-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="two-factor" className="font-display text-2xl">
          Two-step sign-in
        </h2>
        <span
          data-testid="two-factor-status"
          className={`rounded-full border px-3 py-1 text-xs ${me.twoFactorEnabled ? "border-kelp text-kelp-deep" : me.twoFactorRequired ? "border-copper" : "border-line text-muted"}`}
        >
          {status}
        </span>
      </div>

      {step === "idle" ? (
        <>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            {me.twoFactorEnabled
              ? "When you sign in, you also enter a 6-digit code from your authenticator app. A stolen password alone is not enough."
              : "Add a 6-digit code from an authenticator app (Microsoft Authenticator, Google Authenticator, 1Password, Bitwarden, 2FAS and others) to your sign-in. It is free and needs no text messages."}
          </p>
          {me.twoFactorRequired ? (
            <div className="mt-3">
              <Notice>
                You are {me.staffRole === "superadmin" ? "a super-admin" : "an administrator"}. Turn on two-step sign-in to use the admin console: until you do,
                this account works like an ordinary one.
              </Notice>
            </div>
          ) : null}
          {note ? <p className="mt-3 text-sm text-kelp-deep">{note}</p> : null}
          <div className="mt-4 flex flex-wrap gap-2">
            {me.twoFactorEnabled ? (
              <>
                <button type="button" className={btnGhost} onClick={() => ask("codes")}>
                  Make new backup codes
                </button>
                {me.twoFactorMandatory ? (
                  <p className="self-center text-xs text-muted">Required for administrators, so it can't be turned off here.</p>
                ) : (
                  <button type="button" className={btnGhost} onClick={() => ask("disable")}>
                    Turn off
                  </button>
                )}
              </>
            ) : (
              <button type="button" className={btnPrimary} onClick={() => ask("enable")}>
                Turn on two-step sign-in
              </button>
            )}
          </div>
        </>
      ) : null}

      {step === "password" ? (
        <form onSubmit={submitPassword} noValidate className="mt-3 grid max-w-sm gap-3">
          <p className="text-sm text-muted">
            {intent === "enable"
              ? "Enter your password to start."
              : intent === "codes"
                ? "Enter your password to make new backup codes. The old ones stop working."
                : "Enter your password to turn two-step sign-in off."}
          </p>
          <label className="grid gap-1 text-sm">
            Password
            <input name="password" type="password" autoComplete="current-password" className="min-h-11 rounded-xl border border-line bg-paper px-3" />
          </label>
          {error ? <Notice>{error}</Notice> : null}
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className={btnPrimary}>
              {busy ? "Checking…" : "Continue"}
            </button>
            <button type="button" className={btnGhost} onClick={reset}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {step === "scan" ? (
        <div className="mt-3 grid gap-4">
          <ol className="grid max-w-2xl list-decimal gap-1 pl-5 text-sm">
            <li>Open your authenticator app and add an account (usually a plus button).</li>
            <li>Scan this code, or type the key below into the app.</li>
            <li>Enter the 6-digit code the app shows, to check that it works.</li>
          </ol>
          <div className="flex flex-wrap items-start gap-5">
            <Qr text={uri} />
            <div className="grid gap-1 text-sm">
              <span className="text-muted">Can't scan? Type this key (spaces don't matter):</span>
              <code data-testid="totp-secret" className="rounded-lg bg-paper-deep px-3 py-2 font-mono text-sm tracking-wider sm:text-base">
                {group(secret)}
              </code>
            </div>
          </div>
          <form onSubmit={submitCode} noValidate className="grid max-w-sm gap-3">
            <label className="grid gap-1 text-sm">
              6-digit code from the app
              <input
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={7}
                className="min-h-11 rounded-xl border border-line bg-paper px-3 font-mono text-lg tracking-widest"
              />
            </label>
            {error ? <Notice>{error}</Notice> : null}
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className={btnPrimary}>
                {busy ? "Checking…" : "Turn on"}
              </button>
              <button type="button" className={btnGhost} onClick={reset}>
                Cancel
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {step === "codes" ? (
        <div className="mt-3 grid gap-3">
          <p className="max-w-2xl text-sm">
            <strong>Save these backup codes now.</strong> If you lose your phone, each code lets you in once. They are shown only this time; keep them in a password manager or print them.
          </p>
          <ul data-testid="backup-codes" className="grid max-w-md grid-cols-2 gap-2 font-mono text-base">
            {codes.map((c) => (
              <li key={c} className="rounded-lg bg-paper-deep px-3 py-2">
                {c}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={btnGhost}
              onClick={() => void navigator.clipboard.writeText(codes.join("\n")).then(() => setNote("Copied."))}
            >
              Copy
            </button>
            <button type="button" className={btnGhost} onClick={download}>
              Download as a file
            </button>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="size-5" />I have saved these codes somewhere safe.
          </label>
          <div>
            <button
              type="button"
              disabled={!saved}
              className={btnPrimary}
              onClick={() => {
                reset();
                setNote("Two-step sign-in is on.");
                onChanged();
              }}
            >
              Done
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
