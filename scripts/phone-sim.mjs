// Development tool: runs the standalone Android app in a normal browser, to test it without a
// phone. It plays the role of MainActivity.java: serves the app's files with the same address
// rules, relays web requests (/__net) and provides the file bridge (window.Native) through
// synchronous requests. Usage: node scripts/phone-sim.mjs [port] [data folder]
import http from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { phoneHtml, phoneBackgroundHtml, assetFor, MIME } from './phone-web.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.argv[2]) || 4399;
const dataRoot = path.resolve(process.argv[3] || path.join(ROOT, 'build', 'phone-sim'));
mkdirSync(dataRoot, { recursive: true });

/** Virtual /data/... -> real folder (anything else refused). */
function real(p) {
  if (typeof p !== 'string' || !(p === '/data' || p.startsWith('/data/')) || p.includes('..')) return null;
  return path.join(dataRoot, p.slice(1));
}

const NATIVE_JS = `// Simulated window.Native (the Java bridge), synchronous like the real one.
(function () {
  function call(op, args, body) {
    var q = Object.keys(args).map(function (k) { return k + '=' + encodeURIComponent(args[k]); }).join('&');
    var x = new XMLHttpRequest();
    x.open(body == null ? 'GET' : 'POST', '/__fs?op=' + op + '&' + q, false);
    x.send(body == null ? null : body);
    return x.status === 200 ? x.responseText : null;
  }
  window.Native = {
    fsRead: function (p) { return call('read', { p: p }); },
    fsWrite: function (p, b64) { return call('write', { p: p }, b64) === 'ok'; },
    fsRename: function (a, b) { return call('rename', { p: a, to: b }) === 'ok'; },
    fsDelete: function (p) { return call('delete', { p: p }) === 'ok'; },
    fsMkdir: function (p) { return call('mkdir', { p: p }) === 'ok'; },
    fsList: function (p) { return call('list', { p: p }); },
    fsStat: function (p) { return call('stat', { p: p }); },
    saveFile: function (name, mime, b64) { call('save', { name: name, mime: mime }, b64); console.log('[sim] fichier enregistré : ' + name); },
    version: function () { return 0; },
    // notifications: the switch is kept in localStorage, each one is printed in the console
    notify: function (key, title, body) { if (this.notificationsState() === 'on') console.log('[sim] notification ' + key + ' : ' + title + ' | ' + body); },
    notificationsState: function () { return localStorage.getItem('sim:notifications') === 'on' ? 'on' : 'off'; },
    setNotifications: function (on) { localStorage.setItem('sim:notifications', on ? 'on' : 'off'); },
    askNotifications: function () { this.setNotifications(true); setTimeout(function () { if (window.__notificationsChanged) window.__notificationsChanged(); }, 0); },
    // backup folder: <data folder>/sauvegarde
    backupFolder: function () { return 'sauvegarde'; },
    backupChoose: function () { if (window.__backupChosen) window.__backupChosen(); },
    backupSave: function (b64) { return call('backupSave', {}, b64) === 'ok' ? '' : 'Écriture impossible dans ce dossier.'; },
    backupList: function () { return call('backupList', {}) || '[]'; },
    backupStamps: function () { return call('backupStamps', {}); },
    backupRead: function (name) { return call('backupRead', { name: name }); },
    // widgets and background reading: only shown in the console ( /phone/background.html )
    setWidget: function (json) { window.__widget = JSON.parse(json); console.log('[sim] widget : ' + json); },
    backgroundDone: function () { window.__backgroundDone = true; console.log('[sim] relevé en arrière-plan terminé'); }
  };
})();
`;

