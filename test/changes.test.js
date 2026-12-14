// Title and thumbnail changes: what counts, what is stored, and the views around a change.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openStore, normalizeDb } from '../src/store.js';
import { createMedia, imageHash } from '../src/media.js';
import { createTracker } from '../src/tracker.js';
import { compareTitles, changeEffects, rateBefore, MAX_CHANGES } from '../public/lib/changes.js';
import { changesPanelHtml } from '../public/lib/changes-ui.js';
import { JPEG, CHANNEL_ID, ytAboutHtml, ytRss, fakeNet, silentLog } from './helpers.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 10, 1);
const at = (ms) => new Date(T0 + ms).toISOString();
const ID = 'youtube-UCchanges000000000000000';

const withDir = async (fn) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'statsp-changes-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

describe('what is a title change', () => {
  const changed = (a, b) => compareTitles(a, b).changed;

  test('a new wording is a change, spacing is not', () => {
    assert.equal(changed('Mon titre', 'Un autre titre'), true);
    assert.equal(changed('Mon titre (partie 1)', 'Mon titre'), true);
    assert.equal(changed('Mon  titre ', 'Mon titre'), false);
  });

  test('empty, placeholder or cut titles are bad readings and keep the stored one', () => {
    for (const bad of ['', '   ', null, '(sans description)', 'Sans titre', 'Ma grande vid', 'Ma grande…', 'Ma grande...']) {
      assert.deepEqual(compareTitles('Ma grande vidéo', bad), { title: 'Ma grande vidéo', changed: false }, String(bad));
    }
  });

  test('a fuller reading after a cut one replaces it without a change', () => {
    assert.deepEqual(compareTitles('Ma grande…', 'Ma grande vidéo'), { title: 'Ma grande vidéo', changed: false });
  });
});

describe('views around a change', () => {
  const history = [
    { t: at(0), views: 0 },
    { t: at(DAY), views: 100 },
    { t: at(2 * DAY), views: 200 },
    { t: at(3 * DAY), views: 700 },
    { t: at(4 * DAY), views: 1200 },
    { t: at(20 * DAY), views: 1300 },
  ];
  const change = { t: at(2 * DAY), kind: 'title', from: 'a', to: 'b', views: 200, before: 100 };

  test('before and after rates, over 7 days at most', () => {
    assert.equal(rateBefore(history, at(2 * DAY)), 100);
    const [e] = changeEffects({ changes: [change], history });
    assert.equal(e.after, 500);
    assert.equal(e.ratio, 5);
  });

  test('the next change ends the period; too soon gives no figure', () => {
    const second = { t: at(3 * DAY), kind: 'thumb', from: null, to: null, views: 700, before: 500 };
    const [newest, oldest] = changeEffects({ changes: [change, second], history });
    assert.equal(oldest.after, 500);
    assert.equal(newest.kind, 'thumb');
    const [soon] = changeEffects({ changes: [change], history: [{ t: at(2 * DAY + HOUR), views: 210 }] });
    assert.equal(soon.after, null);
  });

  test('panel: escaped, no style attribute', () => {
    const html = changesPanelHtml([{ title: '<b>', url: 'javascript:1', history, changes: [{ ...change, from: '<img>' }] }]);
    assert.match(html, /&lt;img&gt;/);
    assert.doesNotMatch(html, /style=|javascript:/);
    assert.equal(changesPanelHtml([]), '');
    assert.match(changesPanelHtml([{ title: 'x' }]), /Aucun changement/);
  });
});

