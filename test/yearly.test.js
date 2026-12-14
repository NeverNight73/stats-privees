import { test } from 'node:test';
import assert from 'node:assert/strict';
import { yearlyReview, availableYears } from '../public/lib/yearly.js';
import { yearlyHtml } from '../public/lib/yearly-ui.js';

const at = (y, m, d) => new Date(y, m - 1, d, 12).toISOString();
const snap = (t, followers, views = null) => ({ t, followers, views, likes: null });
const video = (id, published, views) => ({ id, title: id, url: 'https://example.com/v', published, stats: { views, likes: 1 } });
const item = (snapshots, videos = [], account = {}) => ({
  account: { id: 'a', name: 'Chaîne', platform: 'youtube', addedAt: snapshots[0]?.t, ...account },
  snapshots,
  videos,
});
const NOW = new Date(2027, 5, 1).getTime();

const fullYear = () => [
  snap(at(2025, 12, 31), 100, 1000),
  snap(at(2026, 1, 31), 110, 1100),
  snap(at(2026, 2, 28), 160, 1500),
  snap(at(2026, 3, 31), 150, 1600),
  snap(at(2026, 12, 30), 400, 5000),
];

test('année complète : gain, meilleur mois et meilleure vidéo de l’année', () => {
  const r = yearlyReview([item(fullYear(), [video('vieille', at(2025, 5, 1), 9999), video('petite', at(2026, 2, 1), 10), video('top', at(2026, 6, 1), 800)])], 2026, { now: NOW });
  assert.equal(r.partial, false);
  assert.equal(r.ongoing, false);
  assert.equal(r.totals.followers, 300);
  assert.equal(r.totals.videos, 2);
  assert.equal(r.bestMonth.name, 'février');
  assert.equal(r.bestMonth.gain, 50);
  assert.equal(r.months[2].gain, -10);
  assert.equal(r.months[11].gain, null, 'après des mois sans relevé, le gain n’est attribué à aucun mois');
  assert.equal(r.bestVideo.title, 'top');
  assert.equal(r.accounts[0].reachGain, 4000);
});

test('suivi commencé en cours d’année : bilan partiel', () => {
  const r = yearlyReview([item([snap(at(2026, 9, 1), 50), snap(at(2026, 10, 1), 80)])], 2026, { now: NOW });
  assert.equal(r.partial, true);
  assert.deepEqual(r.reasons, ['tracking']);
  assert.equal(r.totals.followers, 30);
  assert.match(yearlyHtml(r), /Bilan partiel/);
});

test('historique tronqué par keepDays : partiel seulement si la coupe touche l’année', () => {
  const data = [item([snap(at(2026, 11, 20), 300), snap(at(2026, 12, 14), 320)], [], { addedAt: at(2025, 1, 1) })];
  const now = new Date(2026, 11, 14, 18).getTime();
  assert.deepEqual(yearlyReview(data, 2026, { keepDays: 30, now }).reasons, ['keepDays']);
  const kept = yearlyReview([item([snap(at(2025, 12, 31), 100), snap(at(2026, 12, 1), 300)])], 2026, { keepDays: 365, now });
  assert.equal(kept.partial, false);
  assert.equal(kept.ongoing, true);
});

test('les concurrents sont exclus ; « Mes comptes » prime ; année vide', () => {
  const rows = [snap(at(2025, 12, 31), 0), snap(at(2026, 6, 1), 10)];
  const items = [item(rows, [], { id: 'm', group: 'mine' }), item(rows, [], { id: 'r', group: 'rival' }), item(rows, [], { id: 'n' })];
  assert.deepEqual(yearlyReview(items, 2026, { now: NOW }).accounts.map((a) => a.id), ['m']);
  assert.deepEqual(yearlyReview(items.slice(1), 2026, { now: NOW }).accounts.map((a) => a.id), ['n']);
  const empty = yearlyReview(items, 2020, { now: NOW });
  assert.equal(empty.empty, true);
  assert.match(yearlyHtml(empty), /Aucun relevé/);
  assert.deepEqual(availableYears(items), [2026, 2025]);
});

test('le HTML échappe les textes et n’a pas d’attribut style', () => {
  const v = { ...video('x', at(2026, 2, 1), 10), title: '<script>', url: 'javascript:alert(1)' };
  const html = yearlyHtml(yearlyReview([item(fullYear(), [v], { name: '"><b>' })], 2026, { now: NOW }), { years: [2026, 2025] });
  assert.ok(!html.includes('<script>') && !html.includes('<b>') && !html.includes('javascript:'));
  assert.ok(!html.includes(' style='));
  assert.ok(html.includes('#/annee/2025'));
});
