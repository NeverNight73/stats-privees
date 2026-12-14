import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, utimes, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { goalReminder, liveAlert } from '../src/alerts.js';
import { createMedia } from '../src/media.js';
import { openStore } from '../src/store.js';
import { createTracker, TWITCH_PER_PASS } from '../src/tracker.js';
import { setLanguage } from '../public/lib/i18n.js';
import { translateAlert } from '../public/lib/i18n-server.js';
import { fakeNet, silentLog, JPEG } from './helpers.js';

const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString();
// Monday 4 May 2026, local time: the week used by the publishing goal.
const at = (day, hour = 12) => new Date(2026, 4, day, hour).getTime();

async function withTracker(run, state = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'engine2-'));
  const net = fakeNet([[/decapi\.me/, (url) => {
    const [, what, login] = url.match(/decapi\.me\/twitch\/(\w+)\/(\w+)$/);
    return { followcount: '1000', uptime: state.uptime ?? `${login} is offline`, viewercount: '12', title: 'Soirée jeux', game: 'Just Chatting' }[what] ?? '';
  }]]);
  try {
    const store = await openStore(dir);
    const media = await createMedia(path.join(dir, 'media'), net);
    const tracker = createTracker({ store, net, media, log: silentLog, betweenAccountsMs: 0 });
    await run({ dir, store, tracker, net });
    tracker.stop();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const twitchAccount = (n, lastRefresh = null) => ({
  id: `twitch-user${n}`,
  platform: 'twitch',
  key: `user${n}`,
  ref: { kind: 'login', value: `user${n}` },
  name: `user${n}`,
  lastRefresh,
});

describe('alertes', () => {
  test('direct Twitch : seulement au passage hors ligne → en ligne', () => {
    const account = { id: 'twitch-a', name: 'a' };
    const live = { online: true, since: '2026-05-04T10:00:00.000Z', title: null, category: null };
    assert.equal(liveAlert(account, undefined, live), null, 'premier relevé');
    assert.equal(liveAlert(account, { online: true }, live), null);
    assert.equal(liveAlert(account, { online: false }, null), null);
    assert.equal(liveAlert(account, { online: false }, live).key, 'live:twitch-a:2026-05-04T10:00:00.000Z');
  });

  test('objectif de publication : à partir du jeudi, et seulement si les dates sont connues', () => {
    const goal = (now, published, perWeek = 7) => {
      const account = { id: 'youtube-a', name: 'a', postGoal: { perWeek }, lastVideoRefresh: iso(now) };
      const videos = published.map((p, i) => ({ id: `v${i}`, published: p === null ? null : iso(p), updatedAt: iso(now) }));
      return goalReminder({ account, videos, now });
    };
    assert.equal(goal(at(6), [at(1)]), null, 'mercredi');
    assert.equal(goal(at(7), [at(1)]).key, 'goalweek:youtube-a:2026-05-04');
    assert.equal(goal(at(7), [at(1)]).key, goal(at(9), [at(1)]).key, 'une par semaine');
    assert.equal(goal(at(7), [at(4), at(5), at(6), at(7, 10)]), null, 'dans les temps');
    assert.equal(goal(at(7), [at(1), null]), null, 'date inconnue');
    assert.equal(goal(at(7), []), null, 'aucune vidéo');
    assert.equal(goal(at(7), [at(1)], 0), null);
  });

  test('textes en anglais, le titre d’un direct reste tel quel', () => {
    setLanguage('en');
    try {
      assert.deepEqual(translateAlert({ type: 'live', title: 'a est en direct', body: '12 abonnés.' }), { title: 'a is live', body: '12 abonnés.' });
      assert.deepEqual(translateAlert({ type: 'goal', title: 'Objectif de publication : a est en retard', body: '1 vidéo(s) publiée(s) cette semaine, objectif : 3.' }), {
        title: 'Publishing goal: a is behind',
        body: '1 video(s) published this week, goal: 3.',
      });
    } finally {
      setLanguage('fr');
    }
  });

  test('onAlerts reçoit les nouvelles alertes, dont le passage en direct', async () => {
    const state = {};
    await withTracker(async ({ store, tracker }) => {
      const offered = [];
      const add = store.addAlerts;
      store.addAlerts = (list, t) => (offered.push(...list), add.call(store, list, t));
      const got = [];
      tracker.onAlerts(() => {
        throw new Error('un écouteur en panne ne gêne pas les autres');
      });
      tracker.onAlerts((list) => got.push(...list));
      store.addAccount(twitchAccount(1));
      await tracker.refreshAccount('twitch-user1');
      state.uptime = '5 minutes';
      await tracker.refreshAccount('twitch-user1');
      assert.equal(offered.filter((a) => a.type === 'live').length, 1);
      assert.match(offered.find((a) => a.type === 'live').key, /^live:twitch-user1:/);

      store.addIdea({ id: 'i1', text: 'tourner', date: '2026-05-04', done: false });
      await tracker.checkDaily(at(4));
      assert.deepEqual(got.filter((a) => a.type === 'idea').map((a) => a.key), ['idea:i1:2026-05-04']);
    }, state);
  });
});

describe('tout actualiser', () => {
  test('15 comptes Twitch au plus, les plus anciens d’abord', async () => {
    await withTracker(async ({ store, tracker, net }) => {
      const total = TWITCH_PER_PASS + 3;
      // user0 is the most recently read, the last one the oldest
      for (let n = 0; n < total; n++) store.addAccount(twitchAccount(n, iso(Date.now() - DAY - n * 1000)));
      const first = await tracker.refreshAll();
      assert.equal(first.ok, TWITCH_PER_PASS);
      const read = () => new Set(net.calls.map((u) => u.split('/').pop()));
      assert.ok(read().has(`user${total - 1}`) && !read().has('user0'));
      assert.ok(net.calls.length < 100);
      net.calls.length = 0;
      assert.equal((await tracker.refreshAll()).ok, 0, 'la fenêtre de requêtes est pleine');
      assert.deepEqual(net.calls, []);
    });
  });
});

describe('miniatures orphelines', () => {
  test('supprime seulement les miniatures vieilles que rien ne cite', async () => {
    await withTracker(async ({ dir, store, tracker }) => {
      const folder = path.join(dir, 'media');
      const old = new Date(Date.now() - 2 * DAY);
      const put = async (name, when = old) => {
        await writeFile(path.join(folder, name), JPEG);
        await utimes(path.join(folder, name), when, when);
      };
      const kept = ['youtube-a_v_1.img', 'youtube-a_v_1_old.img', 'youtube-a_v_1_new.img', 'youtube-a_avatar.img', 'watch_youtube-abcde.img', 'watch_youtube-abcde_123.img', 'autre.img'];
      for (const name of [...kept, 'youtube-a_v_2.img', 'watch_youtube-zzzzz.img']) await put(name);
      await put('youtube-a_v_3.img', new Date());

      store.addAccount({ id: 'youtube-a', platform: 'youtube', avatar: 'youtube-a_avatar.img' });
      store.upsertVideos('youtube-a', [{ id: '1', title: 't', thumb: 'youtube-a_v_1.img', thumbChange: { from: 'youtube-a_v_1_old.img', to: 'youtube-a_v_1_new.img' }, stats: {} }], iso(Date.now()));
      store.addWatch({ id: 'youtube-abcde', platform: 'youtube', ref: { videoId: 'abcde' } });
      await tracker.checkDaily();
      assert.deepEqual((await readdir(folder)).sort(), [...kept, 'youtube-a_v_3.img'].sort());
    });
  });
});
