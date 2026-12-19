// Bluesky, Mastodon and Telegram: input parsing, answers from a fake network, then a followed account.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  parseBlueskyInput,
  parseMastodonInput,
  parseTelegramInput,
  parseTelegramCount,
  fetchBluesky,
  fetchMastodon,
  fetchTelegram,
} from '../src/social.js';
import { openStore, normalizeDb } from '../src/store.js';
import { createMedia } from '../src/media.js';
import { createTracker, accountDueAt, SOCIAL_MIN_MS } from '../src/tracker.js';
import { FetchError } from '../src/net.js';
import { accountSummary, reachField, followersOnly } from '../public/lib/metrics.js';
import { JPEG, silentLog } from './helpers.js';

const DID = 'did:plc:z72i7hdynmk6r22z27h6tvur';

/** Fake network: `routes` maps an exact address to a body, an Error, or { body, url } (redirect). */
function fakeNet(routes) {
  const calls = [];
  return {
    calls,
    async text(url) {
      calls.push(url);
      assert.ok(Object.hasOwn(routes, url), `adresse inattendue : ${url}`);
      const r = routes[url];
      if (r instanceof Error) throw r;
      return typeof r === 'string' ? { body: r, url } : r;
    },
    async buffer(url) {
      calls.push(url);
      return { body: JPEG, url };
    },
  };
}
const notFound = (status = 404) => new FetchError('Page introuvable (404)', { status });

const bskyUrl = (actor) => `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(actor)}`;
const bskyProfile = (over = {}) =>
  JSON.stringify({
    did: DID,
    handle: 'bsky.app',
    displayName: 'Bluesky',
    description: 'official account',
    avatar: `https://cdn.bsky.app/img/avatar/plain/${DID}/abc@jpeg`,
    followersCount: 31000000,
    followsCount: 7,
    createdAt: '2023-04-12T04:53:57.057Z',
    ...over,
  });

const mastoUrl = (host, user) => `https://${host}/api/v1/accounts/lookup?acct=${encodeURIComponent(user)}`;
const mastoAccount = (over = {}) =>
  JSON.stringify({
    id: '1',
    username: 'Gargron',
    acct: 'Gargron',
    display_name: 'Eugen <3 Rochko',
    note: '<p>Founder of <a href="https://joinmastodon.org">Mastodon</a></p>',
    avatar: 'https://files.mastodon.social/accounts/avatars/1.png',
    avatar_static: 'https://files.mastodon.social/accounts/avatars/1_static.png',
    followers_count: 380000,
    following_count: 600,
    created_at: '2016-03-16T00:00:00.000Z',
    locked: false,
    ...over,
  });

const tgPage = ({ count = '9.67M', type = 'subscribers', image = 'https://cdn4.telesco.pe/file/abc.jpg' } = {}) => `<!doctype html><html><head>
<meta property="og:image" content="${image}"></head><body>
<div class="tgme_channel_info">
<div class="tgme_channel_info_header"><div class="tgme_channel_info_header_title"><span dir="auto">Du Rove&#39;s Channel</span></div></div>
<div class="tgme_channel_info_description">Thoughts of the <b>founder</b></div>
<div class="tgme_channel_info_counters"><div class="tgme_channel_info_counter"><span class="counter_value">${count}</span> <span class="counter_type">${type}</span></div>
<div class="tgme_channel_info_counter"><span class="counter_value">160</span> <span class="counter_type">photos</span></div></div>
</div></body></html>`;

