import { Copy, Download } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { btnGhost } from "@/components/platform-ui";

/** The address anyone can open for a shared plan. */
export const planLink = (publicId: string) => `${typeof window === "undefined" ? "" : window.location.origin}/p/${publicId}`;

/** A QR code for an address, as a picture (a data address) that can be shown and downloaded. Light squares on white, so it scans in dark mode too. */
export function useQr(text: string | null, size = 220) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!text) {
      setSrc(null);
      return;
    }
    QRCode.toDataURL(text, { width: size, margin: 2, errorCorrectionLevel: "M", color: { dark: "#0a1a3a", light: "#ffffff" } })
      .then((url) => alive && setSrc(url))
      .catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [text, size]);
  return src;
}

/**
 * A share link and QR code for something anyone can be given: a saved plan or a station. Anyone with the link or the code can open it,
 * signed in or not. The owner can stop sharing (and start again) with the button, and ask for a new link that replaces the old one
 * (`onRenew`). `onToggle` and `onRenew` are only given to the owner.
 */
export function LinkShare({
  link,
  idText,
  name,
  subject,
  enabled,
  onToggle,
  onRenew,
}: {
  link: string;
  /** A short id to show above the link (plans have one). */
  idText?: string;
  name: string;
  subject: "plan" | "station";
  enabled: boolean;
  onToggle?: (next: boolean) => void | Promise<void>;
  onRenew?: () => void | Promise<void>;
}) {
  const qr = useQr(enabled ? link : null);
  const [busy, setBusy] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Link copied");
    } catch {
      toast.error("Copy failed in this browser. Select the link and copy it.");
    }
  }
  async function run(fn: () => void | Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }
  const linkButton = "text-sm text-kelp underline underline-offset-4 transition-colors duration-150 hover:text-kelp-deep disabled:opacity-50";

  return (
    <div className="grid gap-4 rounded-2xl border border-line bg-card p-4 sm:grid-cols-[auto_1fr]" data-testid="plan-share">
      <div className="grid place-items-center">
        {enabled ? (
          qr ? (
            <img src={qr} alt={`QR code that opens the ${subject} ${name}`} width={176} height={176} className="rounded-lg border border-line bg-white" />
          ) : (
            <div className="grid size-44 place-items-center rounded-lg border border-line text-sm text-muted">Making the code…</div>
          )
        ) : (
          <div className="grid size-44 place-items-center rounded-lg border border-dashed border-line p-3 text-center text-sm text-muted">Sharing is off</div>
        )}
      </div>
      <div className="grid content-start gap-3 text-sm">
        {idText ? (
          <div>
            <p className="text-muted">{subject === "plan" ? "Plan id" : "Id"}</p>
            <p className="font-mono text-base" data-testid="plan-public-id">
              {idText}
            </p>
          </div>
        ) : null}
        {enabled ? (
          <>
            <div>
              <p className="text-muted">
                {subject === "plan"
                  ? "Share link. Anyone who has it can open the plan, signed in or not."
                  : "View-only link. Anyone who has it can see this station and its readings, signed in or not. They cannot change anything."}
              </p>
              <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label="Share link" className="mt-1 min-h-10 w-full rounded-lg border border-line bg-paper px-3 font-mono text-xs" />
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btnGhost} onClick={() => void copy()}>
                <Copy className="mr-1.5 inline size-4" aria-hidden="true" />
                Copy link
              </button>
              {qr ? (
                <a href={qr} download={`${subject}-${idText ?? "share"}.png`} className={btnGhost}>
                  <Download className="mr-1.5 inline size-4" aria-hidden="true" />
                  Download QR code
                </a>
              ) : null}
            </div>
          </>
        ) : (
          <p className="text-muted">
            This {subject} is private. The link and the QR code only open it while sharing is on. Turn sharing on to get them.
          </p>
        )}
        {onToggle || onRenew ? (
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            {onToggle ? (
              <button type="button" className={linkButton} disabled={busy} onClick={() => void run(() => onToggle(!enabled))}>
                {enabled ? `Stop sharing this ${subject}` : `Share this ${subject}`}
              </button>
            ) : null}
            {onRenew && enabled ? (
              <button type="button" className={linkButton} disabled={busy} onClick={() => void run(onRenew)}>
                Make a new link (the old one stops working)
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** A plan's id, share link and QR code. */
export function PlanShare({
  publicId,
  name,
  enabled,
  onToggle,
}: {
  publicId: string;
  name: string;
  enabled: boolean;
  onToggle?: (next: boolean) => void | Promise<void>;
}) {
  return <LinkShare link={planLink(publicId)} idText={publicId} name={name} subject="plan" enabled={enabled} onToggle={onToggle} />;
}
