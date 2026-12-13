// Phone runtime: starts the same Stats Privées engine as the PC (server.js and src/), inside
// the Android app. No PC, no network server: the page talks to the engine through local.js,
// pages are read through the app (net.js), data lives in the app's own files (shims/fs-*.js).
import './buffer.js';
import { nativeFetch } from './net.js';
import { createLocalApi } from './local.js';

window.__STATS_PHONE = true;

const phoneSystem = {
  info: async () => ({ windows: false, exe: false, autostart: false, tray: false }),
  setAutostart: async () => {
    throw Object.assign(new Error('Disponible uniquement sous Windows.'), { status: 400 });
  },
  trayPing() {},
  networks: async () => [],
};

window.__localReady = (async () => {
  const [{ createApp }, { createNet }] = await Promise.all([import('/server.js'), import('/src/net.js')]);
  const app = await createApp({
    dataDir: '/data',
    net: createNet({ fetchImpl: nativeFetch, timeoutMs: 25000 }),
    lanInterfaces: () => [],
    system: phoneSystem,
  });
  window.__statsApp = app;
  return createLocalApi(app.server.handler);
})();

window.__localReady.catch((err) => {
  // Shown instead of an empty screen, so a problem can be reported.
  const box = document.createElement('pre');
  box.style.cssText = 'white-space:pre-wrap;padding:16px;margin:16px;border-radius:12px;background:#3a1414;color:#ffd7d5;font:13px/1.4 monospace';
  box.textContent = `Stats Privées n’a pas pu démarrer :\n${err?.stack || err}`;
  document.body.prepend(box);
});
