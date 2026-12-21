// The Java engine of the Android app (android/src/fr/statsprivees/app/engine/) must answer exactly like
// the JavaScript one: same requests on the same database at the same time, same bytes back.
// Needs the JDK of tools/ (npm run build:apk installs it); skipped where there is none (GitHub CI).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server.js';
import { createLocalApi } from './phone-local.js';
import { FetchError } from '../src/net.js';
import { JPEG, silentLog, ttEmbedHtml, ttId, ttProfileHtml, ttVideoHtml, ytAboutHtml, ytRss } from './helpers.js';
import { VERSION } from '../public/lib/version.js';
import { createBackgroundRefresh } from './phone-background.js';
import { widgetDays, widgetRows } from './widget-rows.js';
import { translateAlert } from '../public/lib/i18n-server.js';
import { setLanguage } from '../public/lib/i18n.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BIN = path.join(ROOT, 'tools', 'jdk17', 'bin');
const exe = process.platform === 'win32' ? '.exe' : '';
const JAVAC = path.join(BIN, `javac${exe}`);
const JAVA = path.join(BIN, `java${exe}`);
const HAS_JDK = existsSync(JAVAC);
const ENGINE = path.join(ROOT, 'android', 'src', 'fr', 'statsprivees', 'app', 'engine');

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);
const DAY = 86400000;
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

/** Same numbers on every run, so that a difference can be looked at again. */
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A database with what a real one holds, odd old values included (the engines clean them on load). */
function fakeDb(seed) {
  const rnd = random(seed);
  const int = (n) => Math.floor(rnd() * n);
  const db = { version: 1, accounts: [], snapshots: {}, videos: {}, watch: [], alerts: [], ideas: [], deleted: [], seen: [], settings: { autoRefreshHours: 6, keepDays: 0, recapHour: 20 }, meta: { lastAutoRun: null, alertSeq: 0 } };
  const platforms = ['youtube', 'tiktok', 'twitch', 'bluesky', 'mastodon', 'telegram'];
  for (let i = 0; i < 7; i++) {
    const platform = platforms[i % platforms.length];
    const id = `${platform}-acc${i}`;
    const followersOnly = !['youtube', 'tiktok'].includes(platform);
    db.accounts.push({
      id, platform, key: `acc${i}`, ref: { kind: 'handle', value: `acc${i}` }, name: `Compte ${i} « test »`, handle: `@acc${i}`, url: `https://example.com/${i}`,
      avatar: i % 2 ? `${id}_avatar.img` : null, meta: { country: i % 3 ? 'FR' : null, joined: '2020-01-01', description: 'Bio;avec "guillemets"', verified: i === 0 },
      addedAt: iso(NOW - 200 * DAY), lastRefresh: iso(NOW - int(5) * HOUR), lastError: i === 3 ? { message: 'Page illisible', at: iso(NOW - HOUR) } : null,
      group: ['mine', 'rival', null, 'bad'][i % 4],
      goal: i === 1 ? { metric: 'followers', target: 999999, start: 1000, setAt: iso(NOW - 30 * DAY) } : null,
      notes: i === 0 ? [{ id: 'n1', t: iso(NOW - 10 * DAY), text: 'collab' }, { id: 'n2', t: 'pas une date', text: 'x' }] : [],
      postGoal: i === 0 ? { perWeek: 3, at: iso(NOW - 5 * DAY) } : null,
      ...(platform === 'twitch' ? { live: { online: true, at: iso(NOW - HOUR), since: iso(NOW - 3 * HOUR), viewers: 120, title: 'Live', category: 'Jeux' } } : {}),
    });
    let followers = 1000 + int(100000);
    const snaps = [];
    for (let t = NOW - 120 * DAY; t <= NOW; t += (2 + int(30)) * HOUR) {
      followers += int(400) - 120;
      snaps.push({ t: iso(t), followers, views: followersOnly ? null : followers * 30 + int(1000), likes: followersOnly ? null : followers * 4, videos: 10 + Math.floor((t - NOW + 120 * DAY) / (7 * DAY)), following: int(300), followersApprox: platform === 'youtube', source: rnd() < 0.05 ? 'manual' : 'auto' });
    }
    snaps.push({ t: 'mauvaise date', followers: 1 }); // dropped on load
    snaps.push({ t: iso(NOW - 3 * DAY), followers: '12 000', views: '', likes: 5.6 }); // strings and decimals
    db.snapshots[id] = snaps;
    const videos = [];
    if (!followersOnly) {
      for (let v = 0; v < 25; v++) {
        const published = NOW - int(100) * DAY - int(24) * HOUR;
        const views = int(500000);
        const history = [];
        for (let t = published + HOUR; t < NOW && history.length < 40; t += (6 + int(48)) * HOUR) history.push({ t: iso(t), views: Math.round(views * ((t - published) / (NOW - published))), likes: int(1000), comments: int(50), shares: null, saves: int(10) });
        videos.push({ id: `v${i}_${v}`, title: v === 3 ? '=HYPERLINK("x")' : `Vidéo ${v} #tag${v % 4} #fun`, url: `https://example.com/v/${v}`, isShort: v % 3 === 0, published: iso(published), duration: v % 3 === 0 ? 30 : 600 + int(900), thumb: null, stats: { views, likes: int(20000), comments: int(900), shares: platform === 'tiktok' ? int(500) : null, saves: platform === 'tiktok' ? int(300) : null }, history, updatedAt: iso(NOW - HOUR) });
      }
    }
    db.videos[id] = videos;
  }
  for (let w = 0; w < 3; w++) {
    const history = [];
    for (let t = NOW - 3 * DAY; t <= NOW; t += (1 + int(4)) * HOUR) history.push({ t: iso(t), views: 1000 + history.length * int(500), likes: int(100), comments: int(10), shares: null, saves: null });
    db.watch.push({ id: `youtube-watch${w}abc`, platform: 'youtube', ref: { platform: 'youtube', videoId: `watch${w}abc`, user: null, short: false }, url: `https://youtube.com/watch?v=watch${w}abc`, title: `Suivie ${w}`, author: 'Quelqu’un', accountKey: w === 0 ? 'acc0' : 'autre', published: iso(NOW - 4 * DAY), duration: 300, isShort: false, thumb: null, addedAt: iso(NOW - 4 * DAY), lastRefresh: iso(NOW - HOUR), lastError: null, stats: { views: 5000, likes: 100, comments: 10, shares: null, saves: null }, history });
  }
  for (let a = 1; a <= 12; a++) db.alerts.push({ id: a, key: `milestone:x:${a}`, type: a % 5 ? 'milestone' : 'viral', accountId: db.accounts[a % 7].id, videoId: null, title: `Alerte ${a}`, body: 'Texte', at: iso(NOW - (13 - a) * HOUR), read: a < 6 });
  db.meta.alertSeq = 12;
  db.ideas = [{ id: 'i1', text: 'Une idée', date: '2026-12-24', done: false }, { id: 'i2', text: '  ', date: null }, { id: 'i3', text: 'Faite', date: 'pas une date', done: true }];
  return db;
}

