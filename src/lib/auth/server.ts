/**
 * This site's own Better Auth (server-only): email and password, sessions in the database.
 *
 * It runs at same-origin `/api/auth/*`, so the session cookie stays on this site's own address. There is no
 * third-party sign-in, no broker and no preview mode: the people who can sign in are the ones in this database.
 *
 * NEVER import this from client code: it pulls in `pg` and the server side of Better Auth. The browser uses
 * `@/lib/auth/client`; components read the user through `@/lib/auth/use-current-user`; server functions get a
 * verified user id from `@/lib/auth/middleware`.
 *
 * In production the server refuses to run with an unsafe configuration (security/policy.ts): a real database, a long
 * random BETTER_AUTH_SECRET, and BETTER_AUTH_URL set to the public https address, which is the only address allowed
 * to sign in.
 */
import { betterAuth } from "better-auth";
import { createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { twoFactor } from "better-auth/plugins";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { ensureDbReady, getPglite } from "../db";
import { deliver, mailEnabled } from "../mail.server";
import { assertProductionConfig, isProduction } from "../security/policy";
import { noteSignIn, notifyAddress } from "../notify.server";
import { mailGate, type MailKind } from "./mail-gate";
import { passwordChangedMail, resetMail, verificationMail, type AuthMail } from "./messages";
import { pgliteDialect } from "./pglite-dialect";

// A production server with an unsafe configuration does not start (see security/policy.ts).
assertProductionConfig();

// Kick (and share) the embedded-database bootstrap as soon as the auth server module loads.
void ensureDbReady();

/** Read an env var, treating empty/whitespace as unset. */
const env = (key: string): string | undefined => {
  const value = process.env[key]?.trim();
  return value ? value : undefined;
};

/**
 * Development only: a signing secret that lives as long as the process, so a hot reload does not sign everyone out.
 * Production never gets here: it must set BETTER_AUTH_SECRET (checked above).
 */
const globalAuthRef = globalThis as typeof globalThis & { __devAuthSecret__?: string };
function developmentSecret(): string {
  globalAuthRef.__devAuthSecret__ ??= randomBytes(32).toString("hex");
  return globalAuthRef.__devAuthSecret__;
}

// Sign-in is on unless explicitly switched off. `VITE_AUTH_ENABLED=false` is a development switch (one shared dev
// user); production refuses it.
const authDisabled = env("VITE_AUTH_ENABLED") === "false";

/** True when sign-in is enforced. */
export const authConfigured = !authDisabled;

// This site's own address. In production it is BETTER_AUTH_URL, always. In development without it, the address is
// worked out from the request, but only for loopback hosts.
const explicitBaseURL = env("BETTER_AUTH_URL");
// Local `npm run dev` (port 8080). Browsers may send Origin as any of these for the same server.
const LOCAL_DEV_ORIGINS: string[] = ["http://localhost:8080", "http://127.0.0.1:8080", "http://[::1]:8080"];
const baseURL = explicitBaseURL ?? {
  allowedHosts: ["localhost", "127.0.0.1", "[::1]"],
  protocol: "auto" as const,
  fallback: "http://localhost:8080",
};

// Origins Better Auth accepts on credentialed POSTs (sign-up/sign-in, ...). Missing entries surface as FORBIDDEN
// "Invalid origin". In production the only trusted origin is the site's own public address.
const trustedOrigins: string[] = explicitBaseURL
  ? isProduction(process.env)
    ? [explicitBaseURL]
    : [explicitBaseURL, ...LOCAL_DEV_ORIGINS]
  : LOCAL_DEV_ORIGINS;

const databaseUrl = env("DATABASE_URL");

// Real Postgres when DATABASE_URL is set (production), else the embedded development database. Both use the Better
// Auth schema from migrations/0001_auth.sql.
const database = databaseUrl
  ? new Pool({ connectionString: databaseUrl })
  : { dialect: pgliteDialect(() => getPglite()), type: "postgres" as const };

/** Session token cookie name. `__Host-` makes the browser refuse a same-named cookie that carries a Domain. */
export const SESSION_TOKEN_COOKIE = "__Host-openiotwx.session_token";

/** The short-lived cookie between "password right" and "code right" (two-step sign-in). Kept by the auth route: see cookies.ts. */
export const TWO_FACTOR_COOKIE = "__Host-openiotwx.two_factor";

/** How long the emailed links work. A reset link is also single-use (Better Auth deletes it when it is used). */
export const VERIFY_LINK_MINUTES = 24 * 60;
export const RESET_LINK_MINUTES = 60;

/**
 * Send an account email WITHOUT making the caller wait for it. That matters for the reset form: "this address has an account"
 * must not take visibly longer than "it does not", or the form would tell a stranger which addresses are registered.
 * Every outcome is silent to the caller: too many emails to one address, no mail server, a failed delivery. The links carry
 * the secret, so they are never logged in production; in development without a mail server the link is printed instead,
 * so a fresh checkout can still be tried out.
 */
function sendAccountMail(kind: MailKind, user: { email: string; name?: string | null }, url: string, compose: (i: { name?: string | null; url: string; minutes: number }) => AuthMail, minutes: number): void {
  if (!mailEnabled()) {
    if (!isProduction(process.env) && url) console.info(`[auth mail] no mail server set (SMTP_URL); the ${kind} link for ${user.email} is: ${url}`);
    return;
  }
  if (!mailGate.allow(kind, user.email)) return;
  let message: AuthMail;
  try {
    message = compose({ name: user.name, url, minutes });
  } catch (e) {
    console.error(`[auth mail] could not build the ${kind} email: ${e instanceof Error ? e.message : e}`);
    return;
  }
  void deliver({ to: user.email, ...message }).then((r) => {
    if (!r.ok) console.error(`[auth mail] the ${kind} email could not be sent: ${r.error}`);
  });
}

export const auth = betterAuth({
  baseURL,
  secret: env("BETTER_AUTH_SECRET") ?? developmentSecret(),
  database,

  // CSRF / origin check for credentialed auth POSTs. See `trustedOrigins` above.
  trustedOrigins,

  // Cache the session in the short-lived signed `session_data` cookie so reads skip the database. (The auth route
  // never delivers that cookie, see src/routes/api/auth/$.ts, so every lookup goes to the database in practice.)
  session: { cookieCache: { enabled: true, maxAge: 300 } },

  // Passwords: at least 10 characters. Sign-in and sign-up are rate limited per address in production (the limiter is
  // on by default there and off in development, so the test suites can sign up freely).
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 10,
    maxPasswordLength: 128,
    // Forgot password: a link by email, good once and for an hour. Setting a new password ends every session, so someone who
    // had the old password is signed out. (Two-step sign-in is not touched: a reset alone never gets past it.)
    sendResetPassword: async ({ user, url }) => sendAccountMail("reset", user, url, resetMail, RESET_LINK_MINUTES),
    resetPasswordTokenExpiresIn: RESET_LINK_MINUTES * 60,
    revokeSessionsOnPasswordReset: true,
    onPasswordReset: async ({ user }) => sendAccountMail("changed", user, "", passwordChangedMail, 0),
    // Limited, not blocked: an unconfirmed address can sign in. What it may not do yet is decided by the app
    // (security/policy.ts requireVerifiedEmail; docs/EMAIL.md).
    requireEmailVerification: false,
  },
  // Confirming the address: a link by email when someone signs up (and again on request from the account page).
  emailVerification: {
    sendOnSignUp: true,
    expiresIn: VERIFY_LINK_MINUTES * 60,
    // Following the link confirms the address; it does not sign anyone in (that would skip two-step sign-in).
    autoSignInAfterVerification: false,
    sendVerificationEmail: async ({ user, url }) => sendAccountMail("verify", user, url, verificationMail, VERIFY_LINK_MINUTES),
  },
  rateLimit: {
    window: 60,
    max: 100,
    customRules: {
      "/sign-in/email": { window: 60, max: 10 },
      "/sign-up/email": { window: 3600, max: 20 },
      "/change-password": { window: 600, max: 5 },
      // The email forms. (Each address is also limited separately in mail-gate.ts, so many addresses of one person's own
      // cannot be used to fill a stranger's inbox.)
      "/request-password-reset": { window: 3600, max: 6 },
      "/reset-password": { window: 600, max: 10 },
      "/send-verification-email": { window: 3600, max: 6 },
      "/verify-email": { window: 600, max: 20 },
      // The second step: a code is 6 digits, so guessing must be slow. (The plugin also locks an account for a while
      // after repeated wrong codes.) Turning it on or off or making new backup codes asks for the password too.
      "/two-factor/verify-totp": { window: 600, max: 8 },
      "/two-factor/verify-backup-code": { window: 600, max: 8 },
      "/two-factor/enable": { window: 600, max: 8 },
      "/two-factor/disable": { window: 600, max: 8 },
      "/two-factor/generate-backup-codes": { window: 600, max: 8 },
    },
  },

  // `__Host-` cookies: Secure, Path=/, no Domain, so no other site on the same domain can plant a session cookie here.
  // (Browsers allow Secure cookies on http://localhost, so local development still works.)
  advanced: {
    useSecureCookies: false,
    defaultCookieAttributes: { secure: true, sameSite: "lax", path: "/" },
    cookies: {
      session_token: { name: SESSION_TOKEN_COOKIE },
      session_data: { name: "__Host-openiotwx.session_data" },
      account_data: { name: "__Host-openiotwx.account_data" },
      dont_remember: { name: "__Host-openiotwx.dont_remember" },
      // The short-lived cookie that carries someone between "password right" and "code right".
      two_factor: { name: TWO_FACTOR_COOKIE },
      trust_device: { name: "__Host-openiotwx.trust_device" },
    },
  },

  // A new session means someone just signed in (or signed up): remember the device, and tell people who asked to hear
  // about a device we have not seen. Runs after the sign-in and never holds it up.
  databaseHooks: {
    session: {
      create: {
        after: async (session: { userId: string; userAgent?: string | null; ipAddress?: string | null }) => {
          void noteSignIn(session);
        },
      },
    },
  },

  hooks: {
    // Two-step sign-in turned on or off by the person themselves: they get an email about it, so a stolen session cannot
    // switch it off quietly. Turning it on is the first correct code while already signed in (a sign-in with a code has no
    // session yet). Never gets in the way: any problem here is logged and the request carries on.
    after: createAuthMiddleware(async (ctx) => {
      try {
        const turnedOn = ctx.path === "/two-factor/verify-totp";
        const turnedOff = ctx.path === "/two-factor/disable";
        if (!turnedOn && !turnedOff) return;
        if (ctx.context.returned instanceof Error) return;
        const session = await getSessionFromCtx(ctx);
        if (!session?.user?.email) return;
        void notifyAddress({ email: session.user.email, name: session.user.name }, { kind: turnedOn ? "two_factor_on" : "two_factor_off" });
      } catch (e) {
        console.error(`[notice] two-step email skipped: ${e instanceof Error ? e.message : e}`);
      }
    }),
  },

  plugins: [
    // Two-step sign-in with an authenticator app (6 digits, every 30 seconds) and one-time backup codes. Administrators
    // must enrol (security/policy.ts, requireStaffTwoFactor); everyone else may. "Trust this device" is not offered.
    twoFactor({
      issuer: "OpenIoTwx",
      totpOptions: { digits: 6, period: 30 },
      backupCodeOptions: { amount: 10, length: 10 },
    }),
    // Bridges Better Auth's Set-Cookie into TanStack Start responses. Must be last.
    tanstackStartCookies(),
  ],
});
