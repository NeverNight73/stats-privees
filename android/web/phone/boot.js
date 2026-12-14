// Phone runtime: starts the same Statistique Réseaux engine as the PC (server.js and src/), inside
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

// automatic backups go to a folder picked in Android (BackupFolder.java)
const phoneBackup = {
  kind: 'android',
  folder: () => window.Native?.backupFolder?.() ?? '',
  write: async (text) => {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const error = window.Native.backupSave(btoa(binary));
    if (error) throw new Error(error);
  },
};

window.__localReady = (async () => {
  const [{ createApp }, { createNet }] = await Promise.all([import('/server.js'), import('/src/net.js')]);
  const app = await createApp({
    dataDir: '/data',
    net: createNet({ fetchImpl: nativeFetch, timeoutMs: 25000 }),
    lanInterfaces: () => [],
    system: phoneSystem,
    backupTarget: phoneBackup,
  });
  window.__statsApp = app;
  return createLocalApi(app.server.handler);
})();

window.__localReady.catch((err) => {
  // Shown instead of an empty screen, so a problem can be reported.
  const box = document.createElement('pre');
  box.style.cssText = 'white-space:pre-wrap;padding:16px;margin:16px;border-radius:12px;background:#3a1414;color:#ffd7d5;font:13px/1.4 monospace';
  box.textContent = `Statistique Réseaux n’a pas pu démarrer :\n${err?.stack || err}`;
  document.body.prepend(box);
});
