import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { drawShareImage, shareModel, weekProgress, weekStart } from '../public/lib/share-image.js';

const account = (name, followers, d7, d30) => ({
  name,
  platform: 'youtube',
  summary: { latest: { followers }, deltas: { followers: { d7: d7 == null ? null : { abs: d7 }, d30: d30 == null ? null : { abs: d30 } } } },
});

function fakeCanvas() {
  const texts = [];
  const g = new Proxy({ fillText: (value) => texts.push(value) }, { get: (o, k) => o[k] ?? (() => {}) });
  return { texts, getContext: () => g };
}

describe('image à partager', () => {
  it('classe par abonnés, garde dix comptes et totalise tous les comptes', () => {
    const model = shareModel(Array.from({ length: 12 }, (_, i) => account(`c${i}`, i * 100, 1, null)));
    assert.equal(model.rows.length, 10);
    assert.equal(model.rows[0].name, 'c11');
    assert.equal(model.hidden, 2);
    assert.deepEqual(model.total, { followers: 6600, d7: 12, d30: null, approx: false });
  });

  it('n’ajoute pas de total pour un seul compte et supporte un compte sans relevé', () => {
    const model = shareModel([{ name: 'vide', platform: 'twitch', summary: {} }]);
    assert.equal(model.total, null);
    assert.deepEqual([model.rows[0].followers, model.rows[0].d7, model.rows[0].d30], [null, null, null]);
  });

  it('écrit les noms et les gains sur l’image', () => {
    const canvas = fakeCanvas();
    drawShareImage(canvas, shareModel([account('Léa', 1500, 12, -3)]), { colors: {}, labels: { youtube: 'YouTube' }, date: '14 déc.' });
    for (const expected of ['Léa', 'YouTube', '14 déc.', '+12']) assert.ok(canvas.texts.includes(expected), `${expected} : ${canvas.texts}`);
    assert.equal(canvas.width, 2400);
    assert.ok(canvas.height > 0);
  });
});

describe('objectif de publication', () => {
  // Wednesday 16 December 2026, local time
  const now = new Date(2026, 11, 16, 15).getTime();
  const at = (day, hour) => ({ published: new Date(2026, 11, day, hour).toISOString() });

  it('commence la semaine le lundi à minuit, dimanche compris dans la précédente', () => {
    assert.equal(weekStart(now), new Date(2026, 11, 14).getTime());
    assert.equal(weekStart(new Date(2026, 11, 20, 23).getTime()), new Date(2026, 11, 14).getTime());
  });

  it('compte les vidéos publiées depuis lundi', () => {
    const videos = [at(13, 23), at(14, 0), at(16, 10), at(17, 10), { published: null }];
    assert.deepEqual(weekProgress(videos, 3, now), { done: 2, perWeek: 3, left: 1, pct: 2 / 3, reached: false });
    assert.equal(weekProgress(videos, 2, now).reached, true);
    assert.equal(weekProgress(videos, 0, now).reached, false);
  });
});