/** Every route of the first step, the ones that change data included, in an order where they depend on each other. */
function requests(db) {
  const acc = db.accounts.map((a) => a.id);
  const enc = encodeURIComponent;
  const someSnap = db.snapshots[acc[0]][10].t;
  return [
    { method: 'GET', url: '/api/version' },
    { method: 'GET', url: '/api/accounts' },
    ...acc.map((id) => ({ method: 'GET', url: `/api/accounts/${enc(id)}` })),
    { method: 'GET', url: '/api/accounts/inconnu' },
    { method: 'GET', url: '/api/report' },
    { method: 'GET', url: '/api/videos' },
    { method: 'GET', url: `/api/videos/${db.watch[0].id}` },
    { method: 'GET', url: '/api/videos/inconnue' },
    { method: 'GET', url: '/api/ideas' },
    { method: 'GET', url: '/api/alerts' },
    { method: 'GET', url: '/api/alerts?after=8' },
    { method: 'GET', url: '/api/settings' },
    { method: 'GET', url: `/api/accounts/${acc[0]}/snapshots.csv` },
    { method: 'GET', url: `/api/accounts/${acc[1]}/videos.csv` },
    { method: 'GET', url: `/api/videos/${db.watch[1].id}/history.csv` },
    { method: 'PUT', url: `/api/accounts/${acc[2]}/group`, body: { group: 'mine' } },
    { method: 'PUT', url: `/api/accounts/${acc[2]}/group`, body: { group: 'ami' } },
    { method: 'PUT', url: `/api/accounts/${acc[0]}/goal`, body: { target: 5 } },
    { method: 'PUT', url: `/api/accounts/${acc[0]}/goal`, body: { target: 900000 } },
    { method: 'PUT', url: `/api/accounts/${acc[1]}/goal`, body: { target: '' } },
    { method: 'PUT', url: `/api/accounts/${acc[0]}/post-goal`, body: { perWeek: 4 } },
    { method: 'PUT', url: `/api/accounts/${acc[0]}/post-goal`, body: { perWeek: 2.5 } },
    { method: 'POST', url: `/api/accounts/${acc[0]}/notes`, body: { text: '  Sponsorisée  ', t: iso(NOW - 2 * DAY) } },
    { method: 'POST', url: `/api/accounts/${acc[0]}/notes`, body: { text: '' } },
    { method: 'DELETE', url: `/api/accounts/${acc[0]}/notes/n1` },
    { method: 'DELETE', url: `/api/accounts/${acc[0]}/notes/n1` },
    { method: 'POST', url: `/api/accounts/${acc[1]}/snapshots`, body: { followers: '4567', views: 12.6, t: iso(NOW - 6 * HOUR) } },
    { method: 'POST', url: `/api/accounts/${acc[1]}/snapshots`, body: { followers: -3 } },
    { method: 'POST', url: `/api/accounts/${acc[1]}/snapshots`, body: {} },
    { method: 'DELETE', url: `/api/accounts/${acc[0]}/snapshots?t=${enc(someSnap)}` },
    { method: 'DELETE', url: `/api/accounts/${acc[0]}/snapshots?t=nope` },
    { method: 'POST', url: '/api/ideas', body: { text: 'Nouvelle idée', date: '2026-12-31' } },
    { method: 'POST', url: '/api/ideas', body: { text: 'x', date: '31/12/2026' } },
    { method: 'PUT', url: '/api/ideas/i1', body: { done: true } },
    { method: 'PUT', url: '/api/ideas/zzz', body: { done: true } },
    { method: 'DELETE', url: '/api/ideas/i3' },
    { method: 'POST', url: '/api/alerts/read' },
    { method: 'POST', url: '/api/alerts/read' },
    { method: 'PUT', url: '/api/settings', body: { autoRefreshHours: 0.001, recapHour: 21, alerts: { viral: false } } },
    { method: 'DELETE', url: `/api/videos/${db.watch[2].id}` },
    { method: 'DELETE', url: `/api/accounts/${acc[5]}` },
    { method: 'GET', url: '/api/accounts' },
    { method: 'GET', url: '/api/export' },
    { method: 'POST', url: '/api/import', body: { mode: 'merge', data: fakeDb(99) } },
    { method: 'POST', url: '/api/import', body: { data: 'pas un objet' } },
    { method: 'GET', url: '/api/accounts' },
    { method: 'GET', url: '/api/report' },
    { method: 'POST', url: '/api/import', body: { mode: 'replace', data: fakeDb(7) } },
    { method: 'GET', url: '/api/accounts' },
    { method: 'GET', url: '/api/route-inconnue' },
  ];
}

