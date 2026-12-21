// What goes inside the standalone Android app, shared by build-apk.mjs and phone-sim.mjs: the
// screens (public/) and their way to the engine (android/web/phone/boot.js). The engine itself is
// Java (android/src/). EngineHost.java serves these files with the same address rules (assetFor).
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * The app's start page: public/index.html with boot.js loaded before app.js (module scripts run in
 * order, so the engine is starting when app.js runs).
 */
export function phoneHtml(indexHtml, { extraHead = '' } = {}) {
  const appScript = '<script type="module" src="/app.js"></script>';
  if (!indexHtml.includes(appScript)) throw new Error('public/index.html : balise <script src="/app.js"> introuvable.');
  return indexHtml
    .replace(
      appScript,
      `${extraHead}<script type="module" src="/phone/boot.js"></script>\n    ${appScript}`,
    )
    .replace('Sur cet ordinateur', 'Sur ce téléphone');
}

const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])) : []);

/** Files copied into the APK, as [source path, path inside assets/web/]. */
export function webFiles(root) {
  const under = (dir, prefix) => walk(path.join(root, dir)).map((f) => [f, `${prefix}${path.relative(path.join(root, dir), f).replace(/\\/g, '/')}`]);
  return [
    ...under('public', 'public/'),
    ...under(path.join('android', 'web', 'phone'), 'phone/'),
  ];
}

/**
 * Address in the app -> file inside assets/web/ (null = not a file of the app).
 * /            -> phone.html (generated)
 * /phone/x     -> phone/x          boot.js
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
  if (p.startsWith('/phone/')) return p.slice(1);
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
