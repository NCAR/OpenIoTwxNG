#!/usr/bin/env node
/**
 * Makes one MQTT login for the broker (deploy/k8s/components/mqtt) and prints what to do with it.
 *
 *   node scripts/mqtt-account.mjs <name>            a station (Atom Lite): may publish only to sensors/<name>
 *   node scripts/mqtt-account.mjs <name> --gateway  a Raspberry Pi gateway: may publish to sensors/<any>
 *   node scripts/mqtt-account.mjs bridge --bridge   our own bridge: may read sensors/#, publishes nothing
 *
 * It prints the password ONCE (put it on the device, or in the vault for the bridge), then the two lines to add:
 * the hashed password line for the broker's password file and the permission lines for its ACL file. The broker
 * only ever holds the hash. Nothing is written to disk and nothing is committed.
 *
 * The hash is Mosquitto's own format ($7$ = PBKDF2-HMAC-SHA512, 101 rounds), so no Mosquitto tools are needed.
 */
import { pbkdf2Sync, randomBytes } from "node:crypto";

export function hashPassword(password, salt = randomBytes(12)) {
  const hash = pbkdf2Sync(password, salt, 101, 64, "sha512");
  return `$7$101$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function newPassword() {
  return randomBytes(24).toString("base64url");
}

export const VALID_NAME = /^[a-z0-9][a-z0-9_-]{2,31}$/;

export function aclLines(name, kind) {
  if (kind === "bridge") {
    return [`user ${name}`, "topic read $share/bridge/sensors/#", "topic read $share/bridge/openiotwx/#", "topic read sensors/#", "topic read openiotwx/#"];
  }
  if (kind === "gateway") return [`user ${name}`, "topic write sensors/#"];
  return [`user ${name}`, `topic write sensors/${name}`];
}

function main(argv) {
  const args = argv.filter((a) => !a.startsWith("--"));
  const flags = new Set(argv.filter((a) => a.startsWith("--")));
  const name = args[0];
  if (!name || !VALID_NAME.test(name)) {
    console.error("Usage: node scripts/mqtt-account.mjs <name> [--gateway | --bridge]\nThe name is 3-32 characters: lower-case letters, digits, - and _.");
    process.exit(2);
  }
  const kind = flags.has("--bridge") ? "bridge" : flags.has("--gateway") ? "gateway" : "station";
  const password = newPassword();
  console.log(`Account: ${name} (${kind})`);
  console.log(`Password (shown once, copy it now): ${password}`);
  console.log("");
  console.log("Add this line to the broker's password file (vault: MQTT_PASSWD):");
  console.log(`${name}:${hashPassword(password)}`);
  console.log("");
  console.log("Add these lines to the broker's ACL file (vault: MQTT_ACL):");
  console.log(aclLines(name, kind).join("\n"));
  if (kind === "station") console.log(`\nOn the device: username ${name}, topic sensors/${name}.`);
}

if (process.argv[1]?.endsWith("mqtt-account.mjs")) main(process.argv.slice(2));