let compiled = null;
function compile() {
  if (compiled) return compiled;
  const out = path.join(os.tmpdir(), `sp-java-${process.pid}`);
  const sources = readdirSync(ENGINE).filter((f) => f.endsWith('.java')).map((f) => path.join(ENGINE, f));
  execFileSync(JAVAC, ['-encoding', 'UTF-8', '--release', '8', '-Xlint:-options', '-nowarn', '-d', out, ...sources, path.join(ROOT, 'test', 'java', 'EngineCheck.java')], { stdio: 'pipe' });
  compiled = out;
  return out;
}

/**
 * Fake web shared by both engines: `table` = [[address prefix, { text } | { base64 } | { error, status }, final address]],
 * first match wins, unknown address = 404. Each step of a scenario may replace it (`net`).
 */
function tableNet() {
  const net = { table: [], calls: [] };
  const answer = (kind) => async (url, { headers = {} } = {}) => {
    net.calls.push(`${kind} ${url} ${JSON.stringify(headers)}`);
    const row = net.table.find(([prefix]) => url.startsWith(prefix));
    if (!row) throw new FetchError('Page introuvable (404)', { status: 404, url });
    const [, r, finalUrl] = row;
    if (r.error) throw new FetchError(r.error, { status: r.status, url });
    return { body: r.base64 ? Buffer.from(r.base64, 'base64') : r.text, url: finalUrl ?? url, status: 200, contentType: '' };
  };
  return Object.assign(net, { text: answer('text'), buffer: answer('buffer') });
}

/** Backup folder in memory, like BackupFolder.java. A file named "sans-date" has no stamp. */
function tableFolder() {
  const f = { name: '', files: {}, versions: {}, refuses: false, unreadable: [], reads: [] };
  const put = (name, text) => {
    f.files[name] = text;
    f.versions[name] = (f.versions[name] ?? 0) + 1;
  };
  const writeFile = async (name, text) => {
    if (f.refuses) throw new Error('Écriture impossible dans ce dossier.');
    put(name, text);
  };
  return Object.assign(f, {
    put,
    target: {
      kind: 'android',
      folder: () => f.name,
      write: async (text) => {
        if (f.files['stats-privees-auto.json']) put('stats-privees-auto-precedente.json', f.files['stats-privees-auto.json']);
        await writeFile('stats-privees-auto.json', text);
      },
      writeFile,
      list: async () => Object.keys(f.files),
      stamps: async () => Object.fromEntries(Object.entries(f.files).map(([name, text]) => [name, name.includes('sans-date') ? null : `${f.versions[name]}:${text.length}`])),
      read: async (name) => {
        f.reads.push(name);
        return f.unreadable.includes(name) ? null : f.files[name] ?? null;
      },
    },
  });
}

/** What Api.java answers for the system. */
const phoneSystem = {
  info: async () => ({ windows: false, exe: false, autostart: false, tray: false }),
  setAutostart: async () => {
    throw Object.assign(new Error('Disponible uniquement sous Windows.'), { status: 400 });
  },
  trayPing() {},
  networks: async () => [],
};

/** What Android would show, in both languages. */
function notification(alert) {
  const out = [alert.key ?? null];
  for (const lang of ['fr', 'en']) {
    setLanguage(lang);
    const { title, body } = translateAlert(alert);
    out.push(title, body);
  }
  setLanguage('fr');
  return out;
}

async function runJs(dir, list) {
  // same clock and same "random" note ids as the Java side
  mock.timers.enable({ apis: ['Date'], now: NOW });
  const random = Math.random;
  Math.random = () => 0.5;
  try {
    const net = tableNet();
    const folder = tableFolder();
    const app = await createApp({ dataDir: dir, net, autoSchedule: false, log: silentLog, lanInterfaces: () => [], system: phoneSystem, backupTarget: folder.target, trackerOptions: { betweenAccountsMs: 0, tiktokDelayMs: 0 } });
    const local = createLocalApi(app.server.listeners('request')[0]);
    const out = [];
    const notified = [];
    app.tracker.onAlerts((alerts) => notified.push(...alerts.map(notification)));
    let widget = null;
    const background = createBackgroundRefresh({ app, accounts: async () => JSON.parse(new TextDecoder().decode((await local.request('GET', '/api/accounts')).body)), widgetRows: (list) => widgetRows(list, (a) => widgetDays(app.store.snapshots(a.id), Date.now())), native: { setWidget: (json) => (widget = json) } });
    for (const r of list) {
      if (r.at) mock.timers.setTime(r.at);
      if (r.net) net.table = r.net;
      net.calls = [];
      for (const k of ['refuses', 'unreadable']) if (k in r) folder[k] = r[k];
      if ('folder' in r) folder.name = r.folder;
      for (const [name, text] of Object.entries(r.files ?? {})) {
        if (text === null) delete folder.files[name];
        else folder.put(name, text);
      }
      folder.reads = [];
      notified.length = 0;
      widget = null;
      if (r.translate) {
        out.push(r.translate.map(notification));
        continue;
      }
      if (r.background) await background();
      if (r.sync) await app.sync();
      if (r.backup) await app.backup.run();
      const around = () => ({ calls: net.calls.sort(), folder: { ...folder.files }, reads: folder.reads, notified: [...notified] });
      if (!r.url) {
        out.push({ widget, ...around() });
        continue;
      }
      const a = await local.request(r.method, r.url, r.body);
      while (app.tracker.status().refreshingAll) await new Promise((done) => setTimeout(done, 5));
      out.push({ status: a.status, type: a.headers['content-type'] ?? null, disposition: a.headers['content-disposition'] ?? null, body: new TextDecoder('utf-8', { ignoreBOM: true }).decode(a.body), ...around() }); // keep the BOM of the CSV files
    }
    await app.close?.();
    return out;
  } finally {
    Math.random = random;
    mock.timers.reset();
  }
}

