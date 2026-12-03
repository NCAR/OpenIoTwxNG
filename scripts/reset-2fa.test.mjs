import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { UsageError, resetTwoFactor } from "./reset-2fa.mjs";

// The site's real schema, applied to an in-memory database: the same files the migrator runs.
async function freshDatabase() {
  const db = new PGlite();
  for (const dir of ["migrations/auth", "migrations"]) {
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(join(dir, file), "utf8"));
    }
  }
  const query = async (sql, params) => (await db.query(sql, params)).rows;
  return { db, query };
}

async function addPerson(db, id, email, { twoFactor = false } = {}) {
  await db.query(
    `insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt", "twoFactorEnabled") values ($1, $2, $3, false, now(), now(), $4)`,
    [id, email.split("@")[0], email, twoFactor],
  );
  await db.query(`insert into "session" (id, "expiresAt", token, "updatedAt", "userId") values ($1, now() + interval '1 day', $2, now(), $3)`, [`s-${id}`, `t-${id}`, id]);
  if (twoFactor) await db.query(`insert into "twoFactor" (id, secret, "backupCodes", "userId") values ($1, 'enc-secret', 'enc-codes', $2)`, [`tf-${id}`, id]);
}

test("the migration creates the tables and columns the two-factor plugin needs", async () => {
  const { query } = await freshDatabase();
  const cols = (await query(`select column_name from information_schema.columns where table_name = 'twoFactor' order by 1`, [])).map((r) => r.column_name);
  assert.deepEqual(cols, ["backupCodes", "failedVerificationCount", "id", "lockedUntil", "secret", "userId", "verified"]);
  const flag = await query(`select data_type, column_default from information_schema.columns where table_name = 'user' and column_name = 'twoFactorEnabled'`, []);
  assert.equal(flag[0].data_type, "boolean");
});

test("a reset removes the authenticator, turns the flag off, ends sessions and writes the audit log", async () => {
  const { db, query } = await freshDatabase();
  await addPerson(db, "u1", "Boss@ucar.edu", { twoFactor: true });
  await addPerson(db, "u2", "other@ucar.edu", { twoFactor: true });
  const done = await resetTwoFactor(query, "  BOSS@UCAR.EDU ", "tester");
  assert.deepEqual(done, { email: "Boss@ucar.edu", hadTwoFactor: true });
  assert.equal((await query(`select "twoFactorEnabled" as on from "user" where id = 'u1'`, []))[0].on, false);
  assert.equal((await query(`select count(*)::int as n from "twoFactor" where "userId" = 'u1'`, []))[0].n, 0);
  assert.equal((await query(`select count(*)::int as n from "session" where "userId" = 'u1'`, []))[0].n, 0);
  const log = await query("select action, target, detail from audit_log", []);
  assert.equal(log.length, 1);
  assert.equal(log[0].action, "admin.cli.reset_2fa");
  assert.deepEqual(log[0].detail, { email: "boss@ucar.edu", hadTwoFactor: true, by: "tester" });
});

test("it touches only that account", async () => {
  const { db, query } = await freshDatabase();
  await addPerson(db, "u1", "a@ucar.edu", { twoFactor: true });
  await addPerson(db, "u2", "b@ucar.edu", { twoFactor: true });
  await resetTwoFactor(query, "a@ucar.edu");
  assert.equal((await query(`select "twoFactorEnabled" as on from "user" where id = 'u2'`, []))[0].on, true);
  assert.equal((await query(`select count(*)::int as n from "twoFactor" where "userId" = 'u2'`, []))[0].n, 1);
  assert.equal((await query(`select count(*)::int as n from "session" where "userId" = 'u2'`, []))[0].n, 1);
});

test("an account without two-step sign-in is reported as such", async () => {
  const { db, query } = await freshDatabase();
  await addPerson(db, "u1", "plain@ucar.edu");
  assert.deepEqual(await resetTwoFactor(query, "plain@ucar.edu"), { email: "plain@ucar.edu", hadTwoFactor: false });
});

test("a mistyped or unknown address is a message, not a crash", async () => {
  const { query } = await freshDatabase();
  await assert.rejects(() => resetTwoFactor(query, "not-an-email"), UsageError);
  await assert.rejects(() => resetTwoFactor(query, "nobody@ucar.edu"), /No account/);
});
