import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULTS, installCommand, siteBase, sshCommand, validHost, validUser } from "./commands.ts";

test("the install command downloads the installer from this site and runs it", () => {
  assert.equal(installCommand("https://openiotwx.k8s.ucar.edu"), "curl -fsSL https://openiotwx.k8s.ucar.edu/pi-gateway/install.sh -o install.sh\nbash install.sh");
});

test("a different site is passed on to the installer, and an unsafe address is never put in a command", () => {
  assert.match(installCommand("http://localhost:8095/"), /IOTWX_SITE=http:\/\/localhost:8095 bash install\.sh$/);
  assert.equal(siteBase("https://x.org; rm -rf /"), "https://openiotwx.k8s.ucar.edu");
  assert.equal(siteBase(""), "https://openiotwx.k8s.ucar.edu");
});

test("the ssh command follows the account and host name", () => {
  assert.equal(sshCommand({ ...DEFAULTS, user: "pouya", hostname: "roof-gw" }), "ssh pouya@roof-gw.local");
});

test("input checks reject anything that would break out of a shell command", () => {
  assert.ok(validUser("pouya") && validUser("lora_gw-1"));
  assert.ok(!validUser("Bad Name") && !validUser("a;rm -rf /") && !validUser("") && !validUser("1abc"));
  assert.ok(validHost("lora-gateway") && !validHost("a b") && !validHost("a;b"));
});
