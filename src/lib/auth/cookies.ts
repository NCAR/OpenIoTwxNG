/**
 * Which one `Set-Cookie` of an auth response to keep.
 *
 * The Start dev server forwards only ONE Set-Cookie of a returned Response, and Better Auth sets several (session token,
 * cached session data, and, for two-step sign-in, the short-lived cookie that links "password right" to "code right").
 * Keep the one that matters for what just happened:
 *
 *   - a session starts (the session token has a value): keep the session token;
 *   - the password was right but a code is still needed (the two-step cookie has a value): keep that cookie, because
 *     without it the next request ("here is my code") is refused as having no first step;
 *   - anything else (sign-out clears the session token): keep the session token, which is what clears it.
 *
 * Returns null when there is nothing to choose between, so the response goes out unchanged.
 */
export function pickSetCookie(cookies: string[], sessionToken: string, twoFactor: string): string | null {
  if (cookies.length < 2) return null;
  const find = (name: string) => cookies.find((c) => c.startsWith(`${name}=`));
  const hasValue = (c: string | undefined, name: string) => Boolean(c) && !new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}=(;|$)`).test(c as string);
  const token = find(sessionToken);
  const step = find(twoFactor);
  if (hasValue(token, sessionToken)) return token as string;
  if (hasValue(step, twoFactor)) return step as string;
  return token ?? null;
}
