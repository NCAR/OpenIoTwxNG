#!/usr/bin/env node
/**
 * Turn off one account's two-step sign-in, for someone who lost their phone AND their backup codes.
 *
 * A super-administrator is not managed from the console, so when the last super-administrator is locked out this is the
 * way back in. It needs access to the server (or its database), like scripts/make-admin.mjs:
 *
 *   DATABASE_URL=postgres://... node scripts/reset-2fa.mjs person@ucar.edu
 *
 * On Kubernetes, run it inside the app's pod:
 *
 *   kubectl exec -it deploy/openiotwx -- node scripts/reset-2fa.mjs person@ucar.edu
 *
 * The person's authenticator entry is deleted and their sessions are ended. They sign in with their password, and an
 * administrator is asked to enrol again before the role counts. Every reset is written to the audit log. The same thing
 * in plain SQL, for a database console:
 *
 *   delete from "twoFactor" where "userId" = (select id from "user" where lower(email) = lower('person@ucar.edu'));
 *   update "user" set "twoFactorEnabled" = false where lower(email) = lower('person@ucar.edu');
 */
import { pathToFileURL } from "node:url";

/** A message for the person at the terminal; thrown for anything that is their mistake to fix. */
export class UsageError extends Error {}

/** Reset one account's second step. `query(sql, params)` resolves to the rows. Returns what happened. */
export async function resetTwoFactor(query, rawEmail, by = "unknown") {
  const email = String(rawEmail ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new UsageError(`That does not look like an email address: ${rawEmail}`);

  const found = await query(`select id, email, "twoFactorEnabled" from "user" where lower(email) = $1`, [email]);
  const person = found[0];
  if (!person) throw new UsageError(`No account for ${email}.`);

  const had = Boolean(person.twoFactorEnabled);
  await query(`delete from "twoFactor" where "userId" = $1`, [person.id]);
  await query(`update "user" set "twoFactorEnabled" = false where id = $1`, [person.id]);
  await query(`delete from "session" where "userId" = $1`, [person.id]);
  await query("insert into audit_log (actor_id, action, target, detail) values (null, $1, $2, $3::jsonb)", [
    "admin.cli.reset_2fa",
    person.id,
    JSON.stringify({ email, hadTwoFactor: had, by }),
  ]);
  return { email: person.email, hadTwoFactor: had };
}

async function main() {
  const args = process.argv.slice(2);
  const url = (process.env.DATABASE_URL ?? "").trim();
  if (!url) throw new UsageError("DATABASE_URL is not set. Point it at the site's Postgres database.");
  if (args.length !== 1 || args[0] === "-h" || args[0] === "--help") throw new UsageError("Usage: node scripts/reset-2fa.mjs <email>");
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const query = async (text, params) => (await client.query(text, params)).rows;
  try {
    const done = await resetTwoFactor(query, args[0], process.env.USER || process.env.USERNAME || "unknown");
    console.log(
      done.hadTwoFactor
        ? `${done.email}: two-step sign-in is off now and their sessions were ended. They sign in with their password and can turn it on again.`
        : `${done.email} had no two-step sign-in turned on; their sessions were ended anyway.`,
    );
  } finally {
    await client.end();
  }
}

// Run only when called as a command, not when the tests import it.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof UsageError ? error.message : `Failed: ${error.message}`);
    process.exit(1);
  });
}
