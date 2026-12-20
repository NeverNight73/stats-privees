// Statistique Réseaux — local server. Listens on 127.0.0.1; the home Wi-Fi address is opened only when
// phone access is switched on in Réglages, and then every request from it needs the password.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openStore, MAX_NOTES, NOTE_MAX_LEN, MAX_IDEAS, IDEA_MAX_LEN } from './src/store.js';
import { createUpdateChecker } from './src/update.js';
import { createBackup, folderTarget } from './src/backup.js';
import { VERSION } from './public/lib/version.js';
import { createNet } from './src/net.js';
import { createMedia } from './src/media.js';
import { createTracker } from './src/tracker.js';
import { untilQuiet } from './src/idle.js';
import { UserError } from './src/util.js';
import { createSystem } from './src/system.js';
import { createAuth, readCookie, COOKIE } from './src/auth.js';
import { diagnosticText } from './src/diagnostic.js';
import { createHealth, REFERENCE, BROKEN_AFTER } from './src/health.js';
import os from 'node:os';

/** Private IPv4 addresses of this PC on the local network (Wi-Fi / Ethernet). */
function defaultLanInterfaces() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address))
    .map((i) => i.address);
}
import { accountSummary, toCsv, engagementRate, viewsPerDay, delta, latestValues, weeklyReport, splitVideos, videoScores, DAY, HOUR } from './public/lib/metrics.js';
import { recentViewRate } from './src/alerts.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
/** Android app built by npm run build:apk, offered to phones on the home Wi-Fi. */
const APK_DIR = path.join(ROOT, 'apk');
const APK_FILES = {
  '/apk/StatsPrivees.apk': { file: 'StatsPrivees.apk', type: 'application/vnd.android.package-archive', download: 'StatsPrivees.apk' },
  '/apk/version.json': { file: 'version.json', type: 'application/json; charset=utf-8' },
};
const MAX_BODY = 50 * 1024 * 1024;
/** A backup holds the whole database: it must always be importable again (PC only). */
const MAX_BACKUP = 250 * 1024 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};
const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

function hostnameOf(hostHeader) {
  if (!hostHeader) return null;
  try {
    return new URL(`http://${hostHeader}`).hostname;
  } catch {
    return null;
  }
}

/** Blocks DNS-rebinding (foreign Host) and cross-site writes (foreign Origin). */
function isTrusted(req, lanHosts = new Set()) {
  const host = hostnameOf(req.headers.host);
  if (!LOCAL_HOSTNAMES.has(host) && !lanHosts.has(host)) return false;
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  const site = req.headers['sec-fetch-site'];
  if (site === 'cross-site' || site === 'same-site') return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    // Exact same origin only: another app on a different local port must not drive this one.
    return new URL(origin).host === String(req.headers.host).toLowerCase();
  } catch {
    return false;
  }
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
  res.end(body);
}

function json(res, status, data) {
  send(res, status, status === 204 ? '' : JSON.stringify(data), { 'content-type': 'application/json; charset=utf-8' });
}

async function readJson(req, maxBytes = MAX_BODY) {
  const type = req.headers['content-type'] ?? '';
  if (!type.includes('application/json')) throw new UserError('Content-Type application/json attendu.', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new UserError(`Fichier trop volumineux (${maxBytes / 1048576} Mo max).`, 413);
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new UserError('JSON invalide.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new UserError('Objet JSON attendu.');
  return data;
}

/** The fields of an idea present in the request. */
function parseIdea(body) {
  const out = {};
  if ('text' in body) {
    out.text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!out.text) throw new UserError('Écris l’idée.');
    if (out.text.length > IDEA_MAX_LEN) throw new UserError(`Idée trop longue (${IDEA_MAX_LEN} caractères max.).`);
  }
  if ('date' in body) {
    if (body.date && !(/^\d{4}-\d{2}-\d{2}$/.test(body.date) && !Number.isNaN(Date.parse(body.date)))) throw new UserError('Date invalide.');
    out.date = body.date || null;
  }
  if ('done' in body) out.done = body.done === true;
  return out;
}

function parseManualSnapshot(body) {
  const t = body.t ? new Date(body.t) : new Date();
  if (Number.isNaN(t.getTime())) throw new UserError('Date invalide.');
  if (t.getTime() > Date.now() + 86400000) throw new UserError('La date ne peut pas être dans le futur.');
  if (t.getTime() < Date.UTC(2005, 0, 1)) throw new UserError('Date trop ancienne.');
  const snap = { t: t.toISOString(), source: 'manual' };
  let any = false;
  const labels = { followers: 'abonnés', views: 'vues totales', likes: 'likes totaux', videos: 'vidéos', following: 'abonnements' };
  for (const f of Object.keys(labels)) {
    const v = body[f];
    if (v === undefined || v === null || v === '') {
      snap[f] = null;
      continue;
    }
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 1e13) throw new UserError(`Valeur invalide pour « ${labels[f]} » (nombre entier positif attendu).`);
    snap[f] = Math.round(n);
    any = true;
  }
  if (!any) throw new UserError('Renseigne au moins une valeur.');
  return snap;
}