function runJava(dir, list, tmp) {
  const file = path.join(tmp, 'requests.json');
  return writeFile(file, JSON.stringify(list)).then(() => {
    const text = execFileSync(JAVA, ['-Duser.timezone=Europe/Paris', '-cp', compile(), 'EngineCheck', dir, file, String(NOW), VERSION, process.platform, process.version], { maxBuffer: 256 * 1024 * 1024 }).toString('utf8');
    return JSON.parse(text);
  });
}

async function compare(db, list, backup = null) {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'sp-javacmp-'));
  const jsDir = path.join(tmp, 'js');
  const javaDir = path.join(tmp, 'java');
  for (const d of [jsDir, javaDir]) {
    await mkdir(d, { recursive: true });
    await writeFile(path.join(d, 'db.json'), JSON.stringify(db));
    if (backup) await writeFile(path.join(d, 'backup.json'), JSON.stringify(backup));
  }
  const js = await runJs(jsDir, list);
  const java = await runJava(javaDir, list, tmp);
  assert.equal(java.length, js.length);
  for (let i = 0; i < list.length; i++) assert.deepEqual(java[i], js[i], `étape ${i} : ${JSON.stringify(list[i]).slice(0, 200)}`);
  if (backup) for (const f of ['backup.json', 'db.avant-sync.json']) {
    const [java, js] = await Promise.all([javaDir, jsDir].map((d) => readFile(path.join(d, f), 'utf8').catch(() => null)));
    assert.equal(java, js, f);
  }
  assert.equal(await readFile(path.join(javaDir, 'db.json'), 'utf8'), await readFile(path.join(jsDir, 'db.json'), 'utf8'), 'db.json écrit');
  const images = (d) => readdirSync(path.join(d, 'media')).sort().map((f) => [f, readFileSync(path.join(d, 'media', f)).toString('base64')]);
  assert.deepEqual(images(javaDir), images(jsDir), 'images gardées');
  return { js, images: images(jsDir), files: readdirSync(jsDir) };
}

for (const seed of [1, 2, 3]) {
  test(`le moteur Java répond comme le moteur JavaScript (base fictive ${seed})`, { skip: !HAS_JDK && 'pas de JDK dans tools/' }, async () => {
    const db = fakeDb(seed);
    await compare(db, requests(db));
  });
}

// ---------- readings of the networks ----------

const image = (n) => ({ base64: Buffer.concat([JPEG, Buffer.from([n])]).toString('base64') });
const text = (t) => ({ text: t });
const TT = [ttId(Math.floor((NOW - 2 * DAY) / 1000), 5n), ttId(Math.floor((NOW - 9 * DAY) / 1000), 6n)];

