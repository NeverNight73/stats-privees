// Growth analyses (public/lib/growth.js).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { noteEffect, evergreenVideos, viewsAtAge, speedAtAge, publishingRhythm, followersPerVideo } from '../public/lib/growth.js';

const DAY = 86400000;
const HOUR = 3600000;
const NOW = Date.UTC(2026, 10, 30);
const iso = (t) => new Date(t).toISOString();
// one reading a day for 40 days: +10 followers a day, and +100 more on the 3 days after day 20
const snaps = Array.from({ length: 41 }, (_, i) => ({ t: iso(NOW - (40 - i) * DAY), followers: 1000 + 10 * i + (i > 20 ? 100 * Math.min(i - 20, 3) : 0), views: 100 * i }));
const vid = (id, ageDays, history = []) => ({ id, title: id, published: iso(NOW - ageDays * DAY), history });

describe('growth analyses', () => {
  test('effect of a note: 7 days before against 7 days after', () => {
    const r = noteEffect(snaps, { t: iso(NOW - 20 * DAY) }, { now: NOW });
    assert.deepEqual(r.before, { followers: 70, reach: 700 });
    assert.deepEqual(r.after, { followers: 370, reach: 700 });
    const recent = noteEffect(snaps, { t: iso(NOW - 2 * DAY) }, { now: NOW });
    assert.equal(recent.after, null);
    assert.equal(recent.waitDays, 5);
  });

  test('old videos still growing, with their share of the recent gain', () => {
    const h = (a, b) => [{ t: iso(NOW - 7 * DAY), views: a }, { t: iso(NOW), views: b }];
    const r = evergreenVideos([vid('old', 90, h(100, 400)), vid('new', 5, h(0, 100)), vid('dead', 90, h(5, 5))], { now: NOW });
    assert.deepEqual(r.list.map((x) => [x.video.id, x.gain, x.share]), [['old', 300, 0.75]]);
  });

  test('views at the same age, compared with the other videos', () => {
    const at = (id, age, v1, v24) => {
      const p = NOW - age * DAY;
      return { id, title: id, published: iso(p), history: [{ t: iso(p + HOUR), views: v1 }, { t: iso(p + 23 * HOUR), views: v24 }, { t: iso(p + 25 * HOUR), views: v24 }] };
    };
    const list = [at('a', 3, 100, 1000), at('b', 4, 100, 1000), at('c', 5, 300, 2000)];
    assert.equal(viewsAtAge(list[0], DAY), 1000);
    assert.equal(viewsAtAge(vid('late', 10, [{ t: iso(NOW), views: 5 }]), HOUR), null, 'tracking started later');
    assert.deepEqual(speedAtAge(list)[2].ages.map((a) => a.ratio), [3, 2]);
  });

  test('publishing pauses and weeks with or without a video', () => {
    const r = publishingRhythm(snaps, [vid('a', 39), vid('b', 19), vid('c', 4)], { now: NOW });
    assert.equal(r.longestPauseDays, 20);
    assert.equal(r.currentPauseDays, 4);
    assert.equal(r.withVideo.weeks + r.without.weeks, 5);
    assert.ok(r.withVideo.gain > r.without.gain);
  });

  test('followers gained in the 48 h after a publication', () => {
    const r = followersPerVideo(snaps, [vid('boost', 20), vid('calm', 10), vid('tooRecent', 1)]);
    assert.deepEqual(r.map((x) => [x.video.id, x.gain]), [['boost', 220], ['calm', 20]]);
  });
});
