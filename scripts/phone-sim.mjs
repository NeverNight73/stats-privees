// Development tool: runs the standalone Android app in a normal browser, to test it without a
// phone. It plays the role of MainActivity.java and EngineHost.java: serves the app's files with the
// same address rules and gives the page window.Native. The engine is the app's own Java one
// (scripts/java/SimEngine.java), on the JDK of tools/.
// Usage: node scripts/phone-sim.mjs [port] [data folder]
//   POST /__background : one reading as when the app is closed, answers with the widgets' rows
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { phoneHtml, assetFor, MIME } from './phone-web.mjs';
import { VERSION } from '../public/lib/version.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.argv[2]) || 4399;
const enginePort = port + 100;
const dataRoot = path.resolve(process.argv[3] || path.join(ROOT, 'build', 'phone-sim'));
mkdirSync(dataRoot, { recursive: true });

const NATIVE_JS = `// Simulated window.Native (the Java bridge).
(function () {
  window.Native = {
    engineOpen: function (language) { fetch('/__language?l=' + language, { method: 'POST' }); },
    engineAsk: function (id, method, url, body) {
      fetch('/__ask?id=' + id + '&m=' + method + '&u=' + encodeURIComponent(url), { method: 'POST', body: body == null ? '' : body }).then(function () { window.__engineAnswer(id); });
    },
    saveFile: function (name, mime, b64) { fetch('/__save?name=' + encodeURIComponent(name), { method: 'POST', body: b64 }).then(function () { console.log('[sim] fichier enregistré : ' + name); }); },
    version: function () { return 0; },
    notificationsState: function () { return localStorage.getItem('sim:notifications') === 'on' ? 'on' : 'off'; },
    setNotifications: function (on) { localStorage.setItem('sim:notifications', on ? 'on' : 'off'); },
    askNotifications: function () { this.setNotifications(true); setTimeout(function () { if (window.__notificationsChanged) window.__notificationsChanged(); }, 0); },
    // backup folder: <data folder>/sauvegarde
    backupChoose: function () { if (window.__backupChosen) window.__backupChosen(); },
    updateWidgets: function () { window.__widgetUpdates = (window.__widgetUpdates || 0) + 1; },
    setWidgetTheme: function (json) { window.__widgetTheme = JSON.parse(json); },
    widgetSettings: function () { console.log('[sim] réglages des widgets'); }
  };
})();
`;

const bin = path.join(ROOT, 'tools', 'jdk17', 'bin');
const classes = path.join(ROOT, 'build', 'phone-sim-classes');
const engineDir = path.join(ROOT, 'android', 'src', 'fr', 'statsprivees', 'app', 'engine');
execFileSync(path.join(bin, 'javac'), ['-encoding', 'UTF-8', '-Xlint:-options', '-d', classes, ...readdirSync(engineDir).map((f) => path.join(engineDir, f)), path.join(ROOT, 'scripts', 'java', 'SimEngine.java')], { stdio: 'inherit' });
const engine = spawn(path.join(bin, 'java'), ['-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-cp', classes, 'SimEngine', String(enginePort), path.join(dataRoot, 'data'), path.join(dataRoot, 'sauvegarde'), VERSION], { stdio: ['pipe', 'pipe', 'inherit'] });
engine.on('exit', (code) => process.exit(code ?? 1));
await new Promise((ready) => engine.stdout.on('data', (d) => (process.stdout.write(d), ready())));

const answers = new Map();
const engineCall = (pathname, body) => fetch(`http://127.0.0.1:${enginePort}${pathname}`, { method: 'POST', body });

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const q = url.searchParams;
    if (url.pathname.startsWith('/__')) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks);
      if (url.pathname === '/__native.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(NATIVE_JS);
      if (url.pathname === '/__language') return res.end(await (await engineCall(`/language?l=${q.get('l')}`)).text());
      if (url.pathname === '/__background') return res.end(await (await engineCall('/background')).text());
      if (url.pathname === '/__ask') {
        const r = await engineCall(`/ask?m=${q.get('m')}&u=${encodeURIComponent(q.get('u'))}`, body);
        const headers = Object.fromEntries(['x-status', 'x-type', 'x-disposition'].filter((h) => r.headers.has(h)).map((h) => [h, r.headers.get(h)]));
        answers.set(q.get('id'), { headers, body: Buffer.from(await r.arrayBuffer()) });
        return res.end('ok');
      }
      if (url.pathname === '/__answer') {
        const a = answers.get(q.get('id'));
        answers.delete(q.get('id'));
        return a ? res.writeHead(200, a.headers).end(a.body) : res.writeHead(404).end();
      }
      if (url.pathname === '/__save') {
        const dir = path.join(dataRoot, 'downloads');
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, path.basename(q.get('name') || 'fichier')), Buffer.from(body.toString(), 'base64'));
        return res.end('ok');
      }
    }
    if (/^\/media\/[\w-]{1,140}\.img$/.test(url.pathname)) {
      const file = path.join(dataRoot, 'data', url.pathname);
      if (!existsSync(file)) return res.writeHead(404).end();
      return res.writeHead(200, { 'content-type': 'image/*' }).end(readFileSync(file));
    }
    const asset = assetFor(url.pathname);
    if (asset === 'phone.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(phoneHtml(readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8'), { extraHead: '<script src="/__native.js"></script>\n    ' }));
    }
    const source = asset && (asset.startsWith('phone/') ? path.join(ROOT, 'android', 'web', asset) : path.join(ROOT, asset));
    if (!source || !existsSync(source) || !statSync(source).isFile()) return res.writeHead(404).end('Not found');
    res.writeHead(200, { 'content-type': MIME[path.extname(source)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(source));
  })
  .listen(port, '127.0.0.1', () => console.log(`Téléphone simulé : http://127.0.0.1:${port}/ (données : ${dataRoot})`));
