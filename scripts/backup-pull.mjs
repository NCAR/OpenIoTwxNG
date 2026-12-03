#!/usr/bin/env node
/**
 * Copy a fresh database backup from CIRRUS to THIS computer, so a copy exists outside the cluster.
 *
 *   npm run backup:pull
 *   npm run backup:pull -- --context mlc1 --namespace openiotwx --out C:\path\to\folder
 *
 * It asks the database pod for a dump (pg_dump, custom format) and streams it straight into a file here; nothing is written
 * on the cluster and no password is typed (the dump runs inside the pod). Then it proves the file is readable by sending it
 * back to the pod's pg_restore (--list). A dump that cannot be read back is not a backup.
 *
 * You need: the VPN, kubectl and kubelogin on the PATH, and a signed-in cluster account (see docs/CIRRUS.md). The default
 * folder is ~/openiotwx-backups, outside the repository: dumps hold user emails and station data, so never commit them.
 *
 * Restore (into a scratch database first, never straight over the live one):
 *   see "Backups" in docs/CIRRUS.md.
 */
import { createWriteStream, existsSync, mkdirSync, statSync, createReadStream, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

export const DEFAULTS = { context: "mlc1", namespace: "openiotwx", pod: "openiotwx-db-0", user: "iotwx", db: "iotwx" };

/** `--context x --namespace y --out dir --pod p` -> options (unknown flags are an error, so a typo is not ignored). */
export function parseArgs(argv, base = DEFAULTS) {
  const out = { ...base, out: join(homedir(), "openiotwx-backups") };
  const known = new Set(["context", "namespace", "out", "pod"]);
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith("--")) throw new Error(`Unexpected argument: ${a}`);
    const key = a.slice(2);
    if (!known.has(key)) throw new Error(`Unknown option: ${a}`);
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) throw new Error(`${a} needs a value`);
    out[key] = value;
    i += 1;
  }
  return out;
}

/** openiotwx-20261203-031700.dump, in UTC. */
export function dumpName(now = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `openiotwx-${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}-${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}.dump`;
}

function kube(o, args) {
  return ["--context", o.context, "-n", o.namespace, ...args];
}

function run(cmd, args, { stdin, stdout }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: [stdin ? "pipe" : "ignore", stdout ? "pipe" : "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    if (stdin) stdin.pipe(child.stdin);
    if (stdout) child.stdout.pipe(stdout);
    child.on("error", (e) => resolve({ code: -1, err: String(e.message) }));
    child.on("close", (code) => resolve({ code, err }));
  });
}

async function main() {
  let o;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(String(e.message));
    process.exit(2);
  }
  if (!process.env.KUBECONFIG) {
    const cfg = join(homedir(), ".kube", "cirrus-config");
    if (existsSync(cfg)) process.env.KUBECONFIG = cfg;
  }
  mkdirSync(o.out, { recursive: true });
  const file = join(o.out, dumpName());
  console.log(`Dumping ${o.db} from ${o.pod} (${o.context}/${o.namespace}) to ${file} ...`);

  const sink = createWriteStream(file);
  const dump = await run("kubectl", kube(o, ["exec", o.pod, "--", "pg_dump", "-U", o.user, "-d", o.db, "--format=custom", "--no-owner"]), { stdout: sink });
  await new Promise((r) => sink.end(r));
  const size = existsSync(file) ? statSync(file).size : 0;
  if (dump.code !== 0 || size < 1000) {
    if (existsSync(file)) unlinkSync(file);
    console.error(`\nStopped: the dump failed (exit ${dump.code}, ${size} bytes).\n${dump.err.trim().split("\n").slice(-4).join("\n")}\nIs the VPN on, and are you signed in? (docs/CIRRUS.md, "kubectl access")`);
    process.exit(1);
  }

  console.log(`Wrote ${(size / 1024).toFixed(0)} KiB. Checking that it can be read back ...`);
  const list = await run("kubectl", kube(o, ["exec", "-i", o.pod, "--", "pg_restore", "--list"]), { stdin: createReadStream(file) });
  if (list.code !== 0) {
    console.error(`\nStopped: the file could not be read back by pg_restore (exit ${list.code}). Do not rely on it.\n${list.err.trim().split("\n").slice(-3).join("\n")}`);
    process.exit(1);
  }
  console.log(`\nOK: ${file}\nKeep it somewhere safe and private (it holds user emails and station data). It is not in the repository and must never be committed.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
