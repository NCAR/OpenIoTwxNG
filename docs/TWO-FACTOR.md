# Two-step sign-in

Two-step sign-in means a password **and** a 6-digit code from an authenticator app. A stolen or guessed password alone is
then not enough. It is free, needs no text messages and no email server, and works offline on the phone.

**Administrators must use it.** Everyone else may.

## For a person: turn it on

1. Sign in, open **My system** (the account page) and find **Two-step sign-in**.
2. Click **Turn on two-step sign-in** and enter your password.
3. Open an authenticator app and add an account by scanning the QR code (or type the key shown under it).
4. Enter the 6-digit code the app shows. Then **save the backup codes** (copy, download, or print them) and tick the box.

Any app that follows the standard works: Microsoft Authenticator, Google Authenticator, 1Password, Bitwarden, 2FAS, Aegis and
others. Pick one that can back up or sync, so a new phone does not mean starting again.

From then on, signing in is: email and password, then the code. A **backup code** works instead of the code from the app, once each.

On the account page you can also make new backup codes (the old ones stop working) or, if you are not an administrator, turn it
off again. Each of those asks for your password.

## For administrators

An account with an administrator role that has **not** turned on two-step sign-in is treated as an ordinary account everywhere
until it does: no Admin panel, no staff data, no console. The set-up page says so and links to the account page. The staff sign-in
page (`/admin/login`) sends such an account straight there. Administrators cannot turn it off.

This is on by default in production. In development it is off unless you set `REQUIRE_STAFF_2FA=1` (the tests do).

### The first administrator

1. The person signs up on the site.
2. Someone with access to the server makes them an administrator with `scripts/make-admin.mjs` (see [DEPLOY.md](DEPLOY.md)).
3. The person signs in (the account looks ordinary), opens **My system**, and **turns on two-step sign-in**.
4. The Admin panel then appears, and the console opens.

### Somebody lost their phone and their backup codes

- **A regular user or an admin:** an administrator (a super-admin for an admin) opens the console, **users**, the person, and chooses
  **Reset two-step sign-in**. It turns the second step off and signs them out everywhere. They sign in with their password and turn
  it on again. The reset is written to the audit log. The users list shows a "2-step" tag for everyone who has it on.
- **A super-admin** is not managed from the console. Someone with access to the server runs:

  ```
  kubectl -n openiotwx exec deploy/openiotwx -- node scripts/reset-2fa.mjs person@ucar.edu
  ```

  (or `DATABASE_URL=postgres://... node scripts/reset-2fa.mjs person@ucar.edu`). It does the same, and writes the audit log too.
  The person signs in with the password and must turn it on again before the role counts.

### Emergency switch

If the second step itself breaks for everyone (a bug, a clock problem), set `REQUIRE_STAFF_2FA=0` in the server's settings. Staff roles
then count with a password alone, as before. The server logs a warning every time it starts with it off. Turn it back on as soon as the
problem is fixed. Do not leave it off. (Docker Compose: put `REQUIRE_STAFF_2FA=0` in `.env`. Kubernetes: add `REQUIRE_STAFF_2FA=0` to the
overlay's `configMapGenerator` literals and push; remove it again afterwards.)

## How it works, and what to know

- **Standard:** TOTP (RFC 6238): HMAC-SHA1, 6 digits, 30-second steps. The library is Better Auth's two-factor plugin.
- **Stored:** the secret and the backup codes are stored **encrypted** with `BETTER_AUTH_SECRET`. **Changing that secret makes every
  enrolled authenticator unusable**; everyone would need a reset. Do not rotate it casually.
- **Tables:** `migrations/0009_two_factor.sql` adds `"twoFactor"` and the `"twoFactorEnabled"` flag on `"user"`.
- **The extra cookie:** after a right password, a short-lived cookie (`__Host-openiotwx.two_factor`, 10 minutes) links the password step
  to the code step. No session exists until the code is right. `src/lib/auth/cookies.ts` explains why the auth route keeps this cookie.
- **Guessing:** wrong codes are rate limited per address (8 per 10 minutes), and the plugin locks an account for 15 minutes after 10
  wrong codes in a row. Turning it on, off, or making backup codes is limited too, and each needs the password.
- **The rule:** `requireStaffTwoFactor` and `staffRoleApplies` in `src/lib/security/policy.ts` (unit tests in `policy.test.ts`).
  The one place that applies it is `ensureProfile`, which every request that needs the caller's role goes through.
- **Not offered:** text messages (SMS), "trust this device", and passkeys. SMS costs money and is the weakest second step; passkeys and
  single sign-in with a UCAR/Entra account are the sensible next steps.

## Tests

- `node scripts/e2e-2fa.mjs http://localhost:8097` drives a real browser through everything above, with a simulated authenticator.
  It needs a fresh dev server with the requirement on, or a production build (see the header of the script). It takes about two minutes.
- `scripts/e2e-security.mjs` (and the Kubernetes rehearsal that runs it) checks the production default: a promoted account has no
  console until it has turned on two-step sign-in.
- `scripts/reset-2fa.test.mjs`, `src/lib/auth/cookies.test.ts` and `src/lib/security/policy.test.ts` cover the reset, the cookie rule and the policy.
