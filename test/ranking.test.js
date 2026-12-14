import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankGroups, rankingHtml } from '../public/lib/ranking.js';

const acc = (id, group, d7, d30, extra = {}) => ({
  id,
  name: id,
  platform: 'youtube',
  group,
  summary: {
    latest: { followers: 1000 },
    deltas: { followers: { d7: d7 == null ? null : { abs: d7, pct: d7 / 1000, partial: false }, d30: d30 == null ? null : { abs: d30, pct: d30 / 1000, partial: true } } },
  },
  ...extra,
});

test('chaque groupe est classé à part, le plus gros gain en premier, sans mesure à la fin', () => {
  const groups = rankGroups([acc('a', 'mine', 5, 90), acc('b', 'mine', null, null), acc('c', 'mine', 20, 30), acc('r', 'rival', -3, 1), acc('x', undefined, 500, 500)]);
  assert.deepEqual(groups.map((g) => g.group), ['mine', 'rival']);
  assert.deepEqual(groups[0].rows.map((r) => [r.id, r.rank]), [['c', 1], ['a', 2], ['b', null]]);
  assert.equal(groups[0].rows[0].d7.pct, 0.02);
});

test('le classement sur 30 jours change l’ordre ; les ex æquo partagent le rang', () => {
  const [mine] = rankGroups([acc('a', 'mine', 5, 90), acc('b', 'mine', 20, 30), acc('c', 'mine', 1, 30)], 'd30');
  assert.deepEqual(mine.rows.map((r) => [r.id, r.rank]), [['a', 1], ['b', 2], ['c', 2]]);
});

test('le panneau échappe les noms, n’a pas d’attribut style, et disparaît sans groupe', () => {
  const html = rankingHtml([acc('a', 'mine', 5, 9, { name: '<img src=x>' })]);
  assert.ok(html.includes('&lt;img src=x&gt;'));
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes(' style='));
  assert.ok(html.includes('Suivi plus court'));
  assert.equal(rankingHtml([acc('a', undefined, 5, 9)]), '');
});