export async function createApp({
  dataDir = path.join(ROOT, 'data'),
  net = createNet(),
  trackerOptions = {},
  autoSchedule = true,
  log = console,
  // STATS_EXE: the exe the user really has (one-file version: not in this unpacked folder).
  system = createSystem({ exePath: process.env.STATS_EXE || path.join(ROOT, 'StatsPrivees.exe') }),
  lanInterfaces = defaultLanInterfaces,
  onShutdown = () => {},
  backupTarget = null, // the phone app brings its own (a folder chosen in Android)
} = {}) {
  const store = await openStore(dataDir);
  const media = await createMedia(path.join(dataDir, 'media'), net);
  const health = createHealth({ store, net, log });
  const tracker = createTracker({ store, net, media, log, health, ...trackerOptions });
  const updates = createUpdateChecker({ net, current: VERSION, log });
  /** Newer release published on GitHub, or null; raises one alert per new version. */
  async function checkUpdate() {
    if (!store.settings.checkUpdates) return null;
    const found = await updates.check();
    if (found) {
      const added = store.addAlerts([{ key: `update:${found.version}`, type: 'update', accountId: null, title: `Mise à jour ${found.version} disponible`, body: 'Ouvre Statistique Réseaux pour la télécharger.' }]);
      if (added.length) {
        tracker.emit?.(added); // same route as the other alerts: notified
        await store.save();
      }
    }
    return found;
  }
  /** Another device's file brought changes in: drop the images of what it deleted. */
  async function onSynced({ accounts, watch }) {
    const keepFor = store.listAccounts().map((a) => `${a.id}_`);
    for (const id of accounts) await media.removeByPrefix(`${id}_`, { keepFor });
    for (const id of watch) await media.removeByPrefix(`watch_${id}`);
    tracker.reschedule();
  }
  const backup = await createBackup({ dataDir, store, target: backupTarget ?? folderTarget(dataDir), log, onSynced });
  const sync = () => backup.sync();
  let updateTimers = [];
  let backupTimers = [];
  if (autoSchedule) {
    const copy = () => backup.run().catch((err) => log.warn?.(err));
    backupTimers = [setTimeout(copy, 20000), setInterval(copy, 3600000)];
    // on the phone the exchange reads and writes files on the thread of the screen: not while a finger is on it
    const share = () => untilQuiet().then(() => sync()).catch((err) => log.warn?.(err));
    backupTimers.push(setTimeout(share, 3000), setInterval(share, 30000));
    backupTimers.forEach((t) => t.unref?.());
    tracker.schedule();
    health.start();
    const run = () => checkUpdate().catch((err) => log.warn?.(err));
    updateTimers = [setTimeout(run, 30000), setInterval(run, 6 * 3600000)];
    updateTimers.forEach((t) => t.unref?.());
  }
  const isLoopback = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

  // ---------- phone access over Wi-Fi (off by default) ----------
  const auth = await createAuth(dataDir);
  const lanServers = new Map(); // ip -> http.Server
  /** Request arrived on a Wi-Fi listener (not on 127.0.0.1): password required. */
  const viaLan = (req) => !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.localAddress);
  const mainPort = () => server.address()?.port ?? null;
  let lanTimer = null;
  /** Opens one listener per Wi-Fi/Ethernet address; re-run every minute to follow address changes. */
  async function startLan() {
    const port = mainPort();
    if (!port || !auth.enabled) return;
    const wanted = new Set(lanInterfaces());
    for (const [ip, s] of lanServers) {
      if (wanted.has(ip)) continue;
      lanServers.delete(ip); // address gone (new box, other network)
      s.close();
      s.closeAllConnections?.();
    }
    if (!lanTimer) {
      lanTimer = setInterval(() => startLan().catch((err) => log.warn?.(err)), 60000);
      lanTimer.unref?.();
    }
    for (const ip of wanted) {
      if (lanServers.has(ip)) continue;
      const s = http.createServer(onRequest);
      await new Promise((resolve) => {
        s.once('error', (err) => {
          log.warn?.(`[wifi] ${ip}:${port} : ${err.message}`);
          resolve();
        });
        s.listen(port, ip, () => {
          lanServers.set(ip, s);
          resolve();
        });
      });
    }
  }
  async function stopLan() {
    clearInterval(lanTimer);
    lanTimer = null;
    await Promise.all(
      [...lanServers.values()].map(
        (s) =>
          new Promise((r) => {
            s.close(() => r());
            s.closeAllConnections?.();
          }),
      ),
    );
    lanServers.clear();
  }
  const lanInfo = () => {
    const port = mainPort();
    return {
      enabled: auth.enabled,
      hasPassword: auth.hasPassword,
      addresses: lanInterfaces(),
      urls: [...lanServers.keys()].map((ip) => `http://${ip}:${port}`),
    };
  };

  // Summaries are recomputed from the whole history: ~40 ms for a few accounts, and every page asks for
  // them (twice with the sidebar). On the phone that time is taken from the screen, so keep them until the
  // data changes (`store.revision`) or a minute has passed (the gains depend on the clock).
  const summaries = new Map();
  const summarize = (a) => {
    const now = Date.now();
    let hit = summaries.get(a.id);
    if (!hit || hit.revision !== store.revision || hit.account !== a || now - hit.at > 60000) {
      hit = { revision: store.revision, account: a, at: now, summary: accountSummary(a, store.snapshots(a.id), store.videos(a.id)) };
      summaries.set(a.id, hit);
      if (summaries.size > 200) summaries.delete(summaries.keys().next().value);
    }
    return { ...a, refreshing: tracker.isRefreshing(a.id), summary: hit.summary };
  };

  /** A followed video without its full history, plus the figures the list needs. */
  function watchSummary(w) {
    const { history, ...rest } = w;
    const now = Date.now();
    const hourly = new Map();
    for (const h of history) if (h.views != null && now - Date.parse(h.t) <= 2 * DAY) hourly.set(Math.floor(Date.parse(h.t) / HOUR), h.views);
    const account = store.listAccounts().find((a) => a.platform === w.platform && String(a.key) === String(w.accountKey));
    return {
      ...rest,
      points: history.length,
      gain1h: delta(history, 'views', HOUR),
      gain24h: delta(history, 'views', DAY),
      rate: recentViewRate(w, now),
      spark: [...hourly.values()],
      accountId: account?.id ?? null,
      refreshing: tracker.isRefreshing(`video:${w.id}`),
    };
  }

  function requireAccount(id) {
    const a = store.getAccount(id);
    if (!a) throw new UserError('Compte inconnu.', 404);
    return a;
  }

  async function api(req, res, url) {
    let parts;
    try {
      parts = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent); // drop "api"
    } catch {
      throw new UserError('Adresse invalide.');
    }
    const m = req.method;
    const [r0, r1, r2, r3] = parts;

    if (r0 === 'accounts' && !r1) {
      if (m === 'GET') return json(res, 200, store.listAccounts().map(summarize));
      if (m === 'POST') {
        const body = await readJson(req);
        const acc = await tracker.addAccount(String(body.platform ?? ''), String(body.input ?? ''));
        return json(res, 201, summarize(acc));
      }
    }

    if (r0 === 'accounts' && r1) {
      if (!r2) {
        if (m === 'GET') {
          const a = requireAccount(r1);
          const watched = store.watchList().filter((w) => w.platform === a.platform).map((w) => w.ref.videoId);
          return json(res, 200, { account: summarize(a), snapshots: store.snapshots(a.id), videos: store.videos(a.id), watched });
        }
        if (m === 'DELETE') {
          requireAccount(r1);
          store.removeAccount(r1);
          await store.save();
          await media.removeByPrefix(`${r1}_`, { keepFor: store.listAccounts().map((a) => `${a.id}_`) });
          tracker.reschedule();
          return json(res, 204);
        }
      }
      if (r2 === 'group' && m === 'PUT') {
        const a = requireAccount(r1);
        const { group } = await readJson(req);
        if (group !== null && group !== 'mine' && group !== 'rival') throw new UserError('Groupe inconnu.');
        a.group = group;
        await store.save();
        return json(res, 200, summarize(a));
      }
      if (r2 === 'goal' && m === 'PUT') {
        const a = requireAccount(r1);
        const body = await readJson(req);
        if (body.target === null || body.target === '' || Number(body.target) === 0) {
          a.goal = null;
        } else {
          const target = Math.round(Number(body.target));
          if (!Number.isFinite(target) || target <= 0 || target > 1e10) throw new UserError('Objectif invalide : indique un nombre d’abonnés.');
          const current = latestValues(store.snapshots(a.id))?.followers ?? 0;
          if (target <= current) throw new UserError(`L’objectif doit dépasser le nombre actuel d’abonnés (${new Intl.NumberFormat('fr-FR').format(current)}).`);
          a.goal = { metric: 'followers', target, start: current, setAt: new Date().toISOString(), reachedAt: null };
        }
        await store.save();
        return json(res, 200, summarize(a));
      }
      if (r2 === 'post-goal' && m === 'PUT') {
        const a = requireAccount(r1);
        const { perWeek } = await readJson(req);
        if (!Number.isInteger(perWeek) || perWeek < 0 || perWeek > 50) throw new UserError('Indique un nombre de vidéos par semaine entre 0 et 50.');
        a.postGoal = { perWeek, at: new Date().toISOString() };
        await store.save();
        return json(res, 200, summarize(a));
      }
      if (r2 === 'notes' && !r3 && m === 'POST') {
        const a = requireAccount(r1);
        const body = await readJson(req);
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text) throw new UserError('Écris la note.');
        if (text.length > NOTE_MAX_LEN) throw new UserError(`Note trop longue (${NOTE_MAX_LEN} caractères max.).`);
        const t = new Date(body.t ?? Date.now());
        if (Number.isNaN(t.getTime())) throw new UserError('Date invalide.');
        if (t.getTime() > Date.now() + 2 * DAY) throw new UserError('La date ne peut pas être dans le futur.');
        if (t.getTime() < Date.UTC(2005, 0, 1)) throw new UserError('Date trop ancienne.');
        a.notes ??= [];
        if (a.notes.length >= MAX_NOTES) throw new UserError(`${MAX_NOTES} notes au maximum : supprime d’anciennes notes.`);
        const note = { id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, t: t.toISOString(), text };
        a.notes.push(note);
        a.notes.sort((x, y) => Date.parse(x.t) - Date.parse(y.t));
        await store.save();
        return json(res, 201, note);
      }
      if (r2 === 'notes' && r3 && m === 'DELETE') {
        const a = requireAccount(r1);
        if (!store.removeNote(a.id, r3)) throw new UserError('Note introuvable.', 404);
        await store.save();
        return json(res, 204);
      }
      if (r2 === 'refresh' && m === 'POST') {
        requireAccount(r1);
        const a = await tracker.refreshAccount(r1, { full: true });
        return a ? json(res, 200, summarize(a)) : json(res, 404, { error: 'Compte supprimé.' });
      }
      if (r2 === 'snapshots' && m === 'POST') {
        const a = requireAccount(r1);
        const snap = store.addSnapshot(a.id, parseManualSnapshot(await readJson(req)));
        await store.save();
        return json(res, 201, snap);
      }
      if (r2 === 'snapshots' && m === 'DELETE') {
        const a = requireAccount(r1);
        if (!store.removeSnapshot(a.id, url.searchParams.get('t') ?? '')) throw new UserError('Point introuvable.', 404);
        await store.save();
        return json(res, 204);
      }
      if (r2 === 'snapshots.csv' && m === 'GET') {
        const a = requireAccount(r1);
        const csv = toCsv(store.snapshots(a.id), [
          { label: 'date', get: (s) => s.t },
          { label: 'abonnes', get: (s) => s.followers },
          { label: 'abonnes_arrondi', get: (s) => (s.followersApprox ? 'oui' : 'non') },
          { label: 'vues_totales', get: (s) => s.views },
          { label: 'likes_totaux', get: (s) => s.likes },
          { label: 'videos', get: (s) => s.videos },
          { label: 'abonnements', get: (s) => s.following },
          { label: 'source', get: (s) => s.source },
        ]);
        return send(res, 200, csv, {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="${a.id}-historique.csv"`,
        });
      }
      if (r2 === 'videos.csv' && m === 'GET') {
        const a = requireAccount(r1);
        const all = store.videos(a.id);
        const { current } = splitVideos(a, all);
        const { scores } = videoScores(current, { platform: a.platform, targets: all });
        const csv = toCsv(all, [
          { label: 'publication', get: (v) => v.published },
          { label: 'titre', get: (v) => v.title },
          { label: 'lien', get: (v) => v.url },
          { label: 'short', get: (v) => (v.isShort ? 'oui' : 'non') },
          { label: 'vues', get: (v) => v.stats.views },
          { label: 'likes', get: (v) => v.stats.likes },
          { label: 'commentaires', get: (v) => v.stats.comments },
          { label: 'partages', get: (v) => v.stats.shares },
          { label: 'favoris', get: (v) => v.stats.saves },
          { label: 'engagement_pct', get: (v) => { const e = engagementRate(v.stats); return e == null ? null : (e * 100).toFixed(2).replace('.', ','); } },
          { label: 'vues_par_jour', get: (v) => { const x = viewsPerDay(v); return x == null ? null : Math.round(x); } },
          { label: 'score', get: (v) => { const s = scores.get(v.id)?.score; return s == null ? null : s.toFixed(2).replace('.', ','); } },
        ]);
        return send(res, 200, csv, {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="${a.id}-videos.csv"`,
        });
      }
    }

    if (r0 === 'health') {
      const info = () => ({ ...store.health, reference: REFERENCE, brokenAfter: BROKEN_AFTER, checking: health.checking });
      if (!r1 && m === 'GET') return json(res, 200, info());
      if (r1 === 'check' && m === 'POST') {
        await health.check({ force: true });
        return json(res, 200, info());
      }
    }
    if (r0 === 'refresh-all' && m === 'POST') {
      const already = tracker.status().refreshingAll;
      tracker.refreshAll({ full: true }).catch((err) => log.error?.(err));
      return json(res, 202, { started: !already });
    }
    if (r0 === 'status' && m === 'GET') {
      if (req.headers['x-stats-tray'] && !viaLan(req)) system.trayPing();
      return json(res, 200, tracker.status());
    }
    // Settings that only make sense from this PC (never from the phone).
    if (['lan', 'system', 'autostart', 'shutdown', 'import', 'backup'].includes(r0) && viaLan(req)) throw new UserError('Ce réglage se change uniquement depuis l’ordinateur.', 403);
    if (r0 === 'system' && m === 'GET') return json(res, 200, await system.info());
    if (r0 === 'version' && m === 'GET') return json(res, 200, { version: VERSION });
    // A text file the user can read and send when something goes wrong. PC or app itself only.
    if (r0 === 'diagnostic' && m === 'GET') {
      if (viaLan(req)) throw new UserError('Le diagnostic se crée depuis l’ordinateur.', 403);
      const log = await readFile(path.join(dataDir, 'app.log'), 'utf8').catch(() => '');
      const text = diagnosticText({
        version: VERSION,
        platform: process.platform,
        node: process.version,
        accounts: store.listAccounts(),
        watched: store.watchList().length,
        health: store.health,
        settings: store.settings,
        log: String(log),
      });
      return send(res, 200, text, {
        'content-type': 'text/plain; charset=utf-8',
        'content-disposition': `attachment; filename="stats-privees-diagnostic-${new Date().toISOString().slice(0, 10)}.txt"`,
      });
    }
    if (r0 === 'autostart' && m === 'POST') {
      const body = await readJson(req);
      return json(res, 200, await system.setAutostart(body.enabled === true));
    }
    // Clean stop requested by the tray app ("Quitter"): pending readings are written first.
    if (r0 === 'shutdown' && m === 'POST') {
      if (!isLoopback(req)) throw new UserError('Réservé à cet ordinateur.', 403);
      json(res, 202, { stopping: true });
      setTimeout(onShutdown, 50);
      return;
    }
    if (r0 === 'settings') {
      if (m === 'GET') return json(res, 200, store.settings);
      if (m === 'PUT') {
        const patch = await readJson(req);
        // Shortening the history deletes data: from the PC only, like the import.
        if ('keepDays' in patch && viaLan(req)) throw new UserError('Ce réglage se change uniquement depuis l’ordinateur.', 403);
        const s = store.updateSettings(patch);
        await store.save();
        tracker.reschedule();
        return json(res, 200, s);
      }
    }
    if (r0 === 'login' && m === 'POST') {
      if (!auth.allowAttempt(req.socket.remoteAddress)) throw new UserError('Trop de tentatives : réessaie dans une minute.', 429);
      const { password } = await readJson(req);
      if (!auth.enabled || !auth.verify(password)) throw new UserError('Mot de passe incorrect.', 401);
      auth.resetAttempts(req.socket.remoteAddress);
      const { token, maxAge } = auth.issueToken();
      return send(res, 200, '{"ok":true}', {
        'content-type': 'application/json; charset=utf-8',
        'set-cookie': `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`,
      });
    }
    if (r0 === 'logout' && m === 'POST') {
      return send(res, 200, '{"ok":true}', { 'content-type': 'application/json; charset=utf-8', 'set-cookie': `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
    }
    if (r0 === 'lan') {
      // networks: the Windows type of each network (a "Public" home network blocks the phone).
      if (m === 'GET') return json(res, 200, { ...lanInfo(), networks: (await system.networks?.()) ?? [] });
      if (m === 'POST') {
        const body = await readJson(req);
        if (body.password) await auth.setPassword(String(body.password));
        if (typeof body.enabled === 'boolean') await auth.setEnabled(body.enabled);
        if (auth.enabled) await startLan();
        else await stopLan();
        return json(res, 200, lanInfo());
      }
    }
    if (r0 === 'report' && m === 'GET') {
      const items = store.listAccounts().map((account) => ({ account, snaps: store.snapshots(account.id), videos: store.videos(account.id) }));
      return json(res, 200, weeklyReport(items));
    }
    if (r0 === 'videos') {
      if (!r1 && m === 'GET') return json(res, 200, store.watchList().map(watchSummary));
      if (!r1 && m === 'POST') {
        const body = await readJson(req);
        return json(res, 201, watchSummary(await tracker.addVideo(String(body.input ?? ''))));
      }
      const w = r1 ? store.getWatch(r1) : null;
      if (!w) throw new UserError('Vidéo inconnue.', 404);
      if (!r2 && m === 'GET') return json(res, 200, { ...watchSummary(w), history: w.history });
      if (!r2 && m === 'DELETE') {
        store.removeWatch(w.id);
        await store.save();
        await media.removeByPrefix(`watch_${w.id}`);
        tracker.reschedule();
        return json(res, 204);
      }
      if (r2 === 'refresh' && m === 'POST') {
        const v = await tracker.refreshVideo(w.id);
        return v ? json(res, 200, watchSummary(v)) : json(res, 404, { error: 'Vidéo supprimée.' });
      }
      if (r2 === 'history.csv' && m === 'GET') {
        const csv = toCsv(w.history, [
          { label: 'date', get: (h) => h.t },
          { label: 'vues', get: (h) => h.views },
          { label: 'likes', get: (h) => h.likes },
          { label: 'commentaires', get: (h) => h.comments },
          { label: 'partages', get: (h) => h.shares },
          { label: 'favoris', get: (h) => h.saves },
        ]);
        return send(res, 200, csv, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="video-${w.id}.csv"` });
      }
    }
    if (r0 === 'update' && m === 'GET') return json(res, 200, { current: VERSION, update: await checkUpdate() });
    if (r0 === 'ideas') {
      if (!r1 && m === 'GET') return json(res, 200, store.ideas());
      if (!r1 && m === 'POST') {
        const idea = parseIdea(await readJson(req));
        if (!idea.text) throw new UserError('Écris l’idée.');
        if (store.ideas().length >= MAX_IDEAS) throw new UserError(`${MAX_IDEAS} idées au maximum : supprimes-en d’anciennes.`);
        const made = store.addIdea({ date: null, ...idea, id: `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` });
        await store.save();
        return json(res, 201, made);
      }
      if (r1 && m === 'PUT') {
        const made = store.updateIdea(r1, parseIdea(await readJson(req)));
        if (!made) throw new UserError('Idée introuvable.', 404);
        await store.save();
        return json(res, 200, made);
      }
      if (r1 && m === 'DELETE') {
        if (!store.removeIdea(r1)) throw new UserError('Idée introuvable.', 404);
        await store.save();
        return json(res, 204);
      }
    }
    if (r0 === 'alerts' && !r1 && m === 'GET') {
      const after = Number(url.searchParams.get('after')) || 0;
      const items = store
        .alerts()
        .filter((a) => a.id > after)
        .slice(-100)
        .reverse()
        .map((a) => ({ ...a, accountName: store.getAccount(a.accountId)?.name ?? null }));
      return json(res, 200, { unread: store.unreadAlerts(), lastId: store.lastAlertId(), items });
    }
    if (r0 === 'alerts' && r1 === 'read' && m === 'POST') {
      const n = store.markAlertsRead();
      if (n) await store.save();
      return json(res, 200, { marked: n });
    }
    if (r0 === 'backup') {
      if (m === 'PUT') {
        const patch = await readJson(req);
        await backup.update(patch);
        if (patch.sync === true) await sync();
      } else if (m === 'POST') {
        await backup.run({ force: true });
        await sync();
      }
      if (['GET', 'PUT', 'POST'].includes(m)) return json(res, 200, await backup.status());
    }
    if (r0 === 'export' && m === 'GET') {
      const stamp = new Date().toISOString().slice(0, 10);
      return send(res, 200, JSON.stringify(store.exportData()), {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="stats-privees-${stamp}.json"`,
      });
    }
    if (r0 === 'import' && m === 'POST') {
      const body = await readJson(req, MAX_BACKUP);
      if (!body.data || typeof body.data !== 'object') throw new UserError('Fichier de sauvegarde invalide.');
      const mode = body.mode === 'replace' ? 'replace' : 'merge';
      const r = store.importData(body.data, mode);
      await store.save();
      tracker.reschedule();
      return json(res, 200, { ...r, mode, total: store.listAccounts().length });
    }
    throw new UserError('Route inconnue.', 404);
  }

  async function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    let rel;
    try {
      rel = decodeURIComponent(url.pathname);
    } catch {
      return send(res, 400, 'Bad request');
    }
    if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Forbidden');
    try {
      const buf = await readFile(file);
      return send(res, 200, req.method === 'HEAD' ? '' : buf, {
        'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        'content-security-policy':
          "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
        'referrer-policy': 'no-referrer',
      });
    } catch {
      return send(res, 404, 'Not found', { 'content-type': 'text/plain; charset=utf-8' });
    }
  }

  // The Android app is public on the Wi-Fi: a phone downloads it before it can sign in.
  const PUBLIC_WHEN_SIGNED_OUT = new Set(['/login.html', '/login.js', '/style.css', '/favicon.svg', '/lib/i18n.js', '/lib/i18n-en.js', '/lib/i18n-server.js', ...Object.keys(APK_FILES)]);
  async function handle(req, res) {
    if (!isTrusted(req, new Set(lanServers.keys()))) return send(res, 403, 'Forbidden', { 'content-type': 'text/plain' });
    const url = new URL(req.url, 'http://localhost');
    // From the phone: password first (the PC itself never needs one).
    if (viaLan(req)) {
      if (!auth.enabled) return send(res, 403, 'Accès Wi-Fi désactivé', { 'content-type': 'text/plain; charset=utf-8' });
      const signedIn = auth.checkToken(readCookie(req.headers.cookie, COOKIE));
      const open = PUBLIC_WHEN_SIGNED_OUT.has(url.pathname) || (url.pathname === '/api/login' && req.method === 'POST');
      if (!signedIn && !open) {
        if (url.pathname.startsWith('/api/')) return json(res, 401, { error: 'Connexion requise.' });
        return send(res, 302, '', { location: '/login.html' });
      }
    }
    if (url.pathname.startsWith('/api/')) return api(req, res, url);
    const apk = APK_FILES[url.pathname];
    if (apk) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      const body = await readFile(path.join(APK_DIR, apk.file)).catch(() => null);
      if (!body) return send(res, 404, 'L’app Android n’a pas encore été construite (npm run build:apk).', { 'content-type': 'text/plain; charset=utf-8' });
      return send(res, 200, req.method === 'HEAD' ? '' : body, {
        'content-type': apk.type,
        'content-length': String(body.length),
        ...(apk.download ? { 'content-disposition': `attachment; filename="${apk.download}"` } : {}),
      });
    }
    if (url.pathname.startsWith('/media/')) {
      const img = await media.read(url.pathname.slice('/media/'.length));
      if (!img) return send(res, 404, 'Not found');
      return send(res, 200, img.buf, { 'content-type': img.type, 'cache-control': 'private, max-age=3600' });
    }
    return serveStatic(req, res, url);
  }

  function onRequest(req, res) {
    handle(req, res).catch((err) => {
      const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
      if (status === 500) log.error?.(err);
      if (!res.headersSent) json(res, status, { error: status === 500 ? 'Erreur interne du serveur.' : err.message });
      else res.end();
    });
  }
  const server = http.createServer(onRequest);

  return {
    server,
    dataDir,
    store,
    tracker,
    health,
    /** Exchange with the other devices through the shared folder, when switched on. */
    sync,
    /** Call once the main server listens: re-opens Wi-Fi access if it was on. */
    startLan,
    close() {
      tracker.stop();
      health.stop();
      updateTimers.forEach(clearTimeout);
      backupTimers.forEach(clearTimeout);
      const lanClosed = stopLan();
      return new Promise((resolve) => {
        // Write readings still waiting in memory, then stop.
        server.close(() => Promise.all([lanClosed, store.flush()]).then(resolve, resolve));
        // Browser keep-alive connections would otherwise hold the process open.
        server.closeIdleConnections?.();
        setTimeout(() => server.closeAllConnections?.(), 1500).unref();
      });
    },
  };
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
/**
 * Command opening Statistique Réseaux in its own window (same as StatsPrivees.exe): Edge or Chrome in
 * "app" mode (no tabs, no address bar) with a profile of its own. null when neither is installed.
 * @param {{ env?: object, exists?: (p: string) => boolean }} [o]
 */
export function appWindowCommand(url, port, { env = process.env, exists } = {}) {
  const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const pf = env.ProgramFiles || 'C:\\Program Files';
  const local = env.LOCALAPPDATA || '';
  const browser = [
    `${pf86}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${pf}\\Microsoft\\Edge\\Application\\msedge.exe`,
    local && `${local}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${pf}\\Google\\Chrome\\Application\\chrome.exe`,
    `${pf86}\\Google\\Chrome\\Application\\chrome.exe`,
    local && `${local}\\Google\\Chrome\\Application\\chrome.exe`,
  ].find((p) => p && exists(p));
  const home = env.STATS_HOME || (local && `${local}\\StatsPrivees`);
  if (!browser || !home) return null;
  const profile = `${home}\\fenetre-${port}`;
  return [browser, [`--app=${url}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-background-mode', '--window-size=1280,860']];
}

/** Open the dashboard in its own window, or else the default browser (start.bat via --open). */
async function openBrowser(url) {
  const { spawn } = await import('node:child_process');
  const { existsSync } = await import('node:fs');
  const port = Number(new URL(url).port) || 4321;
  const [cmd, args] =
    (process.platform === 'win32' && appWindowCommand(url, port, { exists: existsSync })) ||
    (process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]);
  try {
    // spawn reports a missing command through an 'error' event: unhandled, it would crash the server.
    spawn(cmd, args, { stdio: 'ignore', detached: true })
      .on('error', () => console.log(`Ouvre ${url} dans ton navigateur.`))
      .unref();
  } catch {
    // no browser available: the URL is printed anyway
  }
}

if (isMain) {
  const port = Number(process.env.PORT) || 4321;
  const url = `http://127.0.0.1:${port}`;
  const wantsOpen = process.argv.includes('--open');
  // eslint-disable-next-line no-use-before-define -- `stop` is defined below, called later.
  const app = await createApp({ dataDir: process.env.DATA_DIR || undefined, onShutdown: () => stop() });
  app.server.on('error', async (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Le port ${port} est déjà utilisé : Statistique Réseaux tourne sans doute déjà → ${url}`);
      if (wantsOpen) await openBrowser(url);
    } else console.error(err);
    app.tracker.stop();
    process.exitCode = 1;
  });
  app.server.listen(port, '127.0.0.1', () => {
    app.startLan().catch((err) => console.error(err));
    console.log(`Statistique Réseaux : ${url}`);
    console.log(`Données : ${app.dataDir} (local uniquement). Ctrl+C pour arrêter.`);
    if (wantsOpen) openBrowser(url);
  });
  const stop = () => {
    setTimeout(() => process.exit(0), 3000).unref(); // never hang on Ctrl+C
    app.close().then(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
