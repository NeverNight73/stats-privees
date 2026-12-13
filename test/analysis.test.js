// Video analysis: score of each video (views ÷ a usual video of the account).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { videoScores, topVideos, SCORE_MIN_VIDEOS, titleInsights, hashtagsOf, TITLE_MIN_VIDEOS, comparePeriods, interpolateAt, periodStats } from '../public/lib/metrics.js';
import { createApp } from '../server.js';
import { fakeNet, silentLog } from './helpers.js';

const NOW = Date.UTC(2026, 10, 28, 12);
const DAY = 86400000;
let seq = 0;
const vid = (views, { daysAgo = 5, isShort = false } = {}) => ({ id: `v${++seq}`, title: `Vidéo ${seq}`, isShort, published: new Date(NOW - daysAgo * DAY).toISOString(), stats: { views } });

describe('front-end files', () => {
  // The page scripts cannot run under Node (they need a browser), but they must at least parse:
  // a duplicate top-level name in app.js once blanked the whole dashboard.
  test('every public module parses as an ES module', async () => {
    const pub = fileURLToPath(new URL('../public/', import.meta.url));
    const files = [...(await readdir(pub)).filter((f) => f.endsWith('.js')), ...(await readdir(path.join(pub, 'lib'))).map((f) => `lib/${f}`)];
    assert.ok(files.includes('app.js'));
    for (const f of files) execFileSync(process.execPath, ['--check', path.join(pub, f)], { stdio: 'pipe' });
  });
});

describe('compare two periods', () => {
  const local = (...a) => new Date(...a).getTime();

  test('week, month, 30 days and one year ago: previous period has the same length', () => {
    const now = local(2026, 10, 26, 15, 0); // Thursday 26 Nov 2026, 15:00 local
    const w = comparePeriods('week', now);
    assert.equal(w.current.start, local(2026, 10, 23), 'Monday 00:00');
    assert.equal(w.previous.start, local(2026, 10, 16));
    assert.equal(w.previous.end, local(2026, 10, 19, 15, 0), 'same weekday and hour last week');
    const m = comparePeriods('month', now);
    assert.equal(m.current.start, local(2026, 10, 1));
    assert.equal(m.previous.start, local(2026, 9, 1));
    assert.equal(m.previous.end, local(2026, 9, 26, 15, 0));
    const march31 = comparePeriods('month', local(2026, 2, 31, 10, 0));
    assert.equal(march31.previous.end, local(2026, 1, 28, 10, 0), 'February has no 31st');
    const d30 = comparePeriods('30d', now);
    assert.equal(d30.current.end - d30.current.start, 30 * DAY);
    assert.equal(d30.previous.end, d30.current.start);
    const y = comparePeriods('year', now);
    assert.equal(y.previous.end, local(2025, 10, 26, 15, 0));
    assert.equal(comparePeriods('nope', now).kind, '30d');
  });

  test('value between two readings is read on the line joining them', () => {
    const t0 = Date.UTC(2026, 10, 1);
    const snaps = [
      { t: new Date(t0).toISOString(), followers: 100 },
      { t: new Date(t0 + 10 * DAY).toISOString(), followers: 200, views: 5 },
    ];
    assert.equal(interpolateAt(snaps, 'followers', t0 + 5 * DAY), 150);
    assert.equal(interpolateAt(snaps, 'followers', t0 - 1), null, 'before tracking started');
    assert.equal(interpolateAt(snaps, 'followers', t0 + 15 * DAY), 200, 'shortly after the last reading');
    assert.equal(interpolateAt(snaps, 'followers', t0 + 20 * DAY), null, 'more than a week after the last reading');
    assert.equal(interpolateAt(snaps, 'views', t0 + 5 * DAY), null, 'missing field before its first value');
  });

  test('gains of a period, tracking started mid-period, best video posted in it', () => {
    const t0 = Date.UTC(2026, 10, 1);
    const snaps = [0, 10, 20].map((d, i) => ({ t: new Date(t0 + d * DAY).toISOString(), followers: 1000 + i * 100, views: 50000 + i * 5000, videos: 40 + i * 2 }));
    const videos = [
      { id: 'a', title: 'A', published: new Date(t0 + 12 * DAY).toISOString(), stats: { views: 10 } },
      { id: 'b', title: 'B', published: new Date(t0 + 14 * DAY).toISOString(), stats: { views: 10 } },
      { id: 'c', title: 'C', published: new Date(t0 + 2 * DAY).toISOString(), stats: { views: 10 } },
    ];
    const scores = new Map([
      ['a', { score: 1.2 }],
      ['b', { score: 2.5 }],
      ['c', { score: 9 }],
    ]);
    const full = periodStats(snaps, videos, { start: t0 + 10 * DAY, end: t0 + 20 * DAY }, { reach: 'views', scores });
    assert.deepEqual(full.gains.followers, { value: 100, since: null });
    assert.deepEqual(full.gains.views, { value: 5000, since: null });
    assert.deepEqual(full.gains.videos, { value: 2, since: null });
    assert.equal(full.best.id, 'b', 'best score among videos published in the period only');
    assert.equal(full.bestScore, 2.5);
    const early = periodStats(snaps, videos, { start: t0 - 5 * DAY, end: t0 + 5 * DAY }, { reach: 'views', scores });
    assert.deepEqual(early.gains.followers, { value: 50, since: t0 }, 'counted from the first reading');
    const lastDay = periodStats(snaps, videos, { start: t0 - 29 * DAY, end: t0 + DAY }, { reach: 'views', scores });
    assert.equal(lastDay.gains.followers, null, 'one day of a 30-day period is not enough to compare');
    const before = periodStats(snaps, videos, { start: t0 - 40 * DAY, end: t0 - 30 * DAY }, { reach: 'views', scores });
    assert.equal(before.gains.followers, null, 'nothing known then');
    assert.equal(before.best, null);
  });
});

