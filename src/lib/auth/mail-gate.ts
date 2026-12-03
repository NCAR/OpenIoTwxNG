/**
 * How many account emails one address may be sent. Without this, anyone could use the "send it again" and "forgot
 * password" forms to fill a stranger's inbox, however many addresses of their own they come from.
 *
 * It counts per recipient (lower-cased), per kind, and is per server process: with several copies of the app the limit is
 * a small multiple of these numbers, which still stops a script. The people who ask are never told they were limited
 * (the forms always give the same answer), so this cannot be used to probe which addresses have accounts.
 */
import { createRateLimiter } from "../support/info.ts";

export type MailKind = "verify" | "reset" | "changed";

export function createMailGate(now?: () => number) {
  const limiters: Record<MailKind, ReturnType<typeof createRateLimiter>> = {
    verify: createRateLimiter([{ windowMs: 3_600_000, max: 3 }, { windowMs: 86_400_000, max: 8 }], now),
    reset: createRateLimiter([{ windowMs: 3_600_000, max: 3 }, { windowMs: 86_400_000, max: 8 }], now),
    changed: createRateLimiter([{ windowMs: 3_600_000, max: 3 }, { windowMs: 86_400_000, max: 8 }], now),
  };
  return {
    /** Records the attempt and says whether the email may be sent. */
    allow(kind: MailKind, email: string): boolean {
      return limiters[kind].check(email.trim().toLowerCase()).ok;
    },
  };
}

export const mailGate = createMailGate();