describe('réseaux sans vidéos : saisie', () => {
  test('Bluesky : pseudo, @pseudo, lien de profil et identifiant DID', () => {
    for (const input of ['bsky.app', '@bsky.app', 'https://bsky.app/profile/bsky.app', 'bsky.app/profile/Bsky.App', 'https://m.bsky.app/profile/bsky.app/post/123']) {
      assert.deepEqual(parseBlueskyInput(input), { kind: 'handle', value: 'bsky.app' }, input);
    }
    assert.deepEqual(parseBlueskyInput('jay.bsky.social'), { kind: 'handle', value: 'jay.bsky.social' });
    assert.deepEqual(parseBlueskyInput(`https://bsky.app/profile/${DID}`), { kind: 'did', value: DID });
    for (const bad of ['', 'nom', 'https://bsky.app/', 'https://evil.example/profile/bsky.app', 'a b.bsky.social', 'bsky.app/profile/', '-x.bsky.social']) {
      assert.throws(() => parseBlueskyInput(bad), { name: 'UserError' }, bad);
    }
  });

  test('Mastodon : @pseudo@serveur et liens de profil, avec ou sans https', () => {
    const gargron = { kind: 'acct', value: 'Gargron@mastodon.social' };
    for (const input of ['@Gargron@mastodon.social', 'Gargron@mastodon.social', 'https://mastodon.social/@Gargron', 'mastodon.social/@Gargron', 'https://mastodon.social/users/Gargron', 'https://mastodon.social/@Gargron/112233']) {
      assert.deepEqual(parseMastodonInput(input), gargron, input);
    }
    // a remote account seen from another server is read on its own server
    assert.deepEqual(parseMastodonInput('https://mastodon.social/@alice@piaille.fr'), { kind: 'acct', value: 'alice@piaille.fr' });
    for (const bad of ['', 'Gargron', '@a@b@c', '@moi@serveur', 'https://mastodon.social/', '@a b@mastodon.social']) {
      assert.throws(() => parseMastodonInput(bad), { name: 'UserError' }, bad);
    }
  });

  test('Mastodon : jamais cette machine, une adresse IP ou un réseau privé', () => {
    for (const bad of [
      '@moi@localhost',
      '@moi@127.0.0.1',
      '@moi@192.168.1.10',
      '@moi@10.0.0.1',
      'http://127.0.0.1:4321/@moi',
      'http://[::1]/@moi',
      '@moi@nas.local',
      '@moi@srv.internal',
      '@moi@box.lan',
      '@moi@machine.home',
      '@moi@a.localhost',
      'https://user:pass@mastodon.social/@moi',
    ]) {
      assert.throws(() => parseMastodonInput(bad), { name: 'UserError' }, bad);
    }
  });

  test('Telegram : @nom, lien de chaîne et aperçu public', () => {
    for (const input of ['durov', '@Durov', 't.me/durov', 'https://t.me/durov', 'https://t.me/s/durov', 'telegram.me/durov/123', 'https://www.t.me/durov']) {
      assert.deepEqual(parseTelegramInput(input), { kind: 'channel', value: 'durov' }, input);
    }
    for (const bad of ['', 'abc', '1durov', 'https://t.me/+AbCdEf', 'https://t.me/joinchat/xyz', 'https://evil.example/durov', 'a'.repeat(33), 'du rov']) {
      assert.throws(() => parseTelegramInput(bad), { name: 'UserError' }, bad);
    }
  });

  test('Telegram : nombres arrondis par la page', () => {
    assert.deepEqual(parseTelegramCount('108'), { value: 108, approx: false });
    assert.deepEqual(parseTelegramCount('1 234'), { value: 1234, approx: false });
    assert.deepEqual(parseTelegramCount('12.3K'), { value: 12300, approx: true });
    assert.deepEqual(parseTelegramCount('9.67M'), { value: 9670000, approx: true });
    assert.deepEqual(parseTelegramCount('1.2B'), { value: 1200000000, approx: true });
    for (const bad of ['', 'abc', '1,5M', '12 KB', '-3']) assert.equal(parseTelegramCount(bad), null, bad);
  });
});

