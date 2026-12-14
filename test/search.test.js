import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, search } from '../public/lib/search.js';

const data = {
  accounts: [
    { id: 'a/1', name: 'Le Vélo d’Élodie', handle: '@elodievelo', platform: 'youtube' },
    { id: 'b', name: 'Cuisine Œuf', handle: '@chef', platform: 'tiktok' },
  ],
  videos: [{ id: 'v1', title: 'Réparer un vélo', author: 'Élodie', platform: 'youtube' }],
  pages: [
    { hash: '#/reglages', label: 'Réglages' },
    { hash: '#/idees', label: 'Carnet d’idées', keywords: 'notes' },
  ],
};
const labels = (q, opts) => search(q, data, opts).map((r) => r.label);

test('normalize drops accents, case, ligatures and curly apostrophes', () => {
  assert.equal(normalize('  ÉLODIE  d’Œuf '), "elodie d'oeuf");
  assert.equal(normalize(null), '');
});

test('matching ignores accents both ways', () => {
  assert.deepEqual(labels('velo'), ['Le Vélo d’Élodie', 'Réparer un vélo']);
  assert.deepEqual(labels('VÉLO'), labels('velo'));
  assert.deepEqual(labels('oeuf'), ['Cuisine Œuf']);
  assert.deepEqual(labels("d'idees"), ['Carnet d’idées']);
});

test('every word must match, in any order and any field', () => {
  assert.deepEqual(labels('elodie youtube'), ['Le Vélo d’Élodie', 'Réparer un vélo']);
  assert.deepEqual(labels('@chef'), ['Cuisine Œuf']);
  assert.deepEqual(labels('notes'), ['Carnet d’idées']);
  assert.deepEqual(labels('elodie zzz'), []);
});

test('empty query lists accounts and all pages, no videos', () => {
  assert.deepEqual(
    search('', data).map((r) => r.type),
    ['account', 'account', 'page', 'page'],
  );
  assert.equal(search('', data, { limit: 1 }).filter((r) => r.type === 'page').length, 2);
});

test('name matches come first, ids are encoded, missing lists are fine', () => {
  const accounts = [
    { id: '1', name: 'Autre', handle: '@velo', platform: 'youtube' },
    { id: '2', name: 'Monvelo', platform: 'youtube' },
    { id: '3', name: 'Vélo club', platform: 'youtube' },
  ];
  assert.deepEqual(
    search('velo', { accounts }).map((r) => r.label),
    ['Vélo club', 'Monvelo', 'Autre'],
  );
  assert.equal(search('velo', data)[0].hash, '#/compte/a%2F1');
  assert.deepEqual(search('x', {}), []);
});
