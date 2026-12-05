import { twoFactorClient } from "better-auth/client/plugins";
import { forgetSessionData } from "./forget";
import { createAuthClient } from "better-auth/react";

/**
 * Better Auth client for the browser: email and password against this site's own `/api/auth/*`, plus the second step
 * (an authenticator app or a backup code).
 *
 * The session is an HttpOnly cookie that only the server can read or clear, so nothing is kept in the browser's own
 * storage, and sign-out is a request the server has to confirm.
 *
 * Signing in with a password for an account that has two-step sign-in answers `{ twoFactorRedirect: true }` instead of
 * starting a session: the pages then ask for the code (`components/two-factor-step.tsx`).
 */
export const authClient = createAuthClient({ plugins: [twoFactorClient()] });

/** Did this sign-in stop at the second step? (`data` is whatever `signIn.email` returned.) */
export function needsSecondStep(data: unknown): boolean {
  return Boolean(data && typeof data === "object" && "twoFactorRedirect" in data && (data as { twoFactorRedirect?: unknown }).twoFactorRedirect);
}

/**
 * True when sign-in UI should be shown, i.e. whenever `VITE_AUTH_ENABLED` is not `"false"`. Setting it to `"false"`
 * selects the shared dev user (see `use-current-user`); production refuses that.
 */
export const authEnabled = import.meta.env.VITE_AUTH_ENABLED !== "false";

/**
 * Sign out of this site, then go to `redirectTo`.
 *
 * It rejects if the server does not confirm: the session is a cookie only the server can clear, so redirecting
 * anyway would claim a sign-out that did not happen. Callers should catch it and let the person try again.
 */
export async function signOut(redirectTo = "/"): Promise<void> {
  const { error } = await authClient.signOut();
  // The next person on this tab must not see the last person's flasher settings (with their station key) or chat.
  forgetSessionData();
  if (error) throw new Error(error.message ?? "Sign-out failed");
  window.location.href = redirectTo;
}