/** What the six sites answer on day `d`: the counters grow, an image changes, a live starts. */
function web(d, over = []) {
  const videos = [
    { id: 'aaaaaaaaaaa', title: `Titre ${d < 2 ? 'un' : 'changé'} &amp; « suite » 🎬`, published: iso(NOW - 2 * DAY), views: 900 + d * 9000, likes: 50 + d },
    { id: 'bbbbbbbbbbb', title: 'Un short #fun', short: true, published: iso(NOW - 20 * DAY), views: 40000 + d, likes: 900 },
  ];
  const watch = `<script>var ytInitialPlayerResponse = ${JSON.stringify({
    videoDetails: { videoId: 'abcdefghijk', title: 'Vidéo suivie', author: 'Ma Chaîne', channelId: 'UCabcdefghijklmnopqrstuv', viewCount: String(900 + d * 700), lengthSeconds: '42' },
    microformat: { playerMicroformatRenderer: { publishDate: '2026-12-18T10:00:00-08:00' } },
    playabilityStatus: { status: 'OK' },
  })};</script><script>var ytInitialData = {"x":"like this video along with ${90 + d} other people","p":{"title":{"runs":[{"text":"Comments"}]},"contextualInfo":{"runs":[{"text":"1.2K"}]}},"isShortsEligible":true};</script>`;
  return [
    ...over,
    ['https://www.youtube.com/@MaChaine', text(ytAboutHtml({ subs: `${(9.9 + d * 0.2).toFixed(1)}K subscribers`, views: `${1234567 + d * 5000} views` }))],
    ['https://www.youtube.com/channel/', text(ytAboutHtml({ subs: `${(9.9 + d * 0.2).toFixed(1)}K subscribers`, views: `${1234567 + d * 5000} views` }))],
    ['https://www.youtube.com/@YouTube', text(ytAboutHtml({ handle: 'YouTube', title: 'YouTube', subs: '45M subscribers' }))],
    ['https://www.youtube.com/feeds/videos.xml', text(ytRss(videos))],
    ['https://www.youtube.com/watch?v=abcdefghijk', text(watch)],
    [`https://www.tiktok.com/@moncompte/video/${TT[0]}`, text(ttVideoHtml({ id: TT[0], views: 5000 + d * 60000, likes: 400 + d }))],
    [`https://www.tiktok.com/@moncompte/video/${TT[1]}`, text('<html>page illisible</html>')],
    ['https://www.tiktok.com/embed/@moncompte', text(ttEmbedHtml(TT.map((id, i) => ({ id, desc: `TikTok ${i} #danse`, views: 5000 + d * 60000 + i }))))],
    ['https://www.tiktok.com/@moncompte', text(ttProfileHtml({ statsV2: { followerCount: String(1234567 + d * 321), followingCount: '10', heartCount: '9876543', videoCount: String(42 + d) } }))],
    ['https://decapi.me/twitch/followcount/', text(String(995 + d * 10))],
    ['https://decapi.me/twitch/uptime/', text(d % 2 ? '2 hours, 5 minutes, 3 seconds' : 'twitch is offline')],
    ['https://decapi.me/twitch/viewercount/', text('987')],
    ['https://decapi.me/twitch/title/', text('Soirée « jeux »')],
    ['https://decapi.me/twitch/game/', text('Just Chatting')],
    ['https://decapi.me/twitch/avatar/', text('https://static-cdn.jtvnw.net/jtv_user_pictures/x-profile_image-300x300.png')],
    ['https://public.api.bsky.app/', text(JSON.stringify({ did: 'did:plc:z72i7hdynmk6r22z27h6tvur', handle: 'bsky.app', displayName: 'Bluesky', description: 'compte officiel', avatar: 'https://cdn.bsky.app/a.jpg', followersCount: 31000000 + d, followsCount: 7, createdAt: '2023-04-12T04:53:57.057Z' }))],
    ['https://mastodon.social/api/', text(JSON.stringify({ id: '1', username: 'Gargron', acct: 'Gargron', display_name: 'Eugen <3 Rochko', note: '<p>Fondateur de <a href="https://x">Mastodon</a></p>', avatar: 'https://files.mastodon.social/1.png', avatar_static: 'https://files.mastodon.social/1s.png', followers_count: 380000 - d * 50, following_count: 600, created_at: '2016-03-16T00:00:00.000Z', locked: false }))],
    ['https://t.me/s/durov', text(`<html><head><meta property="og:image" content="https://cdn4.telesco.pe/a.jpg"></head><body><div class="tgme_channel_info"><div class="tgme_channel_info_header"><div class="tgme_channel_info_header_title"><span dir="auto">Du Rove&#39;s Channel</span></div></div><div class="tgme_channel_info_description">Pensées du <b>fondateur</b></div><div class="tgme_channel_info_counters"><div class="tgme_channel_info_counter"><span class="counter_value">9.6${d}M</span> <span class="counter_type">subscribers</span></div></div></div></body></html>`)],
    ['https://i.ytimg.com/vi/aaaaaaaaaaa/', image(d < 2 ? 1 : 2)], // the first video changes its thumbnail
    ['https://i.ytimg.com/', image(3)],
    ['https://i1.ytimg.com/', image(3)],
    ['https://yt3.example/', image(4)],
    ['https://p16.example/', image(5)],
    ['https://static-cdn.jtvnw.net/', image(6)],
    ['https://cdn.bsky.app/', image(7)],
    ['https://files.mastodon.social/', image(8)],
    ['https://cdn4.telesco.pe/', text('pas une image')],
  ];
}

const blocked = { error: 'Accès refusé par le site (403)', status: 403 };
const offline = { error: 'Erreur réseau : pas d’internet' };

