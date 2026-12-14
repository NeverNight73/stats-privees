// Records, evening recap, video ideas.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { accountRecords, dayGains } from '../public/lib/records.js';
import { detectAlerts, dailyRecap, ideaReminders } from '../src/alerts.js';
import { openStore } from '../src/store.js';
import { widgetRows } from '../public/lib/widget.js';
import { accountSummary } from '../public/lib/metrics.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const noon = new Date(2026, 5, 20, 12).getTime();
const snap = (daysAgo, followers, extra = {}) => ({ t: new Date(noon - daysAgo * DAY).toISOString(), followers, ...extra });
const account = { id: 'youtube-a', name: 'A', platform: 'youtube' };
const history = [...Array.from({ length: 10 }, (_, i) => snap(10 - i, 100 + i * 5)), snap(0, 245)];

describe('records', () => {
  it('counts a day only when the day before has a reading', () => {
    assert.deepEqual(dayGains([snap(5, 10), snap(2, 40), snap(1, 46)]).map((d) => d.gain), [6]);
  });
  it('finds the best day and the most seen video', () => {
    const r = accountRecords(history, [{ id: 'v', stats: { views: 9 }, history: [] }, { id: 'w', stats: { views: 90 }, history: [] }]);
    assert.equal(r.day.gain, 100);
    assert.equal(r.video.video.id, 'w');
    assert.equal(accountRecords([], []).day, null);
  });
  it('raises an alert when today beats every earlier day, never on rounded counts', () => {
    const run = (snaps) => detectAlerts({ account, prevFollowers: 145, snaps, videos: [], enabled: { record: true }, now: noon });
    assert.ok(run(history).some((a) => a.key.startsWith('record:day:')));
    assert.deepEqual(run(history.map((s) => ({ ...s, followersApprox: true }))), []);
  });
});

describe('evening recap', () => {
  const items = [{ account, snaps: [snap(1, 100, { views: 1000 }), snap(-0.3, 112, { views: 4000 })] }];
  const evening = new Date(2026, 5, 20, 20, 30).getTime();
  it('sums what today added', () => {
    const r = dailyRecap(items, evening, 20);
    assert.equal(r.key, 'recap:2026-06-20');
    assert.match(r.title, /\+12 abonnés/);
  });
  it('stays silent before the hour, when off, or without a reading today', () => {
    assert.equal(dailyRecap(items, noon, 20), null);
    assert.equal(dailyRecap(items, evening, 0), null);
    assert.equal(dailyRecap(items, evening + 2 * DAY, 20), null);
  });
});

describe('video ideas', () => {
  it('reminds only undone ideas planned today, and survives a reload', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'statsp-ideas-'));
    const s = await openStore(dir);
    s.addIdea({ id: 'i1', text: 'Tournoi', date: '2026-06-20' });
    s.addIdea({ id: 'i2', text: 'Plus tard', date: '2026-07-01' });
    s.addIdea({ id: 'i3', text: '   ' });
    await s.save();
    const again = await openStore(dir);
    assert.equal(again.ideas().length, 2);
    assert.deepEqual(ideaReminders(again.ideas(), noon).map((a) => a.body), ['Tournoi']);
    again.updateIdea('i1', { done: true });
    assert.deepEqual(ideaReminders(again.ideas(), noon), []);
    assert.equal(again.addAlerts(ideaReminders([{ id: 'x', text: 't', date: '2026-06-20' }], noon)).length, 1);
  });
});

describe('widget rows', () => {
  it('reads the figures from the accounts list as the server sends it', () => {
    const rows = widgetRows([{ ...account, summary: accountSummary(account, history, []) }, { name: 'vide', summary: accountSummary(account, [], []) }]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].followers, 245);
    assert.equal(rows[0].approx, false);
    assert.equal(rows[0].id, 'youtube-a');
  });
  it('puts the biggest account first and marks rounded counts', () => {
    const make = (name, followers, approx) => ({ name, summary: { latest: { followers, followersApprox: approx } } });
    const rows = widgetRows([make('petit', 10, false), make('gros', 12300, true)]);
    assert.deepEqual(rows.map((r) => [r.name, r.approx]), [['gros', true], ['petit', false]]);
  });
  it('marks a recap built on rounded counts', () => {
    const r = dailyRecap([{ account, snaps: [snap(1, 12300), snap(-0.3, 12400, { followersApprox: true })] }], new Date(2026, 5, 20, 21).getTime(), 20);
    assert.match(r.title, /≈ \+100/);
  });
});
