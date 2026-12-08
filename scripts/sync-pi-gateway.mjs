#!/usr/bin/env node
/**
 * Copies the Raspberry Pi gateway files from firmware/pi-gateway to public/pi-gateway, where the site serves them to the Pi's installer.
 * Text files are written with Unix line endings (a script with Windows ones will not run on the Pi).
 *
 *   node scripts/sync-pi-gateway.mjs          copy
 *   node scripts/sync-pi-gateway.mjs --check  exit 1 if the copies are out of date
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FILES = ["install.sh", "pi_lora.py", "mqtt_setup.py", "http_forward.py", "requirements.txt", "setup_and_run.sh", "lora-gateway.service", "font5x8.bin"];
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const from = path.join(root, "firmware", "pi-gateway");
const to = path.join(root, "public", "pi-gateway");

export function wanted(file) {
  const buf = fs.readFileSync(path.join(from, file));
  return file.endsWith(".bin") ? buf : Buffer.from(buf.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
}

export function stale() {
  return FILES.filter((f) => {
    const p = path.join(to, f);
    return !fs.existsSync(p) || !fs.readFileSync(p).equals(wanted(f));
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--check")) {
    const s = stale();
    if (s.length) {
      console.error("Out of date in public/pi-gateway:", s.join(", "), "- run: node scripts/sync-pi-gateway.mjs");
      process.exit(1);
    }
    console.log("public/pi-gateway is up to date");
  } else {
    fs.mkdirSync(to, { recursive: true });
    for (const f of FILES) fs.writeFileSync(path.join(to, f), wanted(f));
    console.log(`copied ${FILES.length} files to public/pi-gateway`);
  }
}
