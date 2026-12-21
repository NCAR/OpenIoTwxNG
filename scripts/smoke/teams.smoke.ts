import assert from "node:assert/strict";
import { getSql } from "@/lib/db";
import * as T from "@/lib/platform/teams.server";
import { getStationFor, savePlan } from "@/lib/platform/service.server";
import { blankAnswers } from "@/lib/wizard/types";

const sql = await getSql();
for (const [id, email, name] of [["ua", "ana@example.org", "Ana"], ["ub", "ben@example.org", "Ben"], ["uc", "cy@example.org", "Cy"]]) {
  await sql`insert into profiles (user_id, email, name) values (${id}, ${email}, ${name}) on conflict do nothing`;
}
assert.equal((await T.listTeams("ua")).length, 0, "no team is made automatically");
const tid = await T.createTeam("ua", "Ana's team");
const teams = await T.listTeams("ua");
assert.equal(teams.length, 1); assert.equal(teams[0].role, "leader");

const answers = { ...blankAnswers(), intent: "community" as const, place: "home" as const, link: "wifi" as const, count: 1 as const, measures: ["air" as const] };
const { id: planId } = await savePlan("ua", { name: "Plan A", configId: null, stationCount: 1, data: { answers, siteName: "Yard" } });
await T.setPlanTeam("ua", planId, tid);

let inv = await T.createInvite("ua", tid, { email: " Ben@Example.org ", role: "member", skills: ["print", "bogus"], planId });
assert.equal((await T.previewInvite(inv.token)).status, "ok");
// Send again: a leader gets a fresh link, the old one stops working, and role and plan carry over; a non-leader cannot.
await assert.rejects(T.resendInvite("ub", tid, inv.id), /Only a team leader|not found/);
const oldToken = inv.token;
inv = await T.resendInvite("ua", tid, inv.id);
assert.notEqual(inv.token, oldToken);
assert.notEqual((await T.previewInvite(oldToken)).status, "ok");
assert.equal((await T.previewInvite(inv.token)).status, "ok");
assert.equal((await T.getTeam("ua", tid))!.invites.filter((i) => i.email === "ben@example.org").length, 1);
await assert.rejects(T.resendInvite("ua", tid, "00000000-0000-0000-0000-000000000000"), /no longer there/);
await assert.rejects(T.acceptInvite("uc", inv.token), /sent to be\*+@example\.org/);
await assert.rejects(T.createInvite("ub", tid, { email: "x@y.org", role: "member" }), /Only a team leader|not found/);
const joined = await T.acceptInvite("ub", inv.token);
assert.equal(joined.teamId, tid); assert.equal(joined.planId, planId);
assert.equal((await T.previewInvite(inv.token)).status, "used");
await assert.rejects(T.createInvite("ua", tid, { email: "ben@example.org", role: "member" }), /already in the team/);

const view = await T.getTeam("ub", tid);
assert.ok(view); assert.equal(view!.role, "member"); assert.equal(view!.invites.length, 0);
assert.equal(view!.members.find((m) => m.userId === "ua")!.email, null, "members do not see other addresses");
assert.deepEqual(view!.members.find((m) => m.userId === "ub")!.skills, ["print"]);
assert.equal(view!.plans.length, 1);
assert.equal(await T.getTeam("uc", tid), null);

// A private station shared with the team: teammates can look, strangers cannot, only the owner can add or change it.
await sql`insert into stations (owner_id, slug, name, api_key_hash, api_key_hint) values ('ua', 'yard-st', 'Yard', 'h-yard', 'k-yard')`;
const [st] = await sql<{ id: string }>`select id from stations where slug = 'yard-st'`;
assert.equal(await getStationFor("yard-st", { userId: "ub", role: "user" }), null, "private until shared");
await assert.rejects(T.setStationTeam("ub", st.id, tid), /Station not found/);
await assert.rejects(T.setStationTeam("uc", st.id, tid), /Team not found/);
await T.setStationTeam("ua", st.id, tid);
assert.ok(await getStationFor("yard-st", { userId: "ub", role: "user" }), "teammate can look");
assert.equal(await getStationFor("yard-st", { userId: "uc", role: "user" }), null, "outsider cannot");
assert.equal((await T.getTeam("ub", tid))!.stations.length, 1);
assert.equal((await T.getTeam("ub", tid))!.stations[0].canRemove, false, "a plain member cannot take it out");
assert.equal((await T.myStationsForTeam("ua", tid)).length, 0);
await assert.rejects(T.removeStationFromTeam("ub", tid, st.id), /Station not found/);

const board = (await T.getBoard("ub", planId))!;
assert.ok(board.tasks.length > 3, "tasks computed from answers");
assert.ok(board.tasks.find((t) => t.id === "build-print"));
assert.equal(await T.getBoard("uc", planId), null);
await assert.rejects(T.assignTask("ub", planId, "build-print", "ub"), /Only a team leader/);
await T.claimTask("ub", planId, "build-print");
await assert.rejects(T.claimTask("ua", planId, "build-print"), /Someone already/);
await assert.rejects(T.setTaskDone("ub", planId, "part-mcu", true), /Only the person/);
await T.setTaskDone("ub", planId, "build-print", true);
await T.assignTask("ua", planId, "part-mcu", "ua");
await assert.rejects(T.assignTask("ua", planId, "part-mcu", "uc"), /not in this team/);
await assert.rejects(T.assignTask("ua", planId, "no-such-task", "ua"), /not in this plan/);
const b2 = (await T.getBoard("ua", planId))!;
assert.equal(b2.tasks.find((t) => t.id === "build-print")!.done, true);
assert.equal(b2.tasks.find((t) => t.id === "part-mcu")!.assignee, "ua");

await assert.rejects(T.setMember("ua", tid, "ua", { role: "member" }), /at least one leader/);
await T.setMember("ua", tid, "ub", { role: "leader" });
await T.setMember("ua", tid, "ua", { role: "member" });
await assert.rejects(T.removeMember("ub", tid, "ub"), /at least one leader/);
await T.setMember("ub", tid, "ua", { role: "leader" });
await T.assignTask("ua", planId, "part-base", "ub");
await T.removeMember("ub", tid, "ub");
assert.equal(await getStationFor("yard-st", { userId: "ub", role: "user" }), null, "leaving the team ends access");
assert.equal((await T.getBoard("ua", planId))!.tasks.find((t) => t.id === "part-base")!.assignee, null);
assert.equal(await T.getTeam("ub", tid), null);
await T.removeStationFromTeam("ua", tid, st.id);
assert.equal((await T.getTeam("ua", tid))!.stations.length, 0);
await T.deleteTeam("ua", tid);
assert.equal((await T.listTeams("ua")).length, 0, "the team can be deleted");
console.log("teams smoke test OK");
