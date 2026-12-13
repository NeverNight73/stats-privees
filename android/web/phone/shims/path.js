// Phone shim for node:path (POSIX paths; the app's files live under /data).
function norm(p) {
  const abs = p.startsWith('/');
  const parts = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length && parts[parts.length - 1] !== '..') parts.pop();
      else if (!abs) parts.push('..');
    } else parts.push(seg);
  }
  const out = (abs ? '/' : '') + parts.join('/');
  return out || (abs ? '/' : '.');
}

export const sep = '/';
export const delimiter = ':';
export const normalize = (p) => norm(String(p));
export const join = (...parts) => norm(parts.map(String).filter((x) => x !== '').join('/') || '.');
export function resolve(...parts) {
  let r = '';
  for (const p of parts.map(String)) r = p.startsWith('/') ? p : `${r}/${p}`;
  return norm(r.startsWith('/') ? r : `/${r}`);
}
export function dirname(p) {
  const n = norm(String(p));
  const i = n.lastIndexOf('/');
  if (i < 0) return '.';
  return i === 0 ? '/' : n.slice(0, i);
}
export function basename(p, ext) {
  const b = norm(String(p)).split('/').pop();
  return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b;
}
export function extname(p) {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i);
}
export const isAbsolute = (p) => String(p).startsWith('/');

const path = { sep, delimiter, normalize, join, resolve, dirname, basename, extname, isAbsolute };
path.posix = path;
export default path;
