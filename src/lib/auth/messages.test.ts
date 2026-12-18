import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMailGate } from "./mail-gate.ts";
import { cleanName, passwordChangedMail, resetMail, safeLink, supportReplyMail, teamInviteMail, verificationMail } from "./messages.ts";

const URL_OK = "https://openiotwx.k8s.ucar.edu/api/auth/verify-email?token=abc.def.ghi&callbackURL=%2Faccount%3Fverified%3D1";

describe("the confirm-your-address email", () => {
  it("has the link in both the plain and the HTML body, a plain subject, and says how long it works", () => {
    const m = verificationMail({ name: "Ada", url: URL_OK, minutes: 1440 });
    assert.equal(m.subject, "Confirm your email address for OpenIoTwx");
    assert.ok(m.text.includes(URL_OK));
    assert.ok(m.html.includes("token=abc.def.ghi"));
    assert.ok(m.text.includes("24 hours"));
    assert.ok(m.text.startsWith("Hi Ada,"));
  });

  it("explains the limit and that ignoring it is safe", () => {
    const m = verificationMail({ name: "Ada", url: URL_OK, minutes: 60 });
    assert.match(m.text, /cannot register stations/);
    assert.match(m.text, /ignore this message/);
    assert.match(m.text, /1 hour\)/);
  });
});

describe("the reset email", () => {
  it("says it works once, for an hour, that sessions end, and that ignoring it is safe", () => {
    const m = resetMail({ name: "Ada", url: "https://x.org/api/auth/reset-password/tok?callbackURL=%2Freset-password", minutes: 60 });
    assert.equal(m.subject, "Reset your OpenIoTwx password");
    assert.match(m.text, /works once, for 1 hour/);
    assert.match(m.text, /signs you out everywhere/);
    assert.match(m.text, /password has not changed/);
    assert.ok(m.text.includes("reset-password/tok"));
  });
});

describe("names and links cannot be used to attack the reader", () => {
  it("a hostile name is escaped in the HTML and cannot add a line to the subject", () => {
    const m = verificationMail({ name: `<script>alert(1)</script>\r\nBcc: evil@example.org`, url: URL_OK, minutes: 60 });
    assert.ok(!m.html.includes("<script>"));
    assert.ok(m.html.includes("&lt;script&gt;"));
    assert.ok(!m.subject.includes("Bcc"));
    assert.ok(!/[\r\n]Bcc:/.test(m.text.split("\n")[0]), "the greeting stays on one line");
  });

  it("names are trimmed to one short line", () => {
    assert.equal(cleanName("  Ada\nLovelace\t"), "Ada Lovelace");
    assert.equal(cleanName(null), "");
    assert.equal(cleanName("x".repeat(200)).length, 60);
  });

  it("only web links are put in a message", () => {
    assert.throws(() => safeLink("javascript:alert(1)"));
    assert.throws(() => safeLink("data:text/html,x"));
    assert.throws(() => safeLink("not a link"));
    assert.equal(safeLink("http://localhost:8080/x"), "http://localhost:8080/x");
    assert.throws(() => verificationMail({ name: "A", url: "javascript:alert(1)", minutes: 60 }));
  });

  it("the link is escaped inside the HTML attribute", () => {
    const m = resetMail({ name: "A", url: `https://x.org/a?b="onmouseover="x&c=d`, minutes: 60 });
    assert.ok(!m.html.includes(`"onmouseover="`));
  });
});

describe("an address is sent only a few account emails", () => {
  it("three an hour, then none, however it is spelled", () => {
    let t = 1_000_000;
    const gate = createMailGate(() => t);
    assert.equal(gate.allow("reset", "a@example.org"), true);
    assert.equal(gate.allow("reset", "A@Example.org"), true);
    assert.equal(gate.allow("reset", " a@example.org "), true);
    assert.equal(gate.allow("reset", "a@example.org"), false, "the fourth in an hour is held back");
    assert.equal(gate.allow("reset", "b@example.org"), true, "another address is unaffected");
    t += 3_600_001;
    assert.equal(gate.allow("reset", "a@example.org"), true, "an hour later it may send again");
  });

  it("confirmation and reset emails are counted separately, and a day is capped at eight", () => {
    let t = 0;
    const gate = createMailGate(() => t);
    for (let i = 0; i < 3; i++) assert.equal(gate.allow("verify", "a@example.org"), true);
    assert.equal(gate.allow("verify", "a@example.org"), false);
    assert.equal(gate.allow("reset", "a@example.org"), true);
    let sent = 3;
    for (let h = 1; h < 24; h++) {
      t = h * 3_600_001;
      if (gate.allow("verify", "a@example.org")) sent += 1;
      if (gate.allow("verify", "a@example.org")) sent += 1;
    }
    assert.ok(sent <= 8, `no more than eight in a day (${sent})`);
  });
});

