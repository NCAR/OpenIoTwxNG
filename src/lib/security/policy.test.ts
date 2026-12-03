import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { configProblems, decideRole, emailList, mailConfigured, requireStaffTwoFactor, requireVerifiedEmail, staffRoleApplies, type RoleInput } from "./policy.ts";

const base: RoleInput = { email: "boss@ucar.edu", emailVerified: false, superEmails: [], adminEmails: [], production: true, staffExists: false };

describe("who becomes an administrator", () => {
  it("in production the first account is just a user", () => {
    assert.equal(decideRole({ ...base }), "user");
    assert.equal(decideRole({ ...base, emailVerified: true }), "user");
  });

  it("in production a listed address gets nothing until it is verified", () => {
    const listed = { ...base, superEmails: ["boss@ucar.edu"] };
    assert.equal(decideRole(listed), "user"); // someone who typed the address in at sign-up
    assert.equal(decideRole({ ...listed, emailVerified: true }), "superadmin");
    assert.equal(decideRole({ ...base, adminEmails: ["boss@ucar.edu"], emailVerified: true }), "admin");
    assert.equal(decideRole({ ...base, adminEmails: ["boss@ucar.edu"] }), "user");
  });

  it("matches the address regardless of case and spaces", () => {
    assert.equal(decideRole({ ...base, email: "  Boss@UCAR.edu ", superEmails: ["boss@ucar.edu"], emailVerified: true }), "superadmin");
  });

  it("another person is not promoted by someone else's entry", () => {
    assert.equal(decideRole({ ...base, email: "intruder@example.org", superEmails: ["boss@ucar.edu"], emailVerified: true }), "user");
  });

  it("in development a fresh install is not locked out", () => {
    const dev = { ...base, production: false };
    assert.equal(decideRole(dev), "superadmin"); // the first account
    assert.equal(decideRole({ ...dev, staffExists: true }), "user"); // later accounts
    assert.equal(decideRole({ ...dev, superEmails: ["boss@ucar.edu"] }), "superadmin"); // listed, no verification needed
    assert.equal(decideRole({ ...dev, email: "x@y.z", superEmails: ["boss@ucar.edu"] }), "user"); // lists configured: no first-account rule
  });
});

describe("emailList", () => {
  it("reads a comma list", () => {
    assert.deepEqual(emailList(" A@b.c, d@e.f ,,"), ["a@b.c", "d@e.f"]);
    assert.deepEqual(emailList(undefined), []);
  });
});

const good = {
  NODE_ENV: "production",
  DATABASE_URL: "postgres://u:p@db:5432/x",
  BETTER_AUTH_SECRET: "x".repeat(8) + "Qz9!mK2" + "r".repeat(20),
  BETTER_AUTH_URL: "https://openiotwx.example.org",
};

describe("a production server will not start unsafe", () => {
  it("development has no rules", () => {
    assert.deepEqual(configProblems({ NODE_ENV: "development" }).errors, []);
    assert.deepEqual(configProblems({}).errors, []);
  });

  it("a proper configuration passes", () => {
    assert.deepEqual(configProblems(good).errors, []);
  });

  it("needs a database, a real secret and the public address", () => {
    assert.ok(configProblems({ NODE_ENV: "production" }).errors.length >= 3);
    assert.ok(configProblems({ ...good, DATABASE_URL: "" }).errors.some((e) => /DATABASE_URL/.test(e)));
    assert.ok(configProblems({ ...good, BETTER_AUTH_SECRET: "short" }).errors.some((e) => /shorter than 32/.test(e)));
    assert.ok(configProblems({ ...good, BETTER_AUTH_SECRET: "change-me" }).errors.length > 0);
    assert.ok(configProblems({ ...good, BETTER_AUTH_SECRET: "change-me-too" }).errors.length > 0);
    assert.ok(configProblems({ ...good, BETTER_AUTH_URL: "" }).errors.some((e) => /BETTER_AUTH_URL/.test(e)));
  });

  it("insists on https except for localhost", () => {
    assert.ok(configProblems({ ...good, BETTER_AUTH_URL: "http://openiotwx.example.org" }).errors.some((e) => /https/.test(e)));
    assert.deepEqual(configProblems({ ...good, BETTER_AUTH_URL: "http://localhost" }).errors, []);
    assert.ok(configProblems({ ...good, BETTER_AUTH_URL: "not a url" }).errors.length > 0);
  });

  it("refuses development switches", () => {
    assert.ok(configProblems({ ...good, VITE_AUTH_ENABLED: "false" }).errors.length > 0);
    assert.ok(configProblems({ ...good, CHORDS_ALLOW_PRIVATE: "1" }).errors.length > 0);
  });

  it("refuses weak service tokens, and allows the embedded database only when asked", () => {
    assert.ok(configProblems({ ...good, HUB_TOKEN: "abc" }).errors.some((e) => /HUB_TOKEN/.test(e)));
    assert.deepEqual(configProblems({ ...good, HUB_TOKEN: "t".repeat(32) }).errors, []);
    const noDb = { ...good, DATABASE_URL: undefined };
    assert.ok(configProblems(noDb).errors.length > 0);
    assert.deepEqual(configProblems({ ...noDb, ALLOW_EMBEDDED_DB: "1" }).errors, []);
  });

  it("warns, but does not stop, about admin email lists", () => {
    const r = configProblems({ ...good, SUPERADMIN_EMAILS: "boss@ucar.edu" });
    assert.deepEqual(r.errors, []);
    assert.ok(r.warnings.some((w) => /make-admin/.test(w)));
  });
});

