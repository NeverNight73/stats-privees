import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseTwitchInput, parseFollowCount, parseUptime, parseText, parseAvatar, fetchTwitch } from '../src/twitch.js';
import { openStore, normalizeDb } from '../src/store.js';
import { createMedia } from '../src/media.js';
import { createTracker, accountDueAt, TWITCH_MIN_MS } from '../src/tracker.js';
import { createNet } from '../src/net.js';
import { accountSummary, weeklyReport, reachField } from '../public/lib/metrics.js';
import { JPEG, silentLog } from './helpers.js';

const AVATAR = 'https://static-cdn.jtvnw.net/jtv_user_pictures/x-profile_image-300x300.png';

/** Fake decapi.me: answers by endpoint, records what was asked. */
function twitchNet(state) {
  const calls = [];
  return {
    calls,
    async text(url) {
      const m = url.match(/^https:\/\/decapi\.me\/twitch\/(\w+)\/(\w+)$/);
      assert.ok(m, `adresse inattendue : ${url}`);
      calls.push(m[1]);
      const answer = state[m[1]];
      if (answer instanceof Error) throw answer;
      return { body: answer };
    },
    async buffer() {
      return { body: JPEG };
    },
  };
}
const offline = () => ({ followcount: '1234', uptime: 'twitch is offline', avatar: AVATAR });
const online = () => ({ ...offline(), uptime: '2 hours, 5 minutes, 3 seconds', viewercount: '987', title: 'Soirée', game: 'Just Chatting' });

describe('twitch : saisie et réponses', () => {
  test('accepte pseudo, @pseudo et liens', () => {
    for (const input of ['Twitch_Fr', '@twitch_fr', 'twitch.tv/Twitch_Fr', 'https://www.twitch.tv/twitch_fr/videos', 'm.twitch.tv/twitch_fr']) {
      assert.deepEqual(parseTwitchInput(input), { kind: 'login', value: 'twitch_fr' }, input);
    }
    for (const bad of ['', 'ab', 'a'.repeat(26), 'avec espace', 'x/../y', 'https://evil.example/twitch', 'twitch.tv/']) {
      assert.throws(() => parseTwitchInput(bad), { name: 'UserError' }, bad);
    }
  });

  test('ne lit que des chiffres comme nombre d’abonnés', () => {
    assert.equal(parseFollowCount(' 19000000\n'), 19000000);
    assert.throws(() => parseFollowCount('User not found: x'), { name: 'UserError', status: 404 });
    for (const bad of ['', '12,5', '1 234', 'Error 500', '<html>']) assert.throws(() => parseFollowCount(bad), { name: 'ScrapeError' }, bad);
  });

  test('lit la durée du direct, les textes et l’image', () => {
    assert.equal(parseUptime('twitch is offline'), null);
    assert.equal(parseUptime('1 hour, 2 minutes, 3 seconds'), 3723);
    assert.equal(parseUptime('1 day, 1 second'), 86401);
    assert.throws(() => parseUptime('User not found: x'), { name: 'ScrapeError' });
    assert.equal(parseText('User not found: x'), null);
    assert.equal(parseText(' Mon direct '), 'Mon direct');
    assert.equal(parseAvatar(AVATAR), AVATAR);
    assert.equal(parseAvatar('https://evil.example/a.png'), null);
  });
});