describe("the team invitation email", () => {
it("names are escaped, the link is the only secret, and non-web links are refused", () => {
  const m = teamInviteMail({ inviter: "Ana <b>", team: "Club \"A\"", url: "https://openiotwx.k8s.ucar.edu/join/abc_DEF-123456789012345", days: 14 });
  assert.ok(!m.subject.includes("Ana") && !m.subject.includes("Club"));
  assert.match(m.html, /Ana &lt;b&gt;/);
  assert.ok(!m.html.includes("<b>"));
  assert.match(m.text, /join\/abc_DEF-123456789012345/);
  assert.match(m.text, /14 days/);
  assert.throws(() => teamInviteMail({ team: "x", url: "javascript:alert(1)", days: 14 }));
});
});

describe("the shared look of every email", () => {
  const url = "https://openiotwx.k8s.ucar.edu/join/abc_DEF-123456789012345";
  const mails = [
    teamInviteMail({ team: "x", url, days: 14 }),
    verificationMail({ url, minutes: 60 }),
    resetMail({ url, minutes: 60 }),
    passwordChangedMail({}),
  ];
  it("every message has the signature, in the page and in the plain text", () => {
    for (const m of mails) {
      assert.match(m.html, /src="https:\/\/openiotwx\.k8s\.ucar\.edu\/email\/nsf-ncar\.png"/);
      assert.match(m.html, /1850 Table Mesa Drive/);
      assert.match(m.html, /href="https:\/\/openiotwx\.k8s\.ucar\.edu\/contact"/);
      assert.match(m.text, /OpenIoTwx\nhttps:\/\/openiotwx\.k8s\.ucar\.edu\n/);
      assert.match(m.text, /Boulder, CO 80305/);
      assert.match(m.text, /openiotwx\.k8s\.ucar\.edu\/contact/);
    }
  });
  it("the button is blue, not green", () => {
    const m = teamInviteMail({ team: "x", url, days: 14 });
    assert.match(m.html, /background:#1649c9/);
    assert.ok(!m.html.includes("#1f6f5c"));
  });
  it("the signature follows the link's own site, so a test or staging site does not point at the live one", () => {
    const m = teamInviteMail({ team: "x", url: "https://staging.example.org/join/abc_DEF-123456789012345", days: 14 });
    assert.match(m.html, /src="https:\/\/staging\.example\.org\/email\/nsf-ncar\.png"/);
  });
});

describe("the answer to a support message", () => {
  it("quotes the original, escapes everything, and carries the signature", () => {
    const m = supportReplyMail({ name: "Sam <b>", body: "Try <script>alert(1)</script>\nthen reboot.", original: "It stopped.\nWhy?", topic: "A station problem", sent: "2026-12-17T20:00:00Z" });
    assert.equal(m.subject, "Re: A station problem");
    assert.ok(!m.html.includes("<script>") && !m.html.includes("<b>"));
    assert.match(m.html, /Try &lt;script&gt;/);
    assert.match(m.text, /> It stopped\.\n> Why\?/);
    assert.match(m.text, /you wrote/);
    assert.match(m.html, /nsf-ncar\.png/);
    assert.match(m.text, /Contact support: https:\/\/openiotwx\.k8s\.ucar\.edu\/contact/);
  });
  it("never lets a line break into the subject", () => {
    const m = supportReplyMail({ body: "ok", original: "x", topic: "Bad\r\nBcc: x@y.org" });
    assert.ok(!/[\r\n]/.test(m.subject.replace(/\s+/g, " ")) || !m.subject.includes("\n"));
    assert.ok(!m.subject.includes("\n") && !m.subject.includes("\r"));
  });
});