describe('storage', () => {
  test('old backups have no changes; damaged entries are dropped', () => {
    const account = { id: ID, platform: 'youtube', ref: { kind: 'channel', value: 'x' } };
    const videos = { [ID]: [{ id: 'old' }, { id: 'bad', changes: [null, { t: 'x', kind: 'title' }, { t: at(0), kind: 'thumb', from: '../x', to: 'a.img' }], thumbHash: 'zz' }] };
    const [old, bad] = normalizeDb({ accounts: [account], videos }).videos[ID];
    assert.deepEqual(old.changes, []);
    assert.equal(bad.changes.length, 1);
    assert.equal(bad.changes[0].from, null);
    assert.equal(bad.thumbHash, undefined);
  });

  test('changes are noted with the views, capped, kept by export and import', () =>
    withDir(async (dir) => {
      const store = await openStore(dir);
      store.addAccount({ id: ID, platform: 'youtube', ref: { kind: 'channel', value: 'x' }, notes: [] });
      for (let i = 0; i < MAX_CHANGES + 5; i++) store.upsertVideos(ID, [{ id: 'v', title: `titre ${i}`, stats: { views: i * 10 } }], at(i * DAY));
      const [v] = store.videos(ID);
      assert.equal(v.changes.length, MAX_CHANGES);
      assert.deepEqual([v.changes.at(-1).from, v.changes.at(-1).to, v.changes.at(-1).views], ['titre 23', 'titre 24', 240]);
      assert.equal(v.changes.at(-1).before, 10);
      store.upsertVideos(ID, [{ id: 'v', title: '', stats: { views: 260 } }], at(30 * DAY));
      assert.equal(v.title, 'titre 24');
      assert.equal(normalizeDb(store.exportData()).videos[ID][0].changes.length, MAX_CHANGES);
    }));
});

describe('thumbnails through the tracker', () => {
  const image = (n) => Buffer.concat([JPEG, Buffer.from([n])]);

  test('same address, new bytes: one download a day, only under 30 days', () =>
    withDir(async (dir) => {
      let picture = 1;
      const published = new Date(Date.now() - 2 * DAY).toISOString();
      const old = new Date(Date.now() - 90 * DAY).toISOString();
      const net = fakeNet([
        [/\/about/, () => ytAboutHtml()],
        [/feeds\/videos\.xml/, () => ytRss([
          { id: 'newvideo001', title: 'Récente', published, views: 100, likes: 1 },
          { id: 'oldvideo001', title: 'Ancienne', published: old, views: 100, likes: 1 },
        ])],
        [/i\.ytimg\.com/, () => image(picture)],
        ['https://yt3.example', image(0)],
      ]);
      const store = await openStore(dir);
      const media = await createMedia(path.join(dir, 'media'), net);
      const tracker = createTracker({ store, net, media, log: silentLog, betweenAccountsMs: 0 });
      const account = await tracker.addAccount('youtube', `https://www.youtube.com/channel/${CHANNEL_ID}`);
      const video = (id) => store.videos(account.id).find((v) => v.id === id);
      const downloads = () => net.calls.filter((u) => u.includes('ytimg')).length;
      assert.equal(downloads(), 2);
      assert.equal(video('newvideo001').thumbHash, await imageHash(image(1)));
      assert.equal(video('oldvideo001').thumbHash, undefined);
      const first = video('newvideo001').thumb;

      picture = 2;
      await tracker.refreshAccount(account.id, { full: true });
      assert.equal(downloads(), 2, 'checked less than a day ago');

      video('newvideo001').thumbAt = new Date(Date.now() - 2 * DAY).toISOString();
      await tracker.refreshAccount(account.id, { full: true });
      assert.equal(downloads(), 3);
      const v = video('newvideo001');
      assert.equal(v.changes.length, 1);
      assert.deepEqual([v.changes[0].kind, v.changes[0].from, v.changes[0].to], ['thumb', first, v.thumb]);
      assert.deepEqual((await media.read(first)).buf, image(1));
      assert.deepEqual((await media.read(v.thumb)).buf, image(2));

      v.thumbAt = new Date(Date.now() - 2 * DAY).toISOString();
      await tracker.refreshAccount(account.id, { full: true });
      assert.equal(video('newvideo001').changes.length, 1, 'same bytes, no change');
      assert.equal(video('newvideo001').thumb, v.thumb);

      // data from before this feature: the reference is taken without noting a change
      delete v.thumbHash;
      delete v.thumbAt;
      picture = 3;
      await tracker.refreshAccount(account.id, { full: true });
      assert.equal(video('newvideo001').changes.length, 1);
      assert.equal(video('newvideo001').thumbHash, await imageHash(image(3)));
    }));
});
