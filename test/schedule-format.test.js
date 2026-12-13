import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { accountDueAt, nextDueAt } from '../src/tracker.js';
import { axisLabels, compact, signed, signedPct, full, esc, safeUrl, relTime } from '../public/lib/format.js';

const H = 3600000;
const T = Date.UTC(2026, 10, 23, 12);
const iso = (ms) => new Date(ms).toISOString();

describe('auto-refresh schedule', () => {
  test('due one interval after the last success', () => {
    assert.equal(accountDueAt({ lastRefresh: iso(T) }, 6), T + 6 * H);
  });
  test('after a failure: retry within 1 h, never immediately', () => {
    const a = { lastRefresh: iso(T - 10 * H), lastError: { at: iso(T), message: 'captcha' } };
    assert.equal(accountDueAt(a, 6), T + H);
    assert.equal(accountDueAt(a, 0.5), T + 0.5 * H);
  });
  test('an old error does not matter once a refresh succeeded', () => {
    assert.equal(accountDueAt({ lastRefresh: iso(T), lastError: { at: iso(T - H) } }, 6), T + 6 * H);
  });
  test('never refreshed = due now; nothing to schedule without accounts or when disabled', () => {
    assert.equal(accountDueAt({}, 6), 6 * H);
    assert.equal(nextDueAt([], 6), null);
    assert.equal(nextDueAt([{ lastRefresh: iso(T) }], 0), null);
    assert.equal(nextDueAt([{ lastRefresh: iso(T) }, { lastRefresh: iso(T - 5 * H) }], 6), T + H);
  });
});

describe('format', () => {
  const clean = (s) => s.replace(/[  ]/g, ' ');
  test('axis labels stay distinct when compact() would merge them', () => {
    const ticks = [162_600_000, 162_650_000, 162_700_000, 162_750_000, 162_800_000];
    assert.equal(new Set(ticks.map(compact)).size < ticks.length, true, 'compact merges them');
    const labels = axisLabels(ticks).map(clean);
    assert.equal(new Set(labels).size, ticks.length);
    assert.deepEqual(labels, ['162,60 M', '162,65 M', '162,70 M', '162,75 M', '162,80 M']);
    assert.deepEqual(axisLabels([0, 50000, 100000]).map(clean), ['0', '50 k', '100 k']);
    assert.deepEqual(axisLabels([0, 2000, 4000]).map(clean), ['0', '2 000', '4 000']);
  });
  test('numbers', () => {
    assert.equal(clean(full(1234567)), '1 234 567');
    assert.equal(clean(compact(9999)), '9 999');
    assert.equal(clean(compact(528_000_000)), '528 M');
    assert.equal(full(null), '—');
    assert.equal(clean(signed(-1500)), '−1 500');
    assert.equal(signed(0), '±0');
    assert.equal(clean(signedPct(0.0123, 1)), '+1,2 %');
  });
  test('relative time', () => {
    const now = Date.now();
    assert.equal(relTime(iso(now - 10_000), now), 'à l’instant'.replace('’', "'"));
    assert.match(relTime(iso(now - 3 * H), now), /il y a 3 heures/);
    assert.match(relTime(iso(now + 6 * H), now), /dans 6 heures/);
    assert.equal(relTime('nope'), '—');
  });
  test('escaping and safe links', () => {
    assert.equal(esc('<img src=x onerror="a()">&\''), '&lt;img src=x onerror=&quot;a()&quot;&gt;&amp;&#39;');
    assert.equal(safeUrl('javascript:alert(1)'), '#');
    assert.equal(safeUrl('https://www.tiktok.com/@a'), 'https://www.tiktok.com/@a');
    assert.equal(safeUrl('not a url'), '#');
  });
});