function readingSteps() {
  const add = (platform, input) => ({ method: 'POST', url: '/api/accounts', body: { platform, input } });
  const look = [{ method: 'GET', url: '/api/accounts' }, { method: 'GET', url: '/api/videos' }, { method: 'GET', url: '/api/alerts' }, { method: 'GET', url: '/api/status' }, { method: 'GET', url: '/api/health' }];
  const all = { method: 'POST', url: '/api/refresh-all' };
  const yt = '/api/accounts/youtube-UCabcdefghijklmnopqrstuv';
  return [
    { ...add('youtube', 'https://www.youtube.com/@MaChaine'), net: web(0) },
    add('tiktok', '@moncompte'),
    add('twitch', 'twitch.tv/Twitch_Fr'),
    add('bluesky', '@bsky.app'),
    add('mastodon', '@Gargron@mastodon.social'),
    add('telegram', 't.me/durov'),
    ...look,
    add('twitch', 'twitch_fr'), // already followed
    add('youtube', '@MaChaine'),
    add('youtube', '@introuvable'),
    add('youtube', ''),
    add('instagram', '@x'),
    { method: 'POST', url: '/api/accounts' },
    { method: 'POST', url: '/api/videos', body: { input: 'https://youtu.be/abcdefghijk' } },
    { method: 'POST', url: '/api/videos', body: { input: 'https://youtu.be/abcdefghijk' } },
    { method: 'POST', url: '/api/videos', body: { input: `https://www.tiktok.com/@moncompte/video/${TT[0]}` } },
    { method: 'POST', url: '/api/videos', body: { input: 'https://example.com/x' } },
    { method: 'PUT', url: `${yt}/goal`, body: { target: 10200 } },
    { ...all, at: NOW + 10 * 60000, net: web(1) }, // milestones, live started
    ...look,
    { method: 'POST', url: `${yt}/refresh`, at: NOW + DAY, net: web(2) }, // title and thumbnail changed, goal reached
    { method: 'GET', url: yt },
    all,
    ...look,
    { method: 'POST', url: '/api/videos/youtube-abcdefghijk/refresh', at: NOW + DAY + HOUR, net: web(3) },
    { method: 'GET', url: '/api/videos/youtube-abcdefghijk' },
    { method: 'POST', url: '/api/videos/inconnue/refresh' },
    { method: 'POST', url: '/api/accounts/inconnu/refresh' },
    { method: 'POST', url: '/api/health/check' },
    // trouble: refused, no internet, unreadable pages (3 in a row: alert), then fine again
    { ...all, at: NOW + 2 * DAY, net: web(4, [['https://www.youtube.com/', blocked], ['https://www.tiktok.com/', text('<html>captcha</html>')], ['https://decapi.me/', offline], ['https://public.api.bsky.app/', text('pas du json')], ['https://t.me/', text('<html></html>')]]) },
    ...look,
    { method: 'POST', url: '/api/accounts/tiktok-6800000000000000001/refresh', at: NOW + 2 * DAY + HOUR },
    { method: 'POST', url: '/api/health/check' },
    ...look,
    { ...all, at: NOW + 3 * DAY, net: web(5) },
    ...look,
    // the handle now belongs to another account
    { method: 'POST', url: '/api/accounts/tiktok-6800000000000000001/refresh', at: NOW + 3 * DAY + HOUR, net: web(5, [['https://www.tiktok.com/@moncompte', text(ttProfileHtml({ id: '6899999999999999999' }))]]) },
    { method: 'DELETE', url: '/api/videos/youtube-abcdefghijk' },
    { method: 'DELETE', url: yt },
    ...look,
    { method: 'GET', url: '/api/report' },
    { method: 'GET', url: '/api/export' },
  ];
}

test('les relevés du moteur Java donnent les mêmes chiffres, alertes, images et requêtes', { skip: !HAS_JDK && 'pas de JDK dans tools/' }, async () => {
  const { js, images } = await compare({ version: 1, accounts: [], snapshots: {}, videos: {}, settings: {} }, readingSteps());
  // the scenario itself must do what its comments say, or the comparison proves nothing
  assert.deepEqual(js.slice(0, 6).map((r) => r.status), [201, 201, 201, 201, 201, 201], js.slice(0, 6).map((r) => r.body.slice(0, 200)).join('\n'));
  const alerts = JSON.parse(js.at(-1).body).alerts ?? [];
  const seen = js.map((r) => r.body).join('');
  for (const word of ['Objectif atteint', 'ne s’actualisent plus', 'de nouveau', 'est en direct', 'a passé', '"changes":[{']) assert.ok(seen.includes(word), `scénario sans « ${word} » (${alerts.length} alertes)`);
  assert.ok(images.length >= 5);
});

// ---------- backup, sync folder, widgets, notifications ----------

const release = (version) => text(JSON.stringify({ tag_name: `v${version}`, html_url: `https://github.com/NeverNight73/stats-privees/releases/tag/v${version}`, assets: [{ name: 'StatsPrivees.apk', browser_download_url: `https://github.com/NeverNight73/stats-privees/releases/download/v${version}/StatsPrivees.apk` }, { name: 'StatsPrivees.exe', browser_download_url: 'https://ailleurs.example/x.exe' }] }));

