import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeDevice } from "./device.ts";
import { noticeFor, noticePref, type NoticeEvent } from "./notices.ts";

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
  { kind: "team_deleted", team: "Lab", by: "Ada" },
  { kind: "team_joined", team: "Lab", who: "Cy" },
  { kind: "station_deleted", station: "Roof", by: "Ada" },
  { kind: "station_shared", team: "Lab", station: "Roof", by: "Ada" },
  { kind: "station_silent", station: "Roof", hours: 6, lastSeen: "Fri, 18 Dec 2026 10:01 UTC" },
  { kind: "station_back", station: "Roof" },
  { kind: "new_device", device: "Chrome on Windows", when: "Fri, 18 Dec 2026 10:01 UTC", address: "203.0.113.7" },
  { kind: "new_device", device: "Safari on iPhone or iPad", when: "Fri, 18 Dec 2026 10:01 UTC", address: null },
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

  it("only the optional notices can be switched off, and each has one setting", () => {
    const optional = ALL.filter((e) => noticePref(e.kind)).map((e) => e.kind);
    assert.deepEqual([...new Set(optional)].sort(), ["new_device", "station_back", "station_shared", "station_silent", "team_joined"]);
    assert.equal(noticePref("admin_granted"), null);
    assert.equal(noticePref("suspended"), null);
    assert.equal(noticePref("key_rotated"), null);
    assert.equal(noticePref("new_device"), "notify_signin");
  });

  it("the silent-station email says how long and when it was last heard", () => {
    const m = noticeFor({ kind: "station_silent", station: "Roof", hours: 6, lastSeen: "Fri, 18 Dec 2026 10:01 UTC" }, "Bo", ORIGIN);
    assert.ok(m.text.includes("more than 6 hours") && m.text.includes("Fri, 18 Dec 2026 10:01 UTC"));
  });
});

describe("describeDevice", () => {
  it("names the browser and the system in a few words", () => {
    assert.equal(describeDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"), "Chrome on Windows");
    assert.equal(describeDevice("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/126.0 Safari/537.36 Edg/126.0"), "Edge on Windows");
    assert.equal(describeDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"), "Safari on iPhone or iPad");
    assert.equal(describeDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Gecko/20100101 Firefox/127.0"), "Firefox on a Mac");
    assert.equal(describeDevice("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36"), "Chrome on Android");
    assert.equal(describeDevice(""), "an unknown device");
    assert.equal(describeDevice(null), "an unknown device");
  });
});
