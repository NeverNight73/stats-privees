// Standalone Android app: the page's way to the engine (android/web/phone/boot.js) and what goes into
// the APK. The Java engine itself: test/java-engine.test.js. The whole app was also checked in a real
// browser with scripts/phone-sim.mjs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { phoneHtml, assetFor, webFiles } from '../scripts/phone-web.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const JAVA = path.join(ROOT, 'android', 'src', 'fr', 'statsprivees', 'app');

/** boot.js in a fake page. `engine(method, url, body)` answers { status, type, disposition, body } or throws. */
async function boot(engine, { lang = 'fr', order = (fn) => setTimeout(fn, 0) } = {}) {
  const source = (await readFile(path.join(ROOT, 'android', 'web', 'phone', 'boot.js'), 'utf8')).replace(/^import .*$/m, `const language = () => '${lang}';`);
  const answers = new Map();
  const log = { opened: [], asked: [], shown: [] };
  const window = {
    Native: {
      engineOpen: (l) => log.opened.push(l),
      engineAsk: (id, method, url, body) => {
        assert.match(id, /^[a-z0-9-]{1,40}$/, 'as EngineHost.java accepts it');
        log.asked.push([method, url, body]);
        order(() => {
          answers.set(id, engine(method, url, body));
          window.__engineAnswer(id);
        });
      },
    },
  };
  const fetch = async (address) => {
    const id = new URL(address, 'https://statsprivees.app').searchParams.get('id');
    const a = answers.get(id);
    answers.delete(id);
    if (!a) return new Response('Introuvable', { status: 404 });
    const headers = { 'x-status': String(a.status) };
    if (a.type) headers['x-type'] = a.type;
    if (a.disposition) headers['x-disposition'] = encodeURIComponent(a.disposition);
    return new Response(a.body, { status: 200, headers });
  };
  const document = { createElement: () => ({ style: {} }), body: { prepend: (box) => log.shown.push(box.textContent) } };
  vm.runInNewContext(source, { window, fetch, document, Map, Promise, Math, Uint8Array, TextDecoder, JSON, Number, Error, decodeURIComponent });
  return { window, log };
}
const json = (r) => JSON.parse(new TextDecoder().decode(r.body));
const version = { status: 200, type: 'application/json', body: '{"version":"1"}' };

describe('page and Java engine', () => {
  test('answers come back with their status, headers and bytes, each to its own request', async () => {
    let n = 0;
    const { window, log } = await boot(
      (m, url) => (url === '/api/version' ? version : url === '/api/x.csv' ? { status: 200, type: 'text/csv', disposition: 'attachment; filename="Éléa.csv"', body: 'é' } : { status: 404, type: 'application/json', body: '{"error":"Compte inconnu."}' }),
      { order: (fn) => setTimeout(fn, ++n === 2 ? 20 : 0) }, // the first of the two answers last
    );
    const local = await window.__localReady;
    const [bad, csv] = await Promise.all([local.request('GET', '/api/accounts/x'), local.request('GET', '/api/x.csv')]);
    assert.equal(bad.status, 404);
    assert.equal(json(bad).error, 'Compte inconnu.');
    assert.equal(csv.headers['content-disposition'], 'attachment; filename="Éléa.csv"');
    assert.equal(csv.headers['content-type'], 'text/csv');
    assert.deepEqual([...csv.body], [0xc3, 0xa9]);
    assert.deepEqual(log.opened, ['fr']);
  });

  test('a body is sent as JSON text, none as null (undefined would arrive as "undefined" in Java)', async () => {
    const { window, log } = await boot(() => version);
    const local = await window.__localReady;
    await local.request('POST', '/api/ideas', { text: 'é' });
    await local.request('GET', '/api/ideas');
    assert.deepEqual(log.asked.slice(1), [['POST', '/api/ideas', '{"text":"é"}'], ['GET', '/api/ideas', null]]);
  });

  test('a database that cannot be opened is shown, in the language of the page', async () => {
    for (const [lang, text] of [['fr', /n’a pas pu démarrer :\ndisque occupé/], ['en', /could not start:\ndisque occupé/]]) {
      const { window, log } = await boot(() => ({ status: 500, type: 'application/json', body: '{"error":"disque occupé"}' }), { lang });
      await assert.rejects(window.__localReady, /disque occupé/);
      assert.match(log.shown[0], text);
    }
  });

  test('page, simulator and Android agree on the names they share', async () => {
    const host = await readFile(path.join(JAVA, 'EngineHost.java'), 'utf8');
    const main = await readFile(path.join(JAVA, 'MainActivity.java'), 'utf8');
    const used = new Set();
    for (const f of [path.join(ROOT, 'public', 'app.js'), path.join(ROOT, 'android', 'web', 'phone', 'boot.js')]) for (const m of (await readFile(f, 'utf8')).matchAll(/window\.Native\??\.(\w+)/g)) used.add(m[1]);
    assert.ok(used.size >= 8, [...used].join());
    for (const name of used) assert.match(host + main, new RegExp(`@JavascriptInterface\\s+public \\w+ ${name}\\(`), name);
    for (const name of ['/__answer', 'x-status', 'x-type', 'x-disposition']) assert.ok(host.includes(`"${name}"`), name);
    assert.ok(main.includes('__engineAnswer'));
  });

  test('no engine work on the thread of the screen', async () => {
    // the only ways in are LocalEngine's, which hand everything over to their own threads
    for (const f of (await readdir(JAVA)).filter((n) => n.endsWith('.java') && !['LocalEngine.java', 'BackupFolder.java'].includes(n))) {
      assert.doesNotMatch(await readFile(path.join(JAVA, f), 'utf8'), /import fr\.statsprivees\.app\.engine/, f);
    }
  });
});

describe('what goes into the APK', () => {
  test('start page: boot.js before app.js', async () => {
    const html = phoneHtml(await readFile(path.join(ROOT, 'public', 'index.html'), 'utf8'));
    const at = html.indexOf('/phone/boot.js');
    assert.ok(at > 0 && at < html.indexOf('src="/app.js"'), 'order: boot, app');
    assert.match(html, /Sur ce téléphone/);
    assert.throws(() => phoneHtml('<html></html>'), /introuvable/);
  });

  test('addresses map to the app files; nothing outside', () => {
    assert.equal(assetFor('/'), 'phone.html');
    assert.equal(assetFor('/app.js'), 'public/app.js');
    assert.equal(assetFor('/lib/metrics.js'), 'public/lib/metrics.js');
    assert.equal(assetFor('/phone/boot.js'), 'phone/boot.js');
    assert.equal(assetFor('/../data/db.json'), null);
    assert.equal(assetFor('/%2e%2e/secret'), null);
  });

  test('the APK carries the screens and boot.js, not the PC engine or its tools', () => {
    const files = webFiles(ROOT);
    const dests = new Set(files.map(([, d]) => d));
    for (const f of ['public/app.js', 'public/index.html', 'public/lib/metrics.js', 'public/lib/version.js', 'phone/boot.js']) assert.ok(dests.has(f), f);
    assert.ok(files.every(([f]) => existsSync(f)));
    assert.ok([...dests].every((d) => /^(public|phone)\//.test(d)), 'no engine, data, tools, tests or signing key');
  });
});