function folderSteps() {
  const pc = 'stats-privees-sync-00000000000000aa.json';
  const old = 'stats-privees-sync-00000000000000bb.json';
  const undated = 'stats-privees-sync-sans-date.json';
  const file = (db, at) => JSON.stringify({ ...db, settings: undefined, meta: undefined, sync: { device: 'aa', at: iso(at) } });
  const other = fakeDb(6);
  other.accounts[1].name = 'Renommé ailleurs';
  other.accounts.push({ ...other.accounts[0], id: 'youtube-nouveau', key: 'nouveau', name: 'Venu du PC', handle: null });
  const deleting = { ...other, accounts: other.accounts.slice(1), watch: other.watch.slice(1), deleted: [{ id: 'youtube-acc0', at: iso(NOW - 60000) }, { id: `watch:${other.watch[0].id}`, at: iso(NOW - 60000) }] };
  const get = { method: 'GET', url: '/api/backup' };
  const accounts = { method: 'GET', url: '/api/accounts' };
  const now = { method: 'POST', url: '/api/backup', body: {} };
  const set = (body) => ({ method: 'PUT', url: '/api/backup', body });
  return [
    get,
    now, // no folder yet
    { backup: true },
    set({ mode: 'jamais' }),
    { ...set({ mode: 'daily' }), folder: 'Mes sauvegardes' },
    { backup: true }, // due: never written
    { backup: true, at: NOW + 20 * HOUR }, // not yet
    { backup: true, at: NOW + 23 * HOUR }, // due again: the first copy becomes the previous one
    get,
    { ...now, refuses: true },
    { ...now, refuses: false },
    { sync: true }, // still off
    set({ sync: true }), // writes this device's file
    { sync: true },
    { sync: true, files: { [pc]: file(other, NOW), 'photo.jpg': 'autre chose' } },
    accounts,
    get,
    { sync: true }, // same file: not read again
    { sync: true, files: { [pc]: file(other, NOW) } }, // new date, same content: read once more, not merged
    { sync: true },
    { sync: true, files: { [pc]: file(deleting, NOW + HOUR) } }, // the other device deleted an account and a video
    accounts,
    { method: 'GET', url: '/api/videos' },
    { sync: true, files: { [old]: file({ ...fakeDb(8), accounts: [{ ...other.accounts[0], id: 'youtube-fantome', key: 'fantome' }] }, NOW - 100 * DAY) } }, // silent for too long: ignored
    { sync: true, files: { [old]: null, [undated]: '{"accounts":[' } }, // half copied, without a date: read every time
    { sync: true },
    { sync: true, files: { [undated]: JSON.stringify({ pas: 'une base' }) } },
    { sync: true, files: { [undated]: 'x', [pc]: file(deleting, NOW + 2 * HOUR) }, unreadable: [pc] },
    { sync: true },
    { sync: true }, // third time: shown
    get,
    { sync: true, unreadable: [] },
    get,
    { ...now, folder: '' }, // the access was withdrawn
    get,
    { ...set({ reset: true }), folder: 'Autre dossier', files: { [pc]: null, [undated]: null } },
    get,
    { sync: true, refuses: true },
    { ...get, refuses: false },
    ...other.accounts.slice(1, 6).map((a) => ({ method: 'DELETE', url: `/api/accounts/${a.id}` })),
    set({ mode: 'weekly' }),
    { ...now },
    set({ sync: false }),
    { method: 'POST', url: '/api/import', body: { mode: 'replace', data: { ...fakeDb(9), accounts: fakeDb(9).accounts.slice(0, 1) } } },
    { method: 'DELETE', url: '/api/backup' },
    // readings while the app is closed
    { method: 'POST', url: '/api/accounts', body: { platform: 'bluesky', input: '@bsky.app' }, at: NOW + 3 * DAY, net: web(3) },
    { background: true, at: NOW + 4 * DAY, net: web(4) },
    { background: true, at: NOW + 4 * DAY + 60000 }, // nothing due
    { method: 'PUT', url: '/api/settings', body: { recapHour: 20 } },
    { method: 'POST', url: '/api/accounts/youtube-acc0/snapshots', body: { followers: 50000, views: 1000000, t: iso(NOW + 3 * DAY) } },
    { method: 'POST', url: '/api/accounts/youtube-acc0/snapshots', body: { followers: 51234, views: 1200000 } },
    { background: true, at: NOW + 4 * DAY + 9 * HOUR }, // evening recap
    { method: 'PUT', url: '/api/settings', body: { autoRefreshHours: 0 } },
    { background: true, at: NOW + 5 * DAY },
    { ...set({ sync: true }), files: { [pc]: file(fakeDb(3), NOW + 5 * DAY) } },
    { background: true, at: NOW + 5 * DAY + 60000, files: { [pc]: file({ ...fakeDb(3), accounts: [...fakeDb(3).accounts, { ...other.accounts[0], id: 'youtube-tard', key: 'tard', name: '' }], snapshots: { ...fakeDb(3).snapshots, 'youtube-tard': [{ t: iso(NOW), followers: 99999999 }] } }, NOW + 5 * DAY) } },
    // what the PC does and a phone cannot, the updates, the diagnostic
    { method: 'GET', url: '/api/system' },
    { method: 'POST', url: '/api/system' },
    { method: 'POST', url: '/api/autostart', body: { enabled: true } },
    { method: 'GET', url: '/api/diagnostic' },
    { method: 'GET', url: '/api/update', net: [['https://api.github.com/', offline]] },
    { method: 'GET', url: '/api/update', net: [['https://api.github.com/', release('99.10.0')]] }, // asked too recently
    { method: 'GET', url: '/api/update', at: NOW + 6 * DAY },
    { method: 'GET', url: '/api/update', at: NOW + 7 * DAY, net: [['https://api.github.com/', release('0.0.1')]] },
    { method: 'PUT', url: '/api/settings', body: { checkUpdates: false } },
    { method: 'GET', url: '/api/update', at: NOW + 8 * DAY },
    { method: 'GET', url: '/api/alerts' },
    { method: 'GET', url: '/api/export' },
  ];
}

test('sauvegarde, synchro, widgets et notifications : le moteur Java fait comme le moteur JavaScript', { skip: !HAS_JDK && 'pas de JDK dans tools/' }, async () => {
  const db = fakeDb(4);
  db.accounts[2].lastError = { message: 'Voir https://exemple.fr/a C:\\Users\\moi\\x @pseudo.x 192.168.1.20 127.0.0.1 youtube-UCabc http://localhost:4321/a', at: iso(NOW) };
  const steps = folderSteps();
  const { js, files } = await compare(db, steps, { mode: 'off', device: 'c0ffee0000000001', sync: false, hashes: {} });
  const all = JSON.stringify(js);
  for (const word of ['Choisis d’abord un dossier.', 'Venu du PC', 'Renommé ailleurs', 'illisible (trop gros ?)', 'Écriture impossible', 'Mise à jour 99.10.0 disponible', 'Update 99.10.0 available', 'Your day', 'stats-privees-auto-precedente.json']) assert.ok(all.includes(word), `scénario sans « ${word} »`);
  assert.ok(files.includes('db.avant-sync.json'), 'copie avant une suppression venue d’ailleurs');
  assert.ok(!js.some((r) => r.body?.includes('youtube-fantome')), 'appareil trop ancien ignoré');
  const widgets = js.filter((r) => r.widget).map((r) => JSON.parse(r.widget));
  assert.ok(widgets.length >= 2 && widgets.at(-1)[0].id === 'youtube-tard', `${widgets.length} mises à jour des widgets`);
  assert.equal(js[steps.findIndex((s) => s.at === NOW + 4 * DAY + 60000)].widget, null);
});

