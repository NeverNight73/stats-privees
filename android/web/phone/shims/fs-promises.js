// Phone shim for node:fs/promises, over the app's file bridge (window.Native, MainActivity.java).
// Paths are virtual: /data/db.json is stored in the app's private files on the phone.
import '../buffer.js';

const N = () => window.Native;
const missing = (p) => Object.assign(new Error(`ENOENT: fichier introuvable, ${p}`), { code: 'ENOENT' });
const encodingOf = (opt) => (typeof opt === 'string' ? opt : opt?.encoding ?? null);

export async function readFile(p, opt) {
  const b64 = N().fsRead(String(p));
  if (b64 == null) throw missing(p);
  // "!" is not base64: the app's marker for "the file is there but could not be read".
  if (b64.startsWith('!EIO:')) throw Object.assign(new Error(`EIO: lecture impossible, ${p} (${b64.slice(5)})`), { code: 'EIO' });
  const buf = Buffer.from(b64, 'base64');
  const e = encodingOf(opt);
  return e ? buf.toString(e) : buf;
}

export async function writeFile(p, data, opt) {
  const buf = typeof data === 'string' ? Buffer.from(data, encodingOf(opt) ?? 'utf8') : Buffer.from(data);
  if (!N().fsWrite(String(p), buf.toString('base64'))) throw Object.assign(new Error(`EIO: écriture impossible, ${p}`), { code: 'EIO' });
}

export async function rename(from, to) {
  if (!N().fsRename(String(from), String(to))) throw missing(from);
}

export async function unlink(p) {
  if (!N().fsDelete(String(p))) throw missing(p);
}

export async function mkdir(p) {
  N().fsMkdir(String(p));
}

export async function copyFile(from, to) {
  await writeFile(to, await readFile(from));
}

export async function readdir(p) {
  const list = N().fsList(String(p));
  if (list == null) throw missing(p);
  return JSON.parse(list);
}

export async function stat(p) {
  const s = N().fsStat(String(p));
  if (s == null) throw missing(p);
  const o = JSON.parse(s);
  return { size: o.size, mtimeMs: o.mtime, isFile: () => !o.dir, isDirectory: () => Boolean(o.dir) };
}

export default { readFile, writeFile, rename, unlink, mkdir, copyFile, readdir, stat };
