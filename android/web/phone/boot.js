// Android app: the page's way to the engine, which is Java (android/src/.../engine/) and works on its
// own threads. A request is handed over with Native.engineAsk() and returns at once; Android calls
// __engineAnswer(id) when the answer is ready, and it is fetched at /__answer (EngineHost.java).
import { language } from '/lib/i18n.js';

const page = Math.random().toString(36).slice(2, 10);
const waiting = new Map();
let asked = 0;

window.__engineAnswer = (id) => {
  waiting.get(id)?.();
  waiting.delete(id);
};

async function answer(id) {
  const res = await fetch(`/__answer?id=${id}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Réponse du moteur perdue (${res.status})`);
  const headers = { 'content-type': res.headers.get('x-type') ?? '' };
  const disposition = res.headers.get('x-disposition');
  if (disposition) headers['content-disposition'] = decodeURIComponent(disposition);
  return { status: Number(res.headers.get('x-status')), headers, body: new Uint8Array(await res.arrayBuffer()) };
}

/** What server.js would answer: { status, headers, body: Uint8Array }. */
function request(method, url, body) {
  return new Promise((resolve, reject) => {
    const id = `${page}-${++asked}`;
    waiting.set(id, () => answer(id).then(resolve, reject));
    window.Native.engineAsk(id, method, url, body === undefined ? null : JSON.stringify(body));
  });
}

window.Native.engineOpen(language());

// app.js knows from this promise, there before it runs, that it is in the Android app
window.__localReady = (async () => {
  const first = await request('GET', '/api/version'); // opens the database
  if (first.status !== 200) throw new Error(JSON.parse(new TextDecoder().decode(first.body)).error);
  return { request };
})();

window.__localReady.catch((err) => {
  // Shown instead of an empty screen, so a problem can be reported.
  const box = document.createElement('pre');
  box.style.cssText = 'white-space:pre-wrap;padding:16px;margin:16px;border-radius:12px;background:#3a1414;color:#ffd7d5;font:13px/1.4 monospace';
  box.textContent = `${language() === 'en' ? 'Statistique Réseaux could not start:' : 'Statistique Réseaux n’a pas pu démarrer :'}\n${err?.message || err}`;
  document.body.prepend(box);
});