describe('titles', () => {
  const scored = (rows) => {
    const videos = rows.map(([title, score], i) => ({ id: `t${i}`, title, stats: { views: score * 100 } }));
    const scores = new Map(videos.map((v, i) => [v.id, { score: rows[i][1] }]));
    return { videos, scores };
  };

  test('hashtags: lowercase, unique, without #shorts', () => {
    assert.deepEqual(hashtagsOf('Mon chat #Chat #fyp #chat #Shorts #short'), ['chat', 'fyp']);
    assert.deepEqual(hashtagsOf('Rien ici'), []);
  });

  test('needs 8 scored videos', () => {
    const { videos, scores } = scored(Array.from({ length: TITLE_MIN_VIDEOS - 1 }, (_, i) => [`Titre ${i}`, 1]));
    const r = titleInsights(videos, scores);
    assert.equal(r.ready, false);
    assert.equal(r.sample, 7);
    videos.push({ id: 'young', title: 'Trop récente ?', stats: { views: 1 } }); // no score: not counted
    assert.equal(titleInsights(videos, scores).sample, 7);
  });

  test('questions double the score: compared with and without, tip first', () => {
    const { videos, scores } = scored([
      ['Pourquoi ça marche ?', 2],
      ['Tu savais ça ?', 2.2],
      ['On essaie ?', 1.8],
      ['Petite vidéo', 1],
      ['Une journée à Lyon', 0.9],
      ['Mon setup', 1.1],
      ['Le montage', 1],
      ['Tuto rapide', 0.8],
    ]);
    const r = titleInsights(videos, scores);
    assert.equal(r.ready, true);
    const q = r.features.find((f) => f.id === 'question');
    assert.equal(q.n, 3);
    assert.equal(q.nWithout, 5);
    assert.equal(q.ratio, 2);
    assert.equal(r.tips[0].id, 'question');
    assert.equal(r.tips[0].good, true);
    const personal = r.features.find((f) => f.id === 'personal');
    assert.equal(personal.n, 1, '"Mon setup"');
    assert.equal(personal.ratio, null, 'fewer than 3 videos with it: not compared');
  });

  test('feature detection: numbers ignore hashtags, caps need a whole word, emoji, personal words', () => {
    const rows = [
      ['TOP 7 des apps', 1],
      ['Le guide COMPLET', 1],
      ['Unboxing 📦', 1],
      ['J’ai testé', 1],
      ['Vlog #2026', 1],
      ['Mai à Paris', 1],
      ['Mon avis (honnête)', 1],
      ['La fin !', 1],
    ];
    const { videos, scores } = scored(rows);
    const r = titleInsights(videos, scores);
    const n = (id) => r.features.find((f) => f.id === id)?.n ?? 0;
    assert.equal(n('number'), 1, 'only "TOP 7": #2026 is a hashtag');
    assert.equal(n('caps'), 2, 'TOP and COMPLET, not "Mai"');
    assert.equal(n('emoji'), 1);
    assert.equal(n('personal'), 2, 'J’ai and Mon');
    assert.equal(n('brackets'), 1);
    assert.equal(n('exclaim'), 1);
    assert.equal(n('hashtag'), 1);
  });

  test('length buckets and hashtags used in 3 videos or more', () => {
    const long = 'x'.repeat(70);
    const { videos, scores } = scored([
      ['Court #chat', 3],
      ['Court aussi #chat', 3],
      ['Encore court #chat', 3],
      [`${long} #chien`, 1],
      [`${long} bis #chien`, 1],
      [`${long} ter #chien`, 1],
      ['Un titre de longueur moyenne, assez descriptif', 2],
      ['Un autre titre de longueur moyenne pour tester', 2],
    ]);
    const r = titleInsights(videos, scores);
    assert.deepEqual(
      r.lengths.map((l) => [l.label.split(' ')[0], l.n]),
      [
        ['Court', 3],
        ['Moyen', 2],
        ['Long', 3],
      ],
    );
    assert.equal(r.bestLength.label.split(' ')[0], 'Court');
    assert.deepEqual(
      r.hashtags.map((h) => [h.tag, h.n, h.median]),
      [
        ['chat', 3, 3],
        ['chien', 3, 1],
      ],
    );
  });
});

