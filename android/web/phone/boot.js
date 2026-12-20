// Phone runtime: starts the same Statistique Réseaux engine as the PC (server.js and src/), inside
// the Android app. No PC, no network server: the page talks to the engine through local.js,
// pages are read through the app (net.js), data lives in the app's own files (shims/fs-*.js).
import './buffer.js';
import { nativeFetch } from './net.js';
import { createLocalApi, jsonOf } from './local.js';
import { createBackgroundRefresh } from './background.js';

// opened by RefreshJob, without a screen (phone/background.html)
const hidden = location.pathname === '/phone/background.html';

window.__STATS_PHONE = true;

const phoneSystem = {
  info: async () => ({ windows: false, exe: false, autostart: false, tray: false }),
  setAutostart: async () => {
    throw Object.assign(new Error('Disponible uniquement sous Windows.'), { status: 400 });
  },
  trayPing() {},
  networks: async () => [],
};

// automatic backups and sync go to a folder picked in Android (BackupFolder.java)
function base64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
const phoneBackup = {
  kind: 'android',
  folder: () => window.Native?.backupFolder?.() ?? '',
  write: async (text) => {
    const error = window.Native.backupSave(base64(text));
    if (error) throw new Error(error);
  },
  writeFile: async (name, text) => {
    const error = window.Native.backupWrite(name, base64(text));
    if (error) throw new Error(error);
  },
  list: async () => JSON.parse(window.Native?.backupList?.() || '[]'),
  // { file name: "size:date" } in one query, so that a file nobody touched is not downloaded again
  stamps: async () => {
    const json = window.Native?.backupStamps?.();
    return json ? JSON.parse(json) : null;
  },
  read: async (name) => {
    const base64 = window.Native?.backupRead?.(name);
    if (base64 == null) return null;
    return new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
  },
};

// every newly raised alert becomes an Android notification (Android drops it while they are off)
async function notifyAlerts(app) {
  if (!app.tracker.onAlerts || !window.Native?.notify) return;
  const { translateAlert } = await import('/public/lib/i18n-server.js');
  app.tracker.onAlerts((alerts) => {
    for (const alert of alerts) {
      const { title, body } = translateAlert(alert);
      window.Native.notify(alert.key, title, body);
    }
  });
}

window.__localReady = (async () => {
  const [{ createApp }, { createNet }] = await Promise.all([import('/server.js'), import('/src/net.js')]);
  const app = await createApp({
    dataDir: '/data',
    net: createNet({ fetchImpl: nativeFetch, timeoutMs: 25000 }),
    lanInterfaces: () => [],
    system: phoneSystem,
    backupTarget: phoneBackup,
    autoSchedule: !hidden, // hidden: one reading, then the page is closed
  });
  window.__statsApp = app;
  await notifyAlerts(app);
  const local = createLocalApi(app.server.handler);
  const { widgetRows } = await import('/public/lib/widget.js');
  window.__backgroundRefresh = createBackgroundRefresh({
    app,
    accounts: async () => jsonOf(await local.request('GET', '/api/accounts')),
    widgetRows,
    native: window.Native,
  });
  if (hidden) window.__backgroundRefresh();
  // Android may kill a hidden app: write the pending readings when leaving it
  else document.addEventListener('visibilitychange', () => document.hidden && app.store.flush().catch((err) => console.warn(err)));
  return local;
})();

window.__localReady.catch((err) => {
  if (hidden) return window.Native?.backgroundDone?.();
  // Shown instead of an empty screen, so a problem can be reported.
  const box = document.createElement('pre');
  box.style.cssText = 'white-space:pre-wrap;padding:16px;margin:16px;border-radius:12px;background:#3a1414;color:#ffd7d5;font:13px/1.4 monospace';
  box.textContent = `Statistique Réseaux n’a pas pu démarrer :\n${err?.stack || err}`;
  // Same language as the app; French if even that module cannot be loaded.
  import('/lib/i18n.js')
    .then(({ language }) => {
      if (language() === 'en') box.textContent = `Statistique Réseaux could not start:\n${err?.stack || err}`;
    })
    .catch(() => {});
  document.body.prepend(box);
});
