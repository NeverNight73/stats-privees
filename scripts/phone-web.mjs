// What goes inside the standalone Android app, shared by build-apk.mjs and phone-sim.mjs:
// the whole web app (public/), the engine (server.js + src/) and the phone runtime
// (android/web/phone/). MainActivity.java serves them with the same address rules (assetFor).
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

/** node:* modules imported by the shared code, replaced in the app by small phone versions. */
export const IMPORT_MAP = {
  imports: {
    'node:http': '/phone/shims/http.js',
    'node:fs/promises': '/phone/shims/fs-promises.js',
    'node:fs': '/phone/shims/fs.js',
    'node:path': '/phone/shims/path.js',
    'node:url': '/phone/shims/url.js',
    'node:os': '/phone/shims/os.js',
    'node:crypto': '/phone/shims/crypto.js',
    'node:child_process': '/phone/shims/child_process.js',
  },
};

/**
 * The app's start page: public/index.html with the import map and the phone runtime loaded
 * before app.js (module scripts run in order, so the engine is starting when app.js runs).
 */
export function phoneHtml(indexHtml, { extraHead = '' } = {}) {
  const appScript = '<script type="module" src="/app.js"></script>';
  if (!indexHtml.includes(appScript)) throw new Error('public/index.html : balise <script src="/app.js"> introuvable.');
  return indexHtml
    .replace(
      appScript,
      `${extraHead}<script type="importmap">${JSON.stringify(IMPORT_MAP)}</script>\n    <script type="module" src="/phone/boot.js"></script>\n    ${appScript}`,
    )
    .replace('Sur cet ordinateur', 'Sur ce téléphone');
}

/** The page without a screen (RefreshJob.java): only the engine, no interface. */
export function phoneBackgroundHtml() {
  return `<!doctype html>\n<meta charset="utf-8">\n<script type="importmap">${JSON.stringify(IMPORT_MAP)}</script>\n<script type="module" src="/phone/boot.js"></script>\n`;
}

const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])) : []);

/** Files copied into the APK, as [source path, path inside assets/web/]. */
export function webFiles(root) {
  const under = (dir, prefix) => walk(path.join(root, dir)).map((f) => [f, `${prefix}${path.relative(path.join(root, dir), f).replace(/\\/g, '/')}`]);
  return [
    ...under('public', 'public/'),
    ...under('src', 'src/'),
    ...under(path.join('android', 'web', 'phone'), 'phone/'),
    [path.join(root, 'server.js'), 'server.js'],
  ];
}

/**
 * Address in the app -> file inside assets/web/ (null = not a file of the app).
 * /            -> phone.html (generated)
 * /phone/x     -> phone/x          the phone runtime
 * /server.js, /src/x, /public/x    the engine, as server.js imports it
 * /x           -> public/x         the page's own files (app.js, style.css, lib/...)
 */
export function assetFor(urlPath) {
  let p;
  try {
    p = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (p.includes('..') || p.includes('\\') || !p.startsWith('/')) return null;
  if (p === '/' || p === '/index.html') return 'phone.html';
  if (p === '/server.js' || /^\/(src|phone|public)\//.test(p)) return p.slice(1);
  return `public${p}`;
}

export const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};
