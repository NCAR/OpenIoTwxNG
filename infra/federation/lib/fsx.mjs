import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync, existsSync } from "node:fs";
import { dirname } from "node:path";

/** Write a file so a reader (or a restart after a crash) sees either the old content or the new, never half of it. */
export function writeAtomic(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  const fd = openSync(tmp, "w");
  try {
    writeSync(fd, typeof data === "string" ? Buffer.from(data) : data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}

export function readJson(path, fallback = undefined) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    if (fallback !== undefined && (e.code === "ENOENT" || e instanceof SyntaxError)) return fallback;
    throw e;
  }
}

export const writeJson = (path, value) => writeAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
export const remove = (path) => rmSync(path, { recursive: true, force: true });
export { existsSync, mkdirSync };
