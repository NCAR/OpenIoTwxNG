# Account email: confirming an address and resetting a password

The site sends three kinds of account email, through one mail server (`SMTP_URL`):

| Email | When | The link |
|---|---|---|
| **Confirm your email address** | at sign-up, and again when the person asks on their account page | works for 24 hours |
| **Reset your password** | when someone uses "Forgot your password?" | works once, for 1 hour |
| **Your password was changed** | after a reset | none: it is only a notice |

The contact page uses the same mail server (see `docs/SUPPORT.md`).

## Settings

| Setting | What |
|---|---|
| `SMTP_URL` | The mail server, for example `smtp://vdir.ucar.edu:25/?requireTLS=true` (`smtps://` for port 465; `user:password@` when it needs a login). With it unset, email is off |
| `SUPPORT_FROM` | The From address. On CIRRUS it must end in `@ucar.edu`: `openiotwx-no-reply@ucar.edu` |
| `REQUIRE_VERIFIED_EMAIL` | `0` turns the limit below off. Anything else leaves it on whenever email can be sent |

On CIRRUS these are in `deploy/k8s/overlays/cirrus/kustomization.yaml`. They hold no secret: the relay (`vdir.ucar.edu:25`) takes
no login and allows any sender ending in `@ucar.edu`. It offers STARTTLS with a certificate the pods trust, and `requireTLS=true`
makes the site refuse to send if it ever stopped offering it, rather than send in plain text.

**With no mail server the site behaves as it did before:** nobody is limited, "Forgot your password?" is not shown, and the
sign-in page and forgot-password page say email is not set up. (A link nobody can receive must never lock people out.) A
production server logs a warning at start while `SMTP_URL` is unset.

## Limited, not blocked

An account that has not confirmed its address can **sign in, plan its system and look at everything**, but **cannot register
stations** (by hand, or by importing from CHORDS) until it follows the link. The account page says so, shows the address the
link went to, and has "Send the email again". A mistyped address therefore never locks anyone out: they can still sign in, and
the support page reaches a person.

What the limit does not do: it is not a block on signing in, it does not affect sending readings from stations that already
exist, and it does not touch administrators' consoles (those need two-step sign-in instead, `docs/TWO-FACTOR.md`).

**Existing accounts:** when email is switched on, accounts made earlier are unconfirmed too. Each one opens its account page and
presses "Send the email again" once. The first administrator's address only counts for `SUPERADMIN_EMAILS` / `ADMIN_EMAILS` once confirmed.

## How a forgotten password is handled

1. "Forgot your password?" on the sign-in page leads to `/forgot-password`. The person gives their email address.
2. **The answer is always the same**, whether or not the address has an account, and nothing is slower for a real account (the email
   is sent in the background), so the page cannot be used to find out who is registered.
3. If the address has an account, the email arrives with a link to `/reset-password`. The link works **once** and for **an hour**.
4. Choosing a new password (10 or more characters) **signs out every device**, sends the "password was changed" notice, and does
   **not** skip two-step sign-in: someone with only the mailbox still needs the authenticator app to sign in.

## Protection against misuse

- **Per address:** at most 3 emails an hour and 8 a day of each kind to any one address (`src/lib/auth/mail-gate.ts`), however
  the forms are used. Held-back requests get the same answer as sent ones.
- **Per visitor:** the forms are also rate limited by Better Auth (6 an hour for "send again" and "forgot", 10 resets and 20 link
  clicks per 10 minutes).
- **No secrets in logs:** the links carry the secret, so production never logs them. (In development without a mail server the link is
  printed in the server's console instead, so a fresh checkout can still be tried.) A failed delivery is logged without the address or link.
- **Links are built from `BETTER_AUTH_URL`**, never from the request's Host header, so a forged Host header cannot point a link at
  another site. Only web links go into a message, names are escaped and cannot add a line to a header.
- A confirmation link carries a signed token (stateless), so opening it again does nothing; a reset link is deleted on use.

Known limit: signing up with an address that already has an account says so (the sign-up form cannot hide it without making
sign-up unusable for a person who forgot they had one). The reset and "send again" forms do not reveal anything.

## Testing

- `npm test` includes `src/lib/auth/messages.test.ts` (the message texts, hostile names and links, the per-address limit) and the
  policy tests.
- `npm run e2e:email http://localhost:8098` drives a real browser through sign-up, the limited state, the link, "send again", forgot
  and reset, session sign-out and link reuse, against a mail server it plays itself. Start the app as the script's header says. With
  `--no-smtp` (and the app started without `SMTP_URL`) it checks the other half.
- Not covered: delivery through the real relay and whether messages reach a mailbox (not spam). After deploying, sign up with a real
  address and check it arrives, then try "Forgot your password?".
