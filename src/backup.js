// Automatic backup into a folder the user chose (for instance one that syncs to the phone).
// Two backup files only: the last one and the one before it. With sync switched on, each device also
// writes its own stats-privees-sync-<device>.json there and merges the others'. Nothing else is touched.
import { readFile, writeFile, rename, mkdir, stat, readdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { UserError } from './util.js';
import { VERSION } from '../public/lib/version.js';
import { DELETED_MS } from './store.js';

export const BACKUP_NAME = 'stats-privees-auto.json';
export const PREVIOUS_NAME = 'stats-privees-auto-precedente.json';
export const BACKUP_MODES = ['off', 'daily', 'weekly'];
const PERIOD = { daily: 24 * 3600000, weekly: 7 * 24 * 3600000 };
const SLACK = 2 * 3600000; // checked hourly: do not slip to the next day
export const SYNC_NAME = /^stats-privees-sync-[^\\/]*\.json$/;
const MAX_SYNC_FILE = 250 * 1024 * 1024;

async function digest(text) {
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const exists = (p) => stat(p).catch(() => null);

/** A folder of this computer: where the backup is written on the PC. */
export function folderTarget(dataDir, { env = process.env } = {}) {
  return {
    kind: 'folder',
    suggestions() {
      const roots = [env.OneDrive, env.USERPROFILE && path.join(env.USERPROFILE, 'Documents')].filter(Boolean);
      return roots.map((root) => path.join(root, 'Statistique Réseaux sauvegardes'));
    },
    /** Check a typed path; creates at most the last folder. Returns the clean path. */
    async prepare(value) {
      const typed = String(value ?? '').trim().replace(/^"|"$/g, '');
      if (!typed) return '';
      if (!path.isAbsolute(typed) || /^[\\/]{2}/.test(typed)) throw new UserError('Indique un dossier complet de cet ordinateur, par exemple C:\\Users\\moi\\Documents\\Sauvegardes.');
      const dir = path.resolve(typed);
      const inside = path.relative(path.resolve(dataDir), dir);
      if (!inside || (!inside.startsWith('..') && !path.isAbsolute(inside))) throw new UserError('Choisis un dossier en dehors du dossier « data » de l’app.');
      const found = await exists(dir);
      if (found && !found.isDirectory()) throw new UserError('Ce chemin est un fichier, pas un dossier.');
      if (!found) {
        if (!(await exists(path.dirname(dir)))) throw new UserError('Ce dossier n’existe pas.');
        await mkdir(dir);
      }
      return dir;
    },
    folder: (config) => config.dir,
    async write(text, config) {
      if (!config.dir || !(await exists(config.dir))) throw new Error('Le dossier de sauvegarde est introuvable.');
      const current = path.join(config.dir, BACKUP_NAME);
      const previous = path.join(config.dir, PREVIOUS_NAME);
      const tmp = `${current}.tmp`;
      await writeFile(tmp, text, 'utf8'); // if this fails, the two good files have not moved
      const had = await exists(current);
      if (had) await rename(current, previous);
      try {
        await rename(tmp, current);
      } catch (err) {
        if (had) await rename(previous, current).catch(() => {});
        throw err;
      }
    },
    async list(config) {
      return readdir(config.dir);
    },
    /** Text of a sync file, or null when it cannot be read now. */
    async read(name, config) {
      if (!SYNC_NAME.test(name)) return null;
      const file = path.join(config.dir, name);
      const found = await exists(file);
      if (!found || found.size > MAX_SYNC_FILE) return null;
      return readFile(file, 'utf8').catch(() => null);
    },
    async writeFile(name, text, config) {
      const file = path.join(config.dir, name);
      await writeFile(`${file}.tmp`, text, 'utf8');
      await rename(`${file}.tmp`, file);
    },
  };
}

export async function createBackup({ dataDir, store, target, log = console, now = () => Date.now(), onSynced = async () => {} }) {
  const file = path.join(dataDir, 'backup.json');
  let config = { mode: 'off', dir: '', at: null, count: 0, error: null };
  // device: names this one's sync file; hashes: the files already merged; ownHash: what ours holds
  const share = { sync: false, device: '', hashes: {}, ownHash: '', lastImportAt: null, added: 0, syncError: null };
  try {
    const saved = JSON.parse(await readFile(file, 'utf8'));
    if (BACKUP_MODES.includes(saved.mode)) config.mode = saved.mode;
    if (typeof saved.dir === 'string') config.dir = saved.dir;
    if (Number.isFinite(saved.at)) config.at = saved.at;
    if (Number.isFinite(saved.count)) config.count = saved.count;
    if (typeof saved.error === 'string') config.error = saved.error;
    share.sync = saved.sync === true;
    if (/^[a-f0-9]{16}$/.test(saved.device)) share.device = saved.device;
    if (saved.hashes && typeof saved.hashes === 'object') share.hashes = { ...saved.hashes };
    if (typeof saved.ownHash === 'string') share.ownHash = saved.ownHash;
    if (Number.isFinite(saved.lastImportAt)) share.lastImportAt = saved.lastImportAt;
    if (Number.isFinite(saved.added)) share.added = saved.added;
    if (typeof saved.syncError === 'string') share.syncError = saved.syncError;
  } catch {
    /* no settings yet */
  }
  // One write at a time: the backup and the sync share this file.
  let persisting = Promise.resolve();
  const persist = () => (persisting = persisting.then(() => writeFile(file, JSON.stringify({ ...config, ...share }), 'utf8')).catch((err) => log.warn?.(err)));
  let syncedRevision = null;
  /**
   * Other devices' files already merged, by "size and date" (target.stamps): a file that still has the
   * same stamp is not read again. On the phone reading one means a transfer through Android's file
   * access on the thread of the screen, every 30 s. Kept in memory: the first exchange reads them.
   */
  const seen = new Map();
  /** Another folder: nothing there has been read or written yet. */
  function forgetFolder() {
    seen.clear();
    Object.assign(share, { hashes: {}, ownHash: '', lastImportAt: null, added: 0, syncError: null });
    syncedRevision = null;
  }

  const status = async () => ({
    kind: target.kind,
    mode: config.mode,
    folder: (await target.folder(config)) || '',
    at: config.at,
    error: config.error,
    suggestions: target.suggestions?.() ?? [],
    sync: { enabled: share.sync, lastImportAt: share.lastImportAt, added: share.added, error: share.syncError },
  });

  async function update(patch) {
    if (patch.sync !== undefined) {
      share.sync = patch.sync === true;
      if (share.sync) share.device ||= randomBytes(8).toString('hex');
      else share.syncError = null;
      syncedRevision = null;
    }
    if (patch.mode !== undefined) {
      if (!BACKUP_MODES.includes(patch.mode)) throw new UserError('Fréquence inconnue.');
      config.mode = patch.mode;
    }
    // another folder picked on the phone: the next copy is due now
    if (patch.reset) {
      config = { ...config, at: null, count: 0, error: null };
      forgetFolder();
    }
    if (patch.dir !== undefined && target.prepare) {
      const dir = await target.prepare(patch.dir);
      if (dir !== config.dir) {
        config = { ...config, dir, at: null, count: 0, error: null };
        forgetFolder();
      }
    }
    await persist();
  }

  let running = null;
  /** Write a backup when one is due; `force` = the "now" button, which also accepts a shrunk list. */
  async function write(force) {
    if (!force) {
      if (config.mode === 'off') return false;
      if (config.at && now() - config.at < PERIOD[config.mode] - SLACK) return false;
    }
    const data = store.exportData();
    const count = data.accounts?.length ?? 0;
    try {
      if (!(await target.folder(config))) throw new Error('Choisis d’abord un dossier.');
      if (!count) throw new Error('Aucun compte à sauvegarder.');
      // Half the accounts gone since last time may be an accident: keep the good copies.
      if (!force && count < config.count / 2) throw new Error(`Le nombre de comptes a fortement baissé (${config.count} → ${count}) : sauvegarde en pause. « Sauvegarder maintenant » la reprend.`);
      await target.write(JSON.stringify(data), config);
      config = { ...config, at: now(), count, error: null };
    } catch (err) {
      config.error = err.message;
    }
    await persist();
    return !config.error;
  }
  /** One write at a time. */
  function run({ force = false } = {}) {
    // the button must not get the result of a background copy that did not force
    if (force && running) return running.then(() => run({ force }));
    running ??= write(force).finally(() => (running = null));
    return running;
  }

  const UNAVAILABLE = 'La synchronisation n’est pas disponible sur cet appareil.';
  const UNREADABLE = 'Un fichier de synchronisation de l’autre appareil est illisible (trop gros ?).';
  /** Sync files that could not be read, and in how many exchanges in a row (a copy under way is not an error). */
  const unreadable = new Map();
  /** Merge the other devices' files, then write ours if something changed. Theirs are never written. */
  async function exchange() {
    let added = 0;
    let imported = false;
    let copied = false;
    const removed = { accounts: [], watch: [] };
    const before = JSON.stringify(share); // exchanges are frequent: write the settings file only when something changed
    try {
      if (!(await target.folder(config))) throw new Error('Choisis d’abord un dossier.');
      if (!target.list || !target.read) throw new Error(UNAVAILABLE);
      share.device ||= randomBytes(8).toString('hex');
      const own = `stats-privees-sync-${share.device}.json`;
      // one query gives the names and their stamps; without stamps (the PC) every file is read
      const stamps = target.stamps ? await target.stamps(config) : null;
      const names = stamps ? Object.keys(stamps) : await target.list(config);
      for (const known of [...unreadable.keys()]) if (!names.includes(known)) unreadable.delete(known);
      for (const name of [...seen.keys()]) if (!names.includes(name)) seen.delete(name);
      for (const name of names) {
        if (name === own || !SYNC_NAME.test(name)) continue;
        const stamp = typeof stamps?.[name] === 'string' && stamps[name] ? `${VERSION}|${stamps[name]}` : null;
        if (stamp && seen.get(name) === stamp) continue;
        try {
          const text = await target.read(name, config);
          if (typeof text !== 'string') {
            unreadable.set(name, (unreadable.get(name) ?? 0) + 1);
            continue;
          }
          unreadable.delete(name);
          const hash = await digest(`${VERSION}\n${text}`); // read again after an update of the app
          if (share.hashes[name] === hash) {
            if (stamp) seen.set(name, stamp);
            continue;
          }
          const data = JSON.parse(text); // half downloaded: throws, tried again next time
          if (!data || !Array.isArray(data.accounts)) continue;
          // A device that has not written for longer than deletions are remembered: what it still holds
          // could bring back accounts deleted since (the record of the deletion is gone).
          const writtenAt = Date.parse(data.sync?.at);
          if (Number.isFinite(writtenAt) && now() - writtenAt > DELETED_MS) {
            share.hashes[name] = hash;
            if (stamp) seen.set(name, stamp);
            continue;
          }
          if (!copied && store.wouldRemove(data)) {
            // another device deleted accounts: keep what this one had, in case it was a mistake
            await writeFile(path.join(dataDir, 'db.avant-sync.json'), JSON.stringify(store.exportData()), 'utf8');
            copied = true;
          }
          const result = store.mergeSync(data);
          if (result.added) {
            added += result.added;
            removed.accounts.push(...result.removed.accounts);
            removed.watch.push(...result.removed.watch);
            await store.save();
          }
          share.hashes[name] = hash;
          if (stamp) seen.set(name, stamp);
          imported = true;
        } catch (err) {
          log.warn?.(`[sync] ${name} : ${err.message}`);
        }
      }
      if (imported) Object.assign(share, { lastImportAt: now(), added });
      if (added) await onSynced(removed);

      const revision = store.revision;
      const missing = !names.includes(own);
      if (revision !== syncedRevision || missing) {
        if (!target.writeFile) throw new Error(UNAVAILABLE);
        const data = store.syncData();
        const text = JSON.stringify(data); // once: it is long, and on the phone it is slow
        const hash = await digest(text);
        if (hash !== share.ownHash || missing) {
          const sync = JSON.stringify({ device: share.device, at: new Date(now()).toISOString() });
          await target.writeFile(own, `${text.slice(0, -1)},"sync":${sync}}`, config);
          share.ownHash = hash;
        }
        syncedRevision = revision;
      }
      share.syncError = [...unreadable.values()].some((n) => n >= 3) ? UNREADABLE : null;
    } catch (err) {
      share.syncError = err.message;
    }
    if (JSON.stringify(share) !== before) await persist();
    return { added, error: share.syncError };
  }
  let exchanging = null;
  /** One exchange at a time; does nothing while sync is off. */
  function sync() {
    if (!share.sync) return Promise.resolve({ added: 0, error: null });
    exchanging ??= exchange().finally(() => (exchanging = null));
    return exchanging;
  }

  return { status, update, run, sync };
}
