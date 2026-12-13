// Phone access over the home Wi-Fi: password (scrypt), signed session cookie, login rate limit.
// Stored in data/auth.json, never included in backups/exports.
import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes, scryptSync, timingSafeEqual, createHmac } from 'node:crypto';
import path from 'node:path';
import { UserError } from './util.js';

const SESSION_DAYS = 30;
export const COOKIE = 'sp_session';

const sign = (secret, data) => createHmac('sha256', secret).update(data).digest('base64url');

export async function createAuth(dataDir, { now = () => Date.now() } = {}) {
  const file = path.join(dataDir, 'auth.json');
  let state = { enabled: false, hash: null, salt: null, secret: null };
  try {
    const raw = JSON.parse(await readFile(file, 'utf8'));
    if (raw && typeof raw === 'object') state = { ...state, ...raw };
  } catch {
    /* no file yet */
  }
  const save = () => writeFile(file, JSON.stringify(state), 'utf8');
  const attempts = new Map();

  return {
    get enabled() {
      return Boolean(state.enabled && state.hash);
    },
    get hasPassword() {
      return Boolean(state.hash);
    },
    async setPassword(password) {
      if (typeof password !== 'string' || password.length < 8) throw new UserError('Le mot de passe doit faire au moins 8 caractères.');
      if (password.length > 200) throw new UserError('Mot de passe trop long.');
      const salt = randomBytes(16);
      state.salt = salt.toString('base64');
      state.hash = scryptSync(password, salt, 32).toString('base64');
      state.secret = randomBytes(32).toString('base64'); // new password = every phone signs in again
      await save();
    },
    async setEnabled(on) {
      if (on && !state.hash) throw new UserError('Choisis d’abord un mot de passe.');
      state.enabled = Boolean(on);
      await save();
    },
    verify(password) {
      if (!state.hash || typeof password !== 'string') return false;
      const got = scryptSync(password, Buffer.from(state.salt, 'base64'), 32);
      const want = Buffer.from(state.hash, 'base64');
      return got.length === want.length && timingSafeEqual(got, want);
    },
    /** At most 5 login attempts per minute and per address. */
    allowAttempt(ip) {
      const t = now();
      const a = attempts.get(ip);
      if (!a || t > a.resetAt) {
        if (attempts.size > 1000) for (const [k, v] of attempts) if (t > v.resetAt) attempts.delete(k); // bounded memory
        attempts.set(ip, { count: 1, resetAt: t + 60000 });
        return true;
      }
      a.count++;
      return a.count <= 5;
    },
    /** A successful sign-in clears the counter for that address. */
    resetAttempts(ip) {
      attempts.delete(ip);
    },
    issueToken() {
      const exp = now() + SESSION_DAYS * 86400000;
      const data = `v1.${exp}`;
      return { token: `${data}.${sign(state.secret, data)}`, maxAge: SESSION_DAYS * 86400 };
    },
    checkToken(token) {
      if (!state.secret || typeof token !== 'string') return false;
      const m = token.match(/^(v1\.(\d{10,16}))\.([\w-]{20,})$/);
      if (!m || Number(m[2]) < now()) return false;
      const want = Buffer.from(sign(state.secret, m[1]));
      const got = Buffer.from(m[3]);
      return got.length === want.length && timingSafeEqual(got, want);
    },
  };
}

/** Value of one cookie from the Cookie header. */
export function readCookie(header, name) {
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
