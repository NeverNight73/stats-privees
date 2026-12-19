// Local image cache: avatars and thumbnails are downloaded once and served from disk,
// so the dashboard never contacts YouTube/TikTok servers from the browser.
import { mkdir, readFile, writeFile, readdir, unlink, stat } from 'node:fs/promises';
import path from 'node:path';

const NAME_RE = /^[\w-]{1,140}\.img$/;
const DAY = 86400000;
/** Thumbnails/avatars above this are refused: a table of 10 would weigh tens of MB. */
export const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;

export function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.toString('ascii', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.toString('ascii', 4, 8) === 'ftyp' && /avif|avis/.test(buf.toString('ascii', 8, 12))) return 'image/avif';
  return null;
}

/** SHA-256 in hex. Web Crypto: the same code runs on the PC and in the phone app. */
export async function imageHash(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function createMedia(dir, net) {
  await mkdir(dir, { recursive: true });

  const fileFor = (key) => `${String(key).replace(/[^\w-]/g, '_').slice(0, 136)}.img`;

  async function fileInfo(file) {
    try {
      const s = await stat(file);
      return { age: Date.now() - s.mtimeMs, size: s.size };
    } catch {
      return null;
    }
  }

  async function download(url) {
    try {
      const { body } = await net.buffer(url, { headers: { accept: 'image/avif,image/webp,image/*,*/*;q=0.8' } });
      return sniffImage(body) && body.length <= MAX_IMAGE_BYTES ? body : null;
    } catch {
      return null;
    }
  }

  /**
   * Download `url` under `key` unless a fresh copy exists.
   * @returns {Promise<string|null>} file name usable at /media/<name>, or null.
   */
  async function cache(url, key, { maxAgeMs = Infinity } = {}) {
    const name = fileFor(key);
    const file = path.join(dir, name);
    const info = await fileInfo(file);
    const have = info !== null;
    // An oversized cached image (old full-size TikTok cover) is replaced by a lighter one.
    if (have && info.age < maxAgeMs && info.size <= MAX_IMAGE_BYTES) return name;
    if (!url) return have ? name : null;
    try {
      const body = await download(url);
      if (!body) return have ? name : null;
      await writeFile(file, body);
      return name;
    } catch {
      return have ? name : null;
    }
  }

  /** Store already downloaded bytes under `key`. @returns file name, or null. */
  async function save(key, body) {
    const name = fileFor(key);
    try {
      await writeFile(path.join(dir, name), body);
      return name;
    } catch {
      return null;
    }
  }

  async function read(name) {
    if (!NAME_RE.test(name)) return null;
    try {
      const buf = await readFile(path.join(dir, name));
      return { buf, type: sniffImage(buf) ?? 'application/octet-stream' };
    } catch {
      return null;
    }
  }

  /** Without reading it: called for every video at every reading. */
  const has = async (name) => NAME_RE.test(name) && (await fileInfo(path.join(dir, name))) !== null;

  /**
   * Delete the files whose name starts with `prefix`. `keepFor`: longer prefixes of other owners
   * (account "foo_bar" next to account "foo"): their files are never taken for this one's.
   */
  async function removeByPrefix(prefix, { keepFor = [] } = {}) {
    const safe = fileFor(prefix).replace(/\.img$/, '');
    const others = keepFor.map((p) => fileFor(p).replace(/\.img$/, '')).filter((p) => p.length > safe.length && p.startsWith(safe));
    const files = await readdir(dir).catch(() => []);
    const mine = files.filter((f) => f.startsWith(safe) && !others.some((p) => f.startsWith(p)));
    await Promise.all(mine.map((f) => unlink(path.join(dir, f)).catch(() => {})));
  }

  /**
   * Delete video thumbnails nothing refers to any more. Avatars and unknown files are left alone,
   * as is anything younger than `minAgeMs` or of unknown age.
   * @param {object} p
   * @param {Set<string>} p.keep  referenced file names
   * @param {string[]} [p.keepPrefixes]  keys whose files are all kept (followed videos)
   * @param {() => boolean} [p.abort]  asked before each deletion
   * @returns {Promise<number>} files deleted
   */
  async function removeOrphans({ keep, keepPrefixes = [], minAgeMs = DAY, abort = () => false }) {
    const bases = keepPrefixes.map((p) => fileFor(p).replace(/\.img$/, ''));
    let removed = 0;
    for (const f of await readdir(dir).catch(() => [])) {
      if (!NAME_RE.test(f) || !(f.includes('_v_') || f.startsWith('watch_')) || keep.has(f)) continue;
      if (bases.some((b) => f === `${b}.img` || f.startsWith(`${b}_`))) continue;
      const info = await fileInfo(path.join(dir, f));
      if (!info || !(info.age > minAgeMs) || !(Date.now() - info.age > 0)) continue;
      if (abort()) break;
      await unlink(path.join(dir, f)).then(() => removed++, () => {});
    }
    return removed;
  }

  return { cache, download, save, read, has, removeByPrefix, removeOrphans, fileFor };
}
