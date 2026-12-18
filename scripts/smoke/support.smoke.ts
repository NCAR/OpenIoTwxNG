import assert from "node:assert/strict";
// nodemailer's "json:" transport builds the whole message, attachments included, and sends it nowhere.
process.env.SMTP_URL = "json:";
process.env.SUPPORT_FROM = "no-reply@example.org";
import { getSql } from "@/lib/db";
import * as S from "@/lib/support/support.server";

const sql = await getSql();
await sql`insert into profiles (user_id, email, name) values ('adm', 'admin@example.org', 'Ada Admin') on conflict do nothing`;
const [m] = await sql<{ id: string }>`insert into support_messages (name, email, topic, message) values ('Sam', 'sam@example.org', 'station', 'My station stopped reporting last night.') returning id`;
const pdf = Buffer.from("%PDF-1.4 test").toString("base64");

await assert.rejects(S.replyToMessage("adm", { id: m.id, body: "  ", markHandled: true, files: [] }), /Write your answer/);
await assert.rejects(S.replyToMessage("adm", { id: m.id, body: "hi", markHandled: true, files: [{ name: "x.exe", data: pdf }] }), /not a type/);
await assert.rejects(S.replyToMessage("adm", { id: m.id, body: "hi", markHandled: true, files: [{ name: "big.zip", data: Buffer.alloc(2 * 1024 * 1024 + 1).toString("base64") }] }), /larger than 2 MB/);
await assert.rejects(S.replyToMessage("adm", { id: "00000000-0000-0000-0000-000000000000", body: "hi", markHandled: true, files: [] }), /no longer exists/);
assert.equal((await sql`select 1 from support_replies`).length, 0, "nothing is saved when a reply is refused");

const r = await S.replyToMessage("adm", { id: m.id, body: "Please reboot it.\nThen tell us.", markHandled: true, files: [{ name: "..\\guide.pdf", data: pdf }] });
assert.equal(r.ok, true);
const inbox = await S.listMessages();
const row = inbox.messages.find((x) => x.id === m.id)!;
assert.equal(row.status, "handled", "marked handled");
assert.equal(row.replies.length, 1);
assert.equal(row.replies[0].sent_by_name, "Ada Admin");
assert.deepEqual(row.replies[0].files.map((f) => f.name), ["guide.pdf"]);
assert.equal(inbox.from, "no-reply@example.org");

// Without a mail server nothing is sent and nothing is saved.
delete process.env.SMTP_URL;
await assert.rejects(S.replyToMessage("adm", { id: m.id, body: "again", markHandled: false, files: [] }), /not set up/);
assert.equal((await S.listMessages()).messages[0].replies.length, 1);
console.log("support smoke test OK");
