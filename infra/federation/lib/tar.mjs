/**
 * A minimal ustar writer and reader (regular files only), so a result is one plain .tar that any tool can open.
 * Output is deterministic: fixed owner, mode and time, entries in the order given. Names up to 100 bytes.
 */
const BLOCK = 512;

function octal(n, len) {
  return `${n.toString(8).padStart(len - 1, "0")}\0`;
}

function header(name, size) {
  const nameBytes = Buffer.from(name, "utf8");
  if (nameBytes.length === 0 || nameBytes.length > 100) throw new Error(`tar: file name must be 1-100 bytes: ${name}`);
  if (name.startsWith("/") || name.split("/").includes("..")) throw new Error(`tar: unsafe file name: ${name}`);
  const h = Buffer.alloc(BLOCK, 0);
  nameBytes.copy(h, 0);
  h.write(octal(0o644, 8), 100, "ascii");
  h.write(octal(0, 8), 108, "ascii");
  h.write(octal(0, 8), 116, "ascii");
  h.write(octal(size, 12), 124, "ascii");
  h.write(octal(0, 12), 136, "ascii");
  h.write("        ", 148, "ascii"); // checksum placeholder: eight spaces
  h.write("0", 156, "ascii");
  h.write("ustar\0", 257, "ascii");
  h.write("00", 263, "ascii");
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
  return h;
}

/** entries: [{ name, data: Buffer|string }] -> Buffer */
export function writeTar(entries) {
  const parts = [];
  const seen = new Set();
  for (const e of entries) {
    if (seen.has(e.name)) throw new Error(`tar: duplicate file name: ${e.name}`);
    seen.add(e.name);
    const data = typeof e.data === "string" ? Buffer.from(e.data, "utf8") : e.data;
    parts.push(header(e.name, data.length), data);
    const pad = (BLOCK - (data.length % BLOCK)) % BLOCK;
    if (pad) parts.push(Buffer.alloc(pad, 0));
  }
  parts.push(Buffer.alloc(BLOCK * 2, 0));
  return Buffer.concat(parts);
}

/** Buffer -> [{ name, data }]. Refuses anything that is not a well-formed archive of regular files. */
export function readTar(buf) {
  const out = [];
  let off = 0;
  while (off + BLOCK <= buf.length) {
    const h = buf.subarray(off, off + BLOCK);
    if (h.every((b) => b === 0)) return out;
    const nameEnd = h.indexOf(0);
    const name = h.toString("utf8", 0, nameEnd < 0 || nameEnd > 100 ? 100 : nameEnd);
    const size = parseInt(h.toString("ascii", 124, 136).replace(/\0.*$/, "").trim(), 8);
    const stored = parseInt(h.toString("ascii", 148, 154), 8);
    let sum = 0;
    for (let i = 0; i < BLOCK; i += 1) sum += i >= 148 && i < 156 ? 32 : h[i];
    if (!Number.isInteger(size) || size < 0 || stored !== sum) throw new Error("tar: damaged header");
    const type = String.fromCharCode(h[156] || 48);
    if (type !== "0") throw new Error(`tar: only regular files are allowed (${name})`);
    if (name.startsWith("/") || name.split("/").includes("..")) throw new Error(`tar: unsafe file name: ${name}`);
    off += BLOCK;
    if (off + size > buf.length) throw new Error("tar: file is cut short");
    out.push({ name, data: Buffer.from(buf.subarray(off, off + size)) });
    off += Math.ceil(size / BLOCK) * BLOCK;
  }
  throw new Error("tar: missing end of archive");
}

export const tarMap = (entries) => new Map(entries.map((e) => [e.name, e.data]));