describe('twitch : relevé', () => {
  test('hors ligne : trois requêtes, deux sans l’image', async () => {
    const net = twitchNet(offline());
    const r = await fetchTwitch('twitch', net);
    assert.deepEqual(net.calls, ['followcount', 'uptime', 'avatar']);
    assert.equal(r.stats.followers, 1234);
    assert.equal(r.stats.views, null);
    assert.equal(r.live.online, false);
    net.calls.length = 0;
    await fetchTwitch('twitch', net, { avatar: false });
    assert.deepEqual(net.calls, ['followcount', 'uptime']);
  });

  test('en direct : spectateurs, titre et catégorie', async () => {
    const r = await fetchTwitch('twitch', twitchNet(online()), { avatar: false, now: () => Date.parse('2026-05-01T12:00:00Z') });
    assert.deepEqual(r.live, { online: true, at: '2026-05-01T12:00:00.000Z', since: '2026-05-01T09:54:57.000Z', viewers: 987, title: 'Soirée', category: 'Just Chatting' });
  });

  test('chaîne inconnue : une seule requête', async () => {
    const net = twitchNet({ followcount: 'User not found: nobody' });
    await assert.rejects(fetchTwitch('nobody', net), { status: 404 });
    assert.deepEqual(net.calls, ['followcount']);
  });

  test('l’état du direct illisible garde les abonnés', async () => {
    const r = await fetchTwitch('twitch', twitchNet({ ...offline(), uptime: new Error('429') }));
    assert.equal(r.stats.followers, 1234);
    assert.equal(r.live, null);
    assert.ok(r.warning);
  });

  test('un 429 n’est pas retenté', async () => {
    let asked = 0;
    const net = createNet({
      retryDelayMs: 0,
      fetchImpl: async () => {
        asked++;
        return { ok: false, status: 429 };
      },
    });
    await assert.rejects(fetchTwitch('twitch', net), { status: 429 });
    assert.equal(asked, 1);
  });
});

describe('twitch : compte suivi', () => {
  test('ajout, relevé, sauvegarde et calculs', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'statsp-tw-'));
    try {
      const state = online();
      const net = twitchNet(state);
      const store = await openStore(dir);
      const media = await createMedia(path.join(dir, 'media'), net);
      const tracker = createTracker({ store, net, media, log: silentLog, betweenAccountsMs: 0 });

      const a = await tracker.addAccount('twitch', 'twitch.tv/Twitch');
      assert.equal(a.id, 'twitch-twitch');
      assert.equal(a.url, 'https://www.twitch.tv/twitch');
      assert.equal(a.avatar, 'twitch-twitch_avatar.img');
      assert.equal(a.live.viewers, 987);

      net.calls.length = 0;
      await assert.rejects(tracker.addAccount('twitch', 'twitch'), { status: 409 });
      assert.deepEqual(net.calls, []);

      Object.assign(state, { followcount: '1300', uptime: 'twitch is offline' });
      await tracker.refreshAccount(a.id, { full: true });
      assert.deepEqual(net.calls, ['followcount', 'uptime'], 'image déjà lue aujourd’hui');
      assert.equal(a.live.online, false);
      assert.equal(a.avatar, 'twitch-twitch_avatar.img');

      const summary = accountSummary(a, store.snapshots(a.id), store.videos(a.id));
      assert.equal(summary.latest.followers, 1300);
      assert.equal(summary.reachField, null);
      assert.deepEqual(Object.keys(summary.deltas), ['followers', 'videos']);
      assert.equal(weeklyReport([{ account: a, snaps: store.snapshots(a.id), videos: [] }]).rows[0].reachGain, null);

      // a backup holding the account comes back whole
      const back = normalizeDb(JSON.parse(JSON.stringify(store.exportData())));
      assert.equal(back.accounts.length, 1);
      assert.equal(back.accounts[0].platform, 'twitch');
      assert.deepEqual(back.accounts[0].live, a.live);
      assert.equal(back.snapshots[a.id].at(-1).followers, 1300);
      tracker.stop();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('relevé automatique : au plus toutes les 5 minutes, les autres inchangés', () => {
    const lastRefresh = '2026-05-01T12:00:00.000Z';
    const due = (platform) => accountDueAt({ platform, lastRefresh }, 30 / 3600) - Date.parse(lastRefresh);
    assert.equal(due('twitch'), TWITCH_MIN_MS);
    assert.equal(due('youtube'), 30000);
    assert.equal(due('tiktok'), 30000);
  });

  test('YouTube et TikTok gardent leur audience et leurs champs', () => {
    assert.equal(reachField('youtube'), 'views');
    assert.equal(reachField('tiktok'), 'likes');
    const db = normalizeDb({ accounts: [{ id: 'youtube-abc', platform: 'youtube', ref: { kind: 'handle', value: '@a' } }] });
    assert.equal('live' in db.accounts[0], false);
    assert.equal('avatarAt' in db.accounts[0], false);
  });
});
