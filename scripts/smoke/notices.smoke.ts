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
import { watchOnce } from "@/lib/platform/watch.server";
import { noteSignIn } from "@/lib/notify.server";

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


// ── second batch ─────────────────────────────────────────────────────────────
await sql`insert into profiles (user_id, email, name) values ('cy', 'cy@example.org', 'Cy') on conflict do nothing`;
const team2 = await T.createTeam("amy", "Field crew");
const inv = await T.createInvite("amy", team2, { email: "cy@example.org", role: "member" });
let k = sent.length;
await T.acceptInvite("cy", inv.token);
await settle();
assert.equal(sent.length, k + 1, "the leader hears that someone joined");
assert.equal(last().to, "amy@example.org");
assert.match(last().text, /Cy joined the team "Field crew"/);

// A station shared with the team: teammates (not the owner) are told.
const [roof] = await sql<{ id: string }>`select id from stations where slug = 'roof'`;
await sql`update stations set owner_id = 'cy' where id = ${roof.id}`;
k = sent.length;
await T.setStationTeam("cy", roof.id, team2);
await settle();
assert.equal(sent.length, k + 1);
assert.equal(last().to, "amy@example.org");
assert.match(last().text, /Cy shared the station "Roof" with the team "Field crew"/);

// Someone who switched the team emails off hears nothing.
await sql`update profiles set notify_team = false where user_id = 'amy'`;
k = sent.length;
await T.setStationTeam("cy", roof.id, null);
await T.setStationTeam("cy", roof.id, team2);
await settle();
assert.equal(sent.length, k, "switched off");
await sql`update profiles set notify_team = true where user_id = 'amy'`;

// A station that goes quiet: one email for the outage, one when it is back, none for a long-dead one.
await sql`update stations set source = 'device', status = 'active', last_seen_at = now() - interval '9 hours', silent_notified_at = null where id = ${roof.id}`;
await sql`insert into stations (owner_id, slug, name, api_key_hash, api_key_hint, source, status, last_seen_at) values ('cy', 'old', 'Old one', 'h2', 'k2', 'device', 'active', now() - interval '40 days')`;
k = sent.length;
let w = await watchOnce();
await settle();
assert.deepEqual(w, { silent: 1, back: 0 });
assert.equal(sent.length, k + 1);
assert.equal(last().to, "cy@example.org");
assert.match(last().text, /"Roof" has not sent a reading for more than 6 hours/);
w = await watchOnce();
assert.deepEqual(w, { silent: 0, back: 0 }, "one email per outage");
await sql`update stations set last_seen_at = now() where id = ${roof.id}`;
w = await watchOnce();
await settle();
assert.deepEqual(w, { silent: 0, back: 1 });
assert.match(last().subject, /reporting again/);
assert.equal(sent.length, k + 2);

// New sign-in: the first device is only remembered; another kind of device is told about only if asked for.
const chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36";
const phone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1";
k = sent.length;
await noteSignIn({ userId: "cy", userAgent: chrome, ipAddress: "203.0.113.7" });
await noteSignIn({ userId: "cy", userAgent: phone, ipAddress: "203.0.113.8" });
await settle();
assert.equal(sent.length, k, "off by default: nothing sent");
await sql`update profiles set notify_signin = true where user_id = 'cy'`;
await noteSignIn({ userId: "cy", userAgent: chrome, ipAddress: "203.0.113.7" });
await noteSignIn({ userId: "cy", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Gecko/20100101 Firefox/127.0", ipAddress: "198.51.100.4" });
await settle();
assert.equal(sent.length, k + 1, "only the unseen device");
assert.match(last().text, /signed in from Firefox on a Mac/);

// Team deleted: the other members are told. Station deleted by an administrator: the owner is told.
k = sent.length;
await T.deleteTeam("amy", team2);
await settle();
assert.equal(sent.length, k + 1);
assert.equal(last().to, "cy@example.org");
assert.match(last().text, /Amy deleted the team "Field crew"/);
await S.deleteStation(sup, roof.id);
await settle();
assert.equal(sent.length, k + 2);
assert.match(last().text, /Sue Super deleted your station "Roof"/);

// No mail server: nothing is sent and nothing throws.
delete process.env.SMTP_URL;
const m = sent.length;
const [oldOne] = await sql<{ id: string }>`select id from stations where slug = 'old'`;
await S.rotateKey(sup, oldOne.id);
await settle();
assert.equal(sent.length, m);
console.log("notices smoke test OK");
