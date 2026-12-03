import { createServerFn } from "@tanstack/react-start";

/**
 * What the sign-in pages may offer. Public, and it says nothing about any account: only whether this site can send email
 * (so "Forgot your password?" is not offered where nothing could ever arrive).
 */
export const authFeatures = createServerFn({ method: "GET" }).handler(async () => {
  const { mailEnabled } = await import("@/lib/mail.server");
  return { email: mailEnabled() };
});
