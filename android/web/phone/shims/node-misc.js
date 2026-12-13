// Phone shims for the Node modules the PC-only features import (Wi-Fi access, Windows tray,
// start with Windows). Those features are never used in the app; these stand-ins only let
// server.js load. Each export says clearly when something is called that cannot work here.
import '../buffer.js';

const unavailable = (what) => () => {
  throw Object.assign(new Error(`${what} : non disponible sur le téléphone.`), { status: 400 });
};

// node:http — the app has no network server: createServer only keeps the request handler.
export const http = {
  createServer(handler) {
    return {
      handler,
      listen(...args) {
        args.find((a) => typeof a === 'function')?.();
        return this;
      },
      address: () => ({ port: 0, address: '127.0.0.1' }),
      close(cb) {
        cb?.();
        return this;
      },
      closeIdleConnections() {},
      closeAllConnections() {},
      once() {
        return this;
      },
      on() {
        return this;
      },
    };
  },
};

// node:os — no Wi-Fi sharing from the phone.
export const os = { networkInterfaces: () => ({}), tmpdir: () => '/tmp', platform: () => 'android' };

// node:url — the engine's own address (https://statsprivees.app/server.js) as a path.
export const fileURLToPath = (u) => decodeURIComponent(new URL(String(u)).pathname);
export const pathToFileURL = (p) => new URL(`file://${encodeURI(String(p))}`);

// node:crypto — random bytes work; the password functions belong to the PC's Wi-Fi access.
export const randomBytes = (n) => Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(n)));
export const scryptSync = unavailable('Mot de passe Wi-Fi');
export const timingSafeEqual = unavailable('Mot de passe Wi-Fi');
export const createHmac = unavailable('Mot de passe Wi-Fi');

// node:child_process — no Windows commands on a phone.
export function execFile(cmd, args, opts, cb) {
  const done = typeof opts === 'function' ? opts : cb;
  setTimeout(() => done?.(new Error(`${cmd} : non disponible sur le téléphone.`), '', ''), 0);
}

// node:fs (sync) — only existsSync is used (is StatsPrivees.exe here?).
export const existsSync = (p) => (window.Native?.fsStat(String(p)) ?? null) !== null;
