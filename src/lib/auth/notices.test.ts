import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { noticeFor, type NoticeEvent } from "./notices.ts";

const ORIGIN = "https://openiotwx.k8s.ucar.edu";

const ALL: NoticeEvent[] = [
  { kind: "admin_granted", by: "Ada" },
  { kind: "admin_removed", by: "Ada" },
  { kind: "suspended" },
  { kind: "restored" },
  { kind: "two_factor_reset" },
  { kind: "two_factor_on" },
  { kind: "two_factor_off" },
  { kind: "team_removed", team: "Lab", by: "Ada" },
  { kind: "team_role", team: "Lab", role: "leader" },
  { kind: "team_role", team: "Lab", role: "member" },
  { kind: "key_rotated", station: "Roof", by: null },
  { kind: "key_rotated", station: "Roof", by: "Ada" },
];

describe("account notices", () => {
  it("every event makes a message with a one-line subject, text, and HTML with the signature", () => {
    for (const e of ALL) {
      const m = noticeFor(e, "Bo", ORIGIN);
      assert.ok(m.subject.length > 5 && !/[\r\n]/.test(m.subject), e.kind);
      assert.ok(m.text.startsWith("Hi Bo,"), e.kind);
      assert.ok(m.html.includes("NCAR Mesa Lab") && m.html.includes("margin:0;"), e.kind);
      assert.ok(!/margin:0 auto/.test(m.html), "left aligned");
    }
  });

  it("escapes names and keeps them out of the subject", () => {
    const m = noticeFor({ kind: "team_removed", team: '<img src=x onerror=alert(1)>', by: "<b>Eve</b>" }, "<i>Bo</i>", ORIGIN);
    assert.ok(!m.html.includes("<img src=x"));
    assert.ok(!m.html.includes("<b>Eve"));
    assert.ok(!m.html.includes("<i>Bo"));
    assert.ok(!m.subject.includes("Eve"));
  });

  it("says who made someone an administrator, and points to the account page", () => {
    const m = noticeFor({ kind: "admin_granted", by: "Ada Lovelace" }, "Bo", ORIGIN);
    assert.ok(m.text.includes("Ada Lovelace gave your OpenIoTwx account administrator rights"));
    assert.ok(m.text.includes(`${ORIGIN}/account`));
    assert.ok(m.html.includes("two-step"));
  });

  it("never contains a password, a key or a sign-in link", () => {
    for (const e of ALL) {
      const m = noticeFor(e, "Bo", ORIGIN);
      assert.ok(!/token=|apikey|password:/i.test(m.text + m.html), e.kind);
    }
  });

  it("works without a site address (no button, still a valid message)", () => {
    const m = noticeFor({ kind: "team_role", team: "Lab", role: "leader" }, null, undefined);
    assert.ok(m.text.startsWith("Hello,"));
    assert.ok(!m.html.includes("href=\"undefined"));
  });
});