function fsOp(op, q, body) {
  const file = real(q.get('p'));
  if (op === 'save') {
    const dir = path.join(dataRoot, 'downloads');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, path.basename(q.get('name') || 'fichier')), Buffer.from(body, 'base64'));
    return 'ok';
  }
  if (op.startsWith('backup')) {
    const dir = path.join(dataRoot, 'sauvegarde');
    mkdirSync(dir, { recursive: true });
    if (op === 'backupList') return JSON.stringify(readdirSync(dir));
    if (op === 'backupStamps') {
      const out = {};
      for (const name of readdirSync(dir)) {
        const s = statSync(path.join(dir, name));
        if (s.isFile()) out[name] = `${s.size}:${Math.round(s.mtimeMs)}`;
      }
      return JSON.stringify(out);
    }
    if (op === 'backupSave') {
      writeFileSync(path.join(dir, 'stats-privees-auto.json'), Buffer.from(body, 'base64'));
      return 'ok';
    }
    const wanted = path.join(dir, path.basename(q.get('name') || '.'));
    return existsSync(wanted) && statSync(wanted).isFile() ? readFileSync(wanted).toString('base64') : null;
  }
  if (!file) return null;
  switch (op) {
    case 'read':
      return existsSync(file) && statSync(file).isFile() ? readFileSync(file).toString('base64') : null;
    case 'write':
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, Buffer.from(body, 'base64'));
      return 'ok';
    case 'rename': {
      const to = real(q.get('to'));
      if (!to || !existsSync(file)) return null;
      renameSync(file, to);
      return 'ok';
    }
    case 'delete':
      if (!existsSync(file)) return null;
      rmSync(file, { force: true });
      return 'ok';
    case 'mkdir':
      mkdirSync(file, { recursive: true });
      return 'ok';
    case 'list':
      return existsSync(file) ? JSON.stringify(readdirSync(file)) : null;
    case 'stat': {
      if (!existsSync(file)) return null;
      const s = statSync(file);
      return JSON.stringify({ size: s.size, mtime: s.mtimeMs, dir: s.isDirectory() });
    }
    default:
      return null;
  }
}

async function relay(req, res, url) {
  let headers = {};
  try {
    headers = JSON.parse(url.searchParams.get('h') || '{}');
  } catch {
    /* none */
  }
  try {
    const r = await fetch(url.searchParams.get('u'), { headers, redirect: 'follow', signal: AbortSignal.timeout(25000) });
    const body = Buffer.from(await r.arrayBuffer());
    res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/octet-stream', 'x-final-url': r.url });
    res.end(body);
  } catch (err) {
    res.writeHead(502, { 'x-net-error': encodeURIComponent(err.message) });
    res.end();
  }
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/__net') return relay(req, res, url);
    if (url.pathname === '/__sim/native.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      return res.end(NATIVE_JS);
    }
    if (url.pathname === '/__fs') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const out = fsOp(url.searchParams.get('op'), url.searchParams, Buffer.concat(chunks).toString());
      res.writeHead(out == null ? 404 : 200, { 'content-type': 'text/plain' });
      return res.end(out ?? '');
    }
    if (url.pathname.startsWith('/media/')) {
      const file = real(`/data${url.pathname}`);
      if (!file || !existsSync(file)) return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'image/*' });
      return res.end(readFileSync(file));
    }
    const asset = assetFor(url.pathname);
    if (asset === 'phone.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(phoneHtml(readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8'), { extraHead: '<script src="/__sim/native.js"></script>\n    ' }));
    }
    if (asset === 'phone/background.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(phoneBackgroundHtml().replace('<script type="importmap">', '<script src="/__sim/native.js"></script>\n<script type="importmap">'));
    }
    const source = asset && (asset.startsWith('phone/') ? path.join(ROOT, 'android', 'web', asset) : path.join(ROOT, asset));
    if (!source || !existsSync(source) || !statSync(source).isFile()) return res.writeHead(404).end('Not found');
    res.writeHead(200, { 'content-type': MIME[path.extname(source)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(source));
  })
  .listen(port, '127.0.0.1', () => console.log(`Téléphone simulé : http://127.0.0.1:${port}/ (données : ${dataRoot})`));