describe('video score', () => {
  test('needs 5 videos older than 48 h; younger ones wait', () => {
    const few = [vid(100), vid(200), vid(300), vid(400), vid(900, { daysAgo: 1 })];
    const r = videoScores(few, { platform: 'tiktok', now: NOW });
    assert.equal(SCORE_MIN_VIDEOS, 5);
    assert.equal(r.ready, false);
    assert.equal(r.sample, 4);
    assert.equal(r.scores.size, 0);
  });

  test('views ÷ median of mature videos; a 1-day-old video has no score yet', () => {
    const list = [vid(100), vid(200), vid(300), vid(400), vid(500), vid(1400), vid(5000, { daysAgo: 1 })];
    const r = videoScores(list, { platform: 'tiktok', now: NOW });
    assert.equal(r.ready, true);
    assert.equal(r.median, 350);
    assert.equal(r.scores.get(list[5].id).score, 4);
    assert.equal(r.scores.get(list[0].id).score, 100 / 350);
    assert.deepEqual(r.scores.get(list[6].id), { score: null, young: true });
    assert.deepEqual(
      topVideos(list, r.scores, 3).map((v) => v.stats.views),
      [1400, 500, 400],
      'best first, young video left out',
    );
  });

  test('YouTube: Shorts compared with Shorts when each format has 3 mature videos', () => {
    const shorts = [vid(1000, { isShort: true }), vid(2000, { isShort: true }), vid(3000, { isShort: true })];
    const longs = [vid(100), vid(200), vid(300)];
    const r = videoScores([...shorts, ...longs], { platform: 'youtube', now: NOW });
    assert.deepEqual(r.scores.get(shorts[1].id), { score: 1, ref: 2000, kind: 'short' });
    assert.deepEqual(r.scores.get(longs[1].id), { score: 1, ref: 200, kind: 'long' });
    const twoShorts = [vid(1000, { isShort: true }), vid(2000, { isShort: true }), vid(100), vid(200), vid(300)];
    const r2 = videoScores(twoShorts, { platform: 'youtube', now: NOW });
    assert.equal(r2.scores.get(twoShorts[0].id).kind, 'all', 'too few Shorts: compared with all videos');
    assert.equal(r2.scores.get(twoShorts[2].id).kind, 'long');
  });

  test('archived videos are scored against the current videos', () => {
    const current = [vid(100), vid(200), vid(300), vid(400), vid(500)];
    const old = vid(900, { daysAgo: 60 });
    const r = videoScores(current, { platform: 'tiktok', now: NOW, targets: [...current, old] });
    assert.equal(r.median, 300);
    assert.equal(r.scores.get(old.id).score, 3);
  });

  test('videos CSV export has a score column', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'statsp-score-'));
    const id = 'tiktok-6800000000000000099';
    const at = new Date().toISOString();
    const now = Date.now();
    const videos = [100, 200, 300, 400, 500, 1500].map((views, i) => ({ id: `7${i}00000000000000000`, title: `clip ${i}`, url: `https://www.tiktok.com/@x/video/7${i}`, published: new Date(now - (i + 3) * DAY).toISOString(), stats: { views }, history: [], updatedAt: at }));
    await writeFile(path.join(dir, 'db.json'), JSON.stringify({ accounts: [{ id, platform: 'tiktok', ref: { kind: 'user', value: 'x' }, name: 'x', lastRefresh: at, lastVideoRefresh: at }], videos: { [id]: videos } }));
    const app = await createApp({ dataDir: dir, net: fakeNet([]), autoSchedule: false, log: silentLog, lanInterfaces: () => [] });
    try {
      await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
      const csv = await (await fetch(`http://127.0.0.1:${app.server.address().port}/api/accounts/${id}/videos.csv`)).text();
      const [head, ...rows] = csv.replace(/^﻿/, '').trim().split('\r\n');
      assert.ok(head.split(';').includes('score'));
      const col = head.split(';').indexOf('score');
      const best = rows.find((r) => r.includes('clip 5'));
      assert.equal(best.split(';')[col], '4,29', '1500 ÷ 350');
    } finally {
      await app.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