describe("two-step sign-in for administrators", () => {
  it("is required in production unless it is switched off on purpose", () => {
    assert.equal(requireStaffTwoFactor({ NODE_ENV: "production" }), true);
    assert.equal(requireStaffTwoFactor({ NODE_ENV: "production", REQUIRE_STAFF_2FA: "" }), true);
    assert.equal(requireStaffTwoFactor({ NODE_ENV: "production", REQUIRE_STAFF_2FA: "1" }), true);
    assert.equal(requireStaffTwoFactor({ NODE_ENV: "production", REQUIRE_STAFF_2FA: "0" }), false);
    assert.equal(requireStaffTwoFactor({ NODE_ENV: "production", REQUIRE_STAFF_2FA: "false" }), true, "only the exact value 0 turns it off");
  });

  it("is optional in development, so a fresh checkout still works", () => {
    assert.equal(requireStaffTwoFactor({}), false);
    assert.equal(requireStaffTwoFactor({ NODE_ENV: "development" }), false);
    assert.equal(requireStaffTwoFactor({ REQUIRE_STAFF_2FA: "1" }), true);
    assert.equal(requireStaffTwoFactor({ REQUIRE_STAFF_2FA: "0" }), false);
  });

  it("only counts a staff role once the person has enrolled", () => {
    assert.equal(staffRoleApplies("user", false, true), true, "a plain user is unaffected");
    assert.equal(staffRoleApplies("admin", false, true), false, "an admin who has not enrolled is an ordinary user");
    assert.equal(staffRoleApplies("superadmin", false, true), false);
    assert.equal(staffRoleApplies("admin", true, true), true);
    assert.equal(staffRoleApplies("superadmin", true, true), true);
    assert.equal(staffRoleApplies("admin", false, false), true, "not required: the role counts as before");
  });

  it("warns when the requirement is switched off in production", () => {
    const base = { NODE_ENV: "production", DATABASE_URL: "postgres://x", BETTER_AUTH_SECRET: "s".repeat(40), BETTER_AUTH_URL: "https://example.org" };
    assert.ok(configProblems({ ...base, REQUIRE_STAFF_2FA: "0" }).warnings.some((w) => /REQUIRE_STAFF_2FA/.test(w)));
    assert.ok(!configProblems(base).warnings.some((w) => /REQUIRE_STAFF_2FA/.test(w)));
  });
});

describe("confirming an email address", () => {
  it("email counts as set up with SMTP_URL or SMTP_HOST, and not otherwise", () => {
    assert.equal(mailConfigured({}), false);
    assert.equal(mailConfigured({ SMTP_URL: "  " }), false);
    assert.equal(mailConfigured({ SMTP_URL: "smtp://vdir.ucar.edu:25" }), true);
    assert.equal(mailConfigured({ SMTP_HOST: "mail.example.org" }), true);
  });

  it("accounts are limited until confirmed, but only when a confirmation email can be sent", () => {
    assert.equal(requireVerifiedEmail({}), false, "no mail: nobody could ever confirm, so nobody is limited");
    assert.equal(requireVerifiedEmail({ SMTP_URL: "smtp://x:25" }), true);
    assert.equal(requireVerifiedEmail({ SMTP_URL: "smtp://x:25", REQUIRE_VERIFIED_EMAIL: "0" }), false, "the switch turns it off");
    assert.equal(requireVerifiedEmail({ SMTP_URL: "smtp://x:25", REQUIRE_VERIFIED_EMAIL: "1" }), true);
  });

  it("production warns when email is not set up, or when the limit is switched off", () => {
    const base = { NODE_ENV: "production", DATABASE_URL: "postgres://x", BETTER_AUTH_SECRET: "s".repeat(40), BETTER_AUTH_URL: "https://example.org" };
    assert.ok(configProblems(base).warnings.some((w) => /SMTP_URL is not set/.test(w)));
    assert.ok(!configProblems({ ...base, SMTP_URL: "smtp://x:25" }).warnings.some((w) => /SMTP_URL/.test(w)));
    assert.ok(configProblems({ ...base, SMTP_URL: "smtp://x:25", REQUIRE_VERIFIED_EMAIL: "0" }).warnings.some((w) => /REQUIRE_VERIFIED_EMAIL/.test(w)));
    assert.deepEqual(configProblems({ ...base, SMTP_URL: "smtp://x:25" }).errors, [], "a missing mail server is a warning, never a reason not to start");
  });
});
