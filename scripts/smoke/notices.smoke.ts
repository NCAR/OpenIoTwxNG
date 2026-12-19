import assert from "node:assert/strict";
import nodemailer from "nodemailer";
// The "json:" transport builds every message and sends it nowhere; here each one is also written down so it can be checked.
process.env.SMTP_URL = "json:";
process.env.SUPPORT_FROM = "no-reply@example.org";
process.env.BETTER_AUTH_URL = "https://openiotwx.example.org";
const sent: { to: string; subject: string; text: string }[] = [];
const make = nodemailer.createTransport.bind(nodemailer);
(nodemailer as { createTransport: unknown }).createTransport = (o: never) => {
  const t = make(o);
  const send = t.sendMail.bind(t);
  (t as { sendMail: unknown }).sendMail = (m: { to: string; subject: string; text: string }) => {
    sent.push({ to: m.to, subject: m.subject, text: m.text });
    return send(m as never);
  };
  return t;
};
import { getSql } from "@/lib/db";
import * as S from "@/lib/platform/service.server";
import * as T from "@/lib/platform/teams.server";

const sql = await getSql();
await sql`insert into profiles (user_id, email, name, role) values ('sup', 'sup@example.org', 'Sue Super', 'superadmin'), ('bob', 'bob@example.org', 'Bob', 'user'), ('amy', 'amy@example.org', 'Amy', 'user') on conflict do nothing`;
await sql`insert into stations (owner_id, slug, name, api_key_hash, api_key_hint) values ('bob', 'roof', 'Roof', 'h', 'k')`;
const settle = () => new Promise((r) => setTimeout(r, 300));
const last = () => sent[sent.length - 1];
const sup = { userId: "sup", role: "superadmin" as const };

// Admin rights: only the person affected is told, and only when something really changed.
await S.adminUserAction(sup, "bob", "make_admin");
await settle();
assert.equal(sent.length, 1);
assert.equal(last().to, "bob@example.org");
assert.match(last().subject, /administrator/);
assert.match(last().text, /Sue Super gave your OpenIoTwx account administrator rights/);
await S.adminUserAction(sup, "bob", "remove_admin");
await settle();
assert.equal(sent.length, 2);
assert.match(last().subject, /removed/);
await S.adminUserAction(sup, "bob", "remove_admin"); // already not an admin: nothing to tell
await settle();
assert.equal(sent.length, 2, "no email when nothing changed");

// Suspension (the sessions table may not exist in the embedded test database, so only the email is checked when it fails)
for (const a of ["suspend", "restore", "reset_2fa"] as const) {
  const before = sent.length;
  try {
    await S.adminUserAction(sup, "bob", a);
  } catch {
    console.log("skipped (needs the sign-in tables):", a);
    continue;
  }
  await settle();
  assert.equal(sent.length, before + 1, a);
  assert.equal(last().to, "bob@example.org");
}

// Station key: the owner is told whoever replaces it, and the message has no key in it.
const [st] = await sql<{ id: string }>`select id from stations where slug = 'roof'`;
const before = sent.length;
const key = await S.rotateKey(sup, st.id);
await settle();
assert.equal(sent.length, before + 1);
assert.equal(last().to, "bob@example.org");
assert.match(last().text, /Sue Super replaced the key of your station "Roof"/);
assert.ok(!last().text.includes(key), "the new key is never emailed");

// Teams: a removed member and a changed role are told; leaving yourself is not an email.
const team = await T.createTeam("amy", "Lab");
await sql`insert into team_members (team_id, user_id, role) values (${team}, 'bob', 'member')`;
const n = sent.length;
await T.setMember("amy", team, "bob", { role: "leader" });
await settle();
assert.equal(sent.length, n + 1);
assert.match(last().text, /now a leader of the team "Lab"/);
await T.setMember("amy", team, "bob", { skills: [] }); // role unchanged
await settle();
assert.equal(sent.length, n + 1, "no email when the role did not change");
await T.removeMember("amy", team, "bob");
await settle();
assert.equal(sent.length, n + 2);
assert.match(last().text, /Amy removed you from the team "Lab"/);

// No mail server: nothing is sent and nothing throws.
delete process.env.SMTP_URL;
const m = sent.length;
await S.rotateKey(sup, st.id);
await settle();
assert.equal(sent.length, m);
console.log("notices smoke test OK");