test('une liste de comptes réduite de moitié met la sauvegarde en pause', { skip: !HAS_JDK && 'pas de JDK dans tools/' }, async () => {
  const db = { ...fakeDb(5), deleted: [] };
  const few = { ...db, accounts: db.accounts.slice(0, 2) };
  const { js } = await compare(few, [
    { backup: true, folder: 'Dossier' },
    { method: 'GET', url: '/api/backup' },
    { method: 'POST', url: '/api/backup', body: {} },
    { method: 'GET', url: '/api/backup' },
    { method: 'POST', url: '/api/import', body: { mode: 'replace', data: { accounts: [] } } },
    { method: 'POST', url: '/api/backup', body: {} },
    { method: 'PUT', url: '/api/backup', body: { sync: true }, files: { 'stats-privees-sync-1.json': JSON.stringify({ ...db, accounts: [], deleted: [{ id: few.accounts[0].id, at: iso(NOW) }] }) } },
  ], { mode: 'daily', at: NOW - 2 * DAY, count: 7, device: 'c0ffee0000000002' });
  assert.match(js[1].body, /fortement baissé \(7 → 2\)/);
});

test('les notifications sont traduites pareil', { skip: !HAS_JDK && 'pas de JDK dans tools/' }, async () => {
  const n = ['5', '950', '12 345', '1 234 567', '2,5', '10 000,5'];
  const alerts = [];
  const add = (type, title, body) => alerts.push({ key: `k${alerts.length}`, type, title, body });
  for (const x of n) {
    add('milestone', `Chaîne $1 a passé ${x} abonnés`, `${x} abonnés (chiffre arrondi par YouTube).`);
    add('milestone', `« Vidéo\nsur deux lignes » a passé ${x} vues`, `${x} vues, 3 likes.`);
    add('goal', `Objectif atteint : Moi a ${x} abonnés`, `${x} abonnés, objectif fixé le 05/03/2026.`);
    add('drop', 'Moi perd des abonnés', `−${x} abonnés en 24 h (−2,5 %).`);
    add('viral', 'Une vidéo de Moi décolle', `« Un \\titre $2 » : +${x} vues en environ 1 h, 12 fois son rythme habituel.`);
    add('viral', 'Une vidéo de Moi décolle', `« Un titre » : +${x} vues en 6 h.`);
    add('record', 'Record pour Moi : meilleure journée', `+${x} abonnés aujourd’hui.`);
    add('record', 'Record pour Moi : meilleure semaine', `+${x} abonnés en 7 jours.`);
    add('record', 'Record pour Moi : démarrage le plus rapide', `« T » : ${x} vues en 24 h.`);
    add('recap', `Ta journée : ≈ +${x} abonnés`, `+${x} vues · Moi +${x} · Autre −3 · Rien ±0`);
    add('recap', `Ta journée : −${x} abonnés`, `Moi −${x}`);
    add('milestone', 'Moi', `${x} abonnés.`);
  }
  add('postgoal', 'Objectif de publication : Moi est en retard', '1 vidéo(s) publiée(s) cette semaine, objectif : 3.');
  add('idea', 'Vidéo prévue aujourd’hui', '950 abonnés.');
  add('live', 'Moi est en direct', 'Le direct vient de commencer.');
  add('live', 'Moi est en direct', '950 vues.');
  add('update', 'Mise à jour 1.2.3 disponible', 'Ouvre Statistique Réseaux pour la télécharger.');
  add('inconnu', 'Titre inconnu', 'Texte inconnu');
  alerts.push({ key: 'vide', type: 'x', title: null });
  const messages = ['youtube.js', 'tiktok.js', 'watch.js'].flatMap((f) => [...readFileSync(path.join(ROOT, 'src', f), 'utf8').matchAll(/ScrapeError\((['"])(.*?)\1\)/g)].map((m) => m[2]));
  assert.ok(messages.length >= 6);
  for (const m of [...messages, 'TikTok a renvoyé une page inattendue (captcha ou limitation). Réessaie dans quelques minutes.', 'TikTok a refusé la demande (code 10204).', 'nom du compte introuvable dans la page', 'nombre d’abonnés illisible', 'liste des vidéos vide', 'Compte de référence @x : nombre d’abonnés illisible', 'autre chose']) {
    add('reader', 'Les chiffres YouTube ne s’actualisent plus', `YouTube renvoie une page que l’app ne sait plus lire (« ${m} »). Si ça dure plus d’un jour, voilà.`);
  }
  for (const since of ['', ' (en panne depuis le 1er août)', ' (en panne depuis le 12 décembre)']) add('reader', 'Les chiffres TikTok s’actualisent de nouveau', `L’app relit TikTok normalement${since}.`);
  const { js } = await compare(fakeDb(1), [{ translate: alerts }]);
  const same = js[0].filter(([, , fr, , en], i) => fr === en && alerts[i].type !== 'idea' && !['Texte inconnu', '', '950 vues.'].includes(fr) && !fr.startsWith('Moi −')).map((x) => x[2]);
  assert.deepEqual(same, [], 'textes restés en français');
});
