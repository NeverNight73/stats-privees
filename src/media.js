// Local image cache: avatars and thumbnails are downloaded once and served from disk,
// so the dashboard never contacts YouTube/TikTok servers from the browser.
import { mkdir, readFile, writeFile, readdir, unlink, stat } from 'node:fs/promises';
import path from 'node:path';

const NAME_RE = /^[\w-]{1,140}\.img$/;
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
      const { body } = await net.buffer(url, { headers: { accept: 'image/avif,image/webp,image/*,*/*;q=0.8' } });
      if (!sniffImage(body) || body.length > MAX_IMAGE_BYTES) return have ? name : null;
      await writeFile(file, body);
      return name;
    } catch {
      return have ? name : null;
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

  async function removeByPrefix(prefix) {
    const safe = fileFor(prefix).replace(/\.img$/, '');
    const files = await readdir(dir).catch(() => []);
    await Promise.all(files.filter((f) => f.startsWith(safe)).map((f) => unlink(path.join(dir, f)).catch(() => {})));
  }

  return { cache, read, removeByPrefix, fileFor };
}