describe('réseaux sans vidéos : relevés', () => {
  test('Bluesky : lit le profil public et garde le DID comme identifiant', async () => {
    const net = fakeNet({ [bskyUrl('bsky.app')]: bskyProfile() });
    const r = await fetchBluesky('https://bsky.app/profile/bsky.app', net);
    assert.equal(r.platform, 'bluesky');
    assert.equal(r.key, DID);
    assert.deepEqual(r.ref, { kind: 'did', value: DID });
    assert.equal(r.handle, '@bsky.app');
    assert.equal(r.url, 'https://bsky.app/profile/bsky.app');
    assert.match(r.avatarUrl, /^https:\/\/cdn\.bsky\.app\//);
    assert.deepEqual(r.stats, { followers: 31000000, followersApprox: false, views: null, likes: null, videos: null, following: 7 });
    assert.deepEqual(r.videos, []);
    assert.equal(r.meta.joined, '2023-04-12T04:53:57.057Z');
  });

  test('Bluesky : compte inconnu, réponse illisible, image hors du CDN', async () => {
    await assert.rejects(fetchBluesky('nobody.bsky.social', fakeNet({ [bskyUrl('nobody.bsky.social')]: notFound(400) })), { name: 'UserError', status: 404 });
    await assert.rejects(fetchBluesky('bsky.app', fakeNet({ [bskyUrl('bsky.app')]: '<html>' })), { name: 'ScrapeError' });
    await assert.rejects(fetchBluesky('bsky.app', fakeNet({ [bskyUrl('bsky.app')]: bskyProfile({ followersCount: -1 }) })), { name: 'ScrapeError' });
    await assert.rejects(fetchBluesky('bsky.app', fakeNet({ [bskyUrl('bsky.app')]: bskyProfile({ did: 'pas un did' }) })), { name: 'ScrapeError' });
    const r = await fetchBluesky('bsky.app', fakeNet({ [bskyUrl('bsky.app')]: bskyProfile({ avatar: 'https://evil.example/a.jpg' }) }));
    assert.equal(r.avatarUrl, null);
    // a temporary failure stays a network error, not "account not found"
    await assert.rejects(fetchBluesky('bsky.app', fakeNet({ [bskyUrl('bsky.app')]: notFound(503) })), { name: 'FetchError' });
  });

  test('Mastodon : lit le compte sur son serveur', async () => {
    const net = fakeNet({ [mastoUrl('mastodon.social', 'Gargron')]: mastoAccount() });
    const r = await fetchMastodon('@Gargron@mastodon.social', net);
    assert.equal(r.platform, 'mastodon');
    assert.equal(r.key, 'gargron@mastodon.social');
    assert.equal(r.handle, '@Gargron@mastodon.social');
    assert.equal(r.url, 'https://mastodon.social/@Gargron');
    // display_name is plain text: "<3" survives
    assert.equal(r.name, 'Eugen <3 Rochko');
    assert.equal(r.meta.description, 'Founder of Mastodon');
    assert.equal(r.avatarUrl, 'https://files.mastodon.social/accounts/avatars/1_static.png');
    assert.equal(r.stats.followers, 380000);
    assert.equal(r.stats.following, 600);
    assert.equal(r.stats.views, null);
  });

  test('Mastodon : introuvable, fermé sans connexion, pas un serveur Mastodon', async () => {
    const u = mastoUrl('mastodon.social', 'nobody');
    await assert.rejects(fetchMastodon('@nobody@mastodon.social', fakeNet({ [u]: notFound(404) })), { name: 'UserError', status: 404 });
    await assert.rejects(fetchMastodon('@nobody@mastodon.social', fakeNet({ [u]: notFound(401) })), { name: 'UserError', status: 403 });
    await assert.rejects(fetchMastodon('@nobody@mastodon.social', fakeNet({ [u]: '<html>blog</html>' })), { name: 'ScrapeError' });
    await assert.rejects(fetchMastodon('@nobody@mastodon.social', fakeNet({ [u]: JSON.stringify({ username: 'nobody' }) })), { name: 'ScrapeError' });
  });

  test('Mastodon : refuse une redirection vers cette machine et une image locale', async () => {
    const u = mastoUrl('mastodon.social', 'Gargron');
    for (const to of ['http://127.0.0.1:4321/api', 'https://localhost/x', 'https://nas.local/x', 'http://mastodon.social/x']) {
      await assert.rejects(fetchMastodon('@Gargron@mastodon.social', fakeNet({ [u]: { body: mastoAccount(), url: to } })), { name: 'ScrapeError' }, to);
    }
    for (const avatar of ['https://127.0.0.1/a.png', 'http://files.mastodon.social/a.png', 'https://box.internal/a.png', 'javascript:alert(1)']) {
      const r = await fetchMastodon('@Gargron@mastodon.social', fakeNet({ [u]: mastoAccount({ avatar_static: avatar, avatar }) }));
      assert.equal(r.avatarUrl, null, avatar);
    }
  });

  test('Telegram : lit la page publique de la chaîne', async () => {
    const net = fakeNet({ 'https://t.me/s/durov': tgPage() });
    const r = await fetchTelegram('t.me/durov', net);
    assert.equal(r.platform, 'telegram');
    assert.equal(r.key, 'durov');
    assert.equal(r.name, 'Du Rove\'s Channel');
    assert.equal(r.url, 'https://t.me/durov');
    assert.equal(r.meta.description, 'Thoughts of the founder');
    assert.equal(r.avatarUrl, 'https://cdn4.telesco.pe/file/abc.jpg');
    assert.deepEqual(r.stats, { followers: 9670000, followersApprox: true, views: null, likes: null, videos: null, following: null });
    const small = await fetchTelegram('durov', fakeNet({ 'https://t.me/s/durov': tgPage({ count: '845', type: 'members', image: 'https://evil.example/x.jpg' }) }));
    assert.equal(small.stats.followers, 845);
    assert.equal(small.stats.followersApprox, false);
    assert.equal(small.avatarUrl, null);
  });

  test('Telegram : utilisateur, bot ou nom inconnu, compteur illisible, redirection', async () => {
    const plain = '<html><div class="tgme_page_title">Someone</div></html>';
    await assert.rejects(fetchTelegram('someone', fakeNet({ 'https://t.me/s/someone': plain })), { name: 'UserError', status: 404 });
    await assert.rejects(fetchTelegram('durov', fakeNet({ 'https://t.me/s/durov': tgPage({ count: '??' }) })), { name: 'ScrapeError' });
    await assert.rejects(fetchTelegram('durov', fakeNet({ 'https://t.me/s/durov': { body: tgPage(), url: 'https://evil.example/s/durov' } })), { name: 'ScrapeError' });
  });
});

describe('réseaux sans vidéos : comptes suivis', () => {
  test('ajout, doublons, relevé et sauvegarde pour les trois réseaux', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'statsp-social-'));
    try {
      const routes = {
        [bskyUrl('bsky.app')]: bskyProfile(),
        [bskyUrl(DID)]: bskyProfile({ followersCount: 31000100, handle: 'bsky.app' }),
        [mastoUrl('mastodon.social', 'Gargron')]: mastoAccount(),
        [mastoUrl('mastodon.social', 'gargron')]: mastoAccount(),
        'https://t.me/s/durov': tgPage(),
      };
      const net = fakeNet(routes);
      const store = await openStore(dir);
      const media = await createMedia(path.join(dir, 'media'), net);
      const tracker = createTracker({ store, net, media, log: silentLog, betweenAccountsMs: 0 });

      const b = await tracker.addAccount('bluesky', 'bsky.app');
      assert.equal(b.id, 'bluesky-did_plc_z72i7hdynmk6r22z27h6tvur');
      assert.deepEqual(b.ref, { kind: 'did', value: DID });
      assert.equal(b.avatar, `${b.id}_avatar.img`);
      const m = await tracker.addAccount('mastodon', 'https://mastodon.social/@Gargron');
      assert.equal(m.id, 'mastodon-gargron_mastodon_social');
      const t = await tracker.addAccount('telegram', '@durov');
      assert.equal(t.id, 'telegram-durov');

      // the same account typed another way is refused
      await assert.rejects(tracker.addAccount('bluesky', 'https://bsky.app/profile/bsky.app'), { status: 409 });
      await assert.rejects(tracker.addAccount('mastodon', '@gargron@mastodon.social'), { status: 409 });
      await assert.rejects(tracker.addAccount('telegram', 't.me/Durov'), { status: 409 });
      await assert.rejects(tracker.addAccount('myspace', 'x'), { name: 'UserError' });

      // a refresh reads by DID, so a change of handle does not lose the account
      routes[bskyUrl(DID)] = bskyProfile({ followersCount: 31000100, handle: 'nouveau.bsky.social' });
      await tracker.refreshAccount(b.id, { full: true });
      assert.equal(b.handle, '@nouveau.bsky.social');
      const summary = accountSummary(b, store.snapshots(b.id), store.videos(b.id));
      assert.equal(summary.latest.followers, 31000100);
      assert.equal(summary.reachField, null);
      assert.equal(store.snapshots(t.id).at(-1).followersApprox, true);

      const back = normalizeDb(JSON.parse(JSON.stringify(store.exportData())));
      assert.deepEqual(back.accounts.map((a) => a.platform).sort(), ['bluesky', 'mastodon', 'telegram']);
      assert.deepEqual(back.accounts.find((a) => a.platform === 'bluesky').ref, { kind: 'did', value: DID });
      assert.equal(back.snapshots[m.id].at(-1).followers, 380000);
      assert.equal(back.snapshots[t.id].at(-1).followersApprox, true);
      tracker.stop();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('Mastodon : deux comptes dont l’identifiant nettoyé serait le même restent séparés', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'statsp-social-'));
    try {
      // "a_b@c.social" and "a@b.c.social" both clean to "a_b_c_social"
      const net = fakeNet({
        [mastoUrl('c.social', 'a_b')]: mastoAccount({ username: 'a_b' }),
        [mastoUrl('b.c.social', 'a')]: mastoAccount({ username: 'a' }),
      });
      const store = await openStore(dir);
      const media = await createMedia(path.join(dir, 'media'), net);
      const tracker = createTracker({ store, net, media, log: silentLog, betweenAccountsMs: 0 });
      const one = await tracker.addAccount('mastodon', '@a_b@c.social');
      const two = await tracker.addAccount('mastodon', '@a@b.c.social');
      assert.equal(one.id, 'mastodon-a_b_c_social');
      assert.notEqual(two.id, one.id);
      assert.match(two.id, /^mastodon-a_b_c_social-[0-9a-z]+$/);
      assert.equal(store.listAccounts().length, 2);
      await assert.rejects(tracker.addAccount('mastodon', '@a@b.c.social'), { status: 409 });
      assert.equal(normalizeDb(JSON.parse(JSON.stringify(store.exportData()))).accounts.length, 2);
      tracker.stop();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('relevé automatique : au plus toutes les 2 minutes ; pas d’audience totale', () => {
    const lastRefresh = '2026-05-01T12:00:00.000Z';
    const due = (platform) => accountDueAt({ platform, lastRefresh }, 30 / 3600) - Date.parse(lastRefresh);
    for (const p of ['bluesky', 'mastodon', 'telegram']) {
      assert.equal(due(p), SOCIAL_MIN_MS, p);
      assert.equal(followersOnly(p), true, p);
      assert.equal(reachField(p), null, p);
    }
    assert.equal(due('youtube'), 30000);
    assert.equal(followersOnly('youtube'), false);
    assert.equal(followersOnly('tiktok'), false);
    assert.equal(followersOnly('twitch'), true);
  });

  test('une sauvegarde avec un réseau inconnu ne garde pas ce compte', () => {
    const db = normalizeDb({
      accounts: [
        { id: 'telegram-durov', platform: 'telegram', ref: { kind: 'channel', value: 'durov' } },
        { id: 'myspace-x', platform: 'myspace', ref: { kind: 'x', value: 'x' } },
      ],
    });
    assert.deepEqual(db.accounts.map((a) => a.id), ['telegram-durov']);
  });
});
