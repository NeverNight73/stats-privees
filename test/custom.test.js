import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHex, parseColor, contrast, readable, hueColor, accentVars } from '../public/lib/custom.js';

test('les codes couleur sont reconnus, le reste est refusé', () => {
  assert.equal(normalizeHex('#ABC'), '#aabbcc');
  assert.equal(normalizeHex(' 1e90ff '), '#1e90ff');
  for (const bad of ['', 'rouge', '#12', '#12345', 'url(x)', null]) assert.equal(normalizeHex(bad), null);
  assert.deepEqual(parseColor('rgba(255, 255, 255, 0.62)'), [255, 255, 255, 0.62]);
});

test('une couleur déjà lisible n’est pas modifiée', () => {
  assert.equal(readable('#1d4c80', ['#ffffff'], 4.5), '#1d4c80');
});

test('n’importe quelle teinte reste lisible sur fond clair et sombre', () => {
  const pages = [{ paper: '#eaecf0', panel: '#ffffff' }, { paper: '#0b0d11', panel: '#151921' }, { paper: '#fff0f6', panel: '#ffffff' }];
  const colors = ['#ffff00', '#ffffff', '#000000', ...Array.from({ length: 36 }, (_, i) => hueColor(i * 10))];
  for (const page of pages) {
    for (const color of colors) {
      const v = accentVars(color, page);
      const where = `${color} sur ${page.panel}`;
      assert.ok(contrast(v.accent, page.panel) >= 3, `accent ${where}`);
      for (const bg of [page.panel, page.paper, v['accent-wash']]) assert.ok(contrast(v['accent-ink'], bg) >= 4.5, `texte ${where}`);
      assert.ok(contrast(v['btn-fill'], '#ffffff') >= 4.5, `bouton ${where}`);
      assert.ok(contrast(v['btn-fill-hover'], '#ffffff') >= 4.5, `bouton survolé ${where}`);
    }
  }
});
