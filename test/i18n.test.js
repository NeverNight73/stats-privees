import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { t, tn, locale, language, setLanguage, resolveLanguage } from '../public/lib/i18n.js';
import EN from '../public/lib/i18n-en.js';
import { translateServer, translateAlert } from '../public/lib/i18n-server.js';
import * as F from '../public/lib/format.js';

const root = new URL('../', import.meta.url);
const sources = (dir) =>
  readdirSync(new URL(dir, root), { recursive: true })
    .filter((f) => f.endsWith('.js') && !f.includes('i18n'))
    .map((f) => ({ file: dir + f.replaceAll('\\', '/'), text: readFileSync(new URL(dir + f.replaceAll('\\', '/'), root), 'utf8') }));

const LITERAL = `('(?:[^'\\\\\\n]|\\\\.)*'|"(?:[^"\\\\\\n]|\\\\.)*")`;
const value = (literal) => literal.slice(1, -1).replace(/\\(.)/g, (all, c) => (c === 'n' ? '\n' : c));
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);

afterEach(() => setLanguage('fr'));

describe('i18n', () => {
  it('parle français sous Node', () => {
    assert.equal(language(), 'fr');
    assert.equal(locale(), 'fr-FR');
    assert.equal(t('Annuler'), 'Annuler');
  });

  it('choisit la langue : réglage, sinon navigateur', () => {
    assert.equal(resolveLanguage('auto', 'fr-CA'), 'fr');
    assert.equal(resolveLanguage(undefined, 'de-DE'), 'en');
    assert.equal(resolveLanguage('auto', undefined), 'en');
    assert.equal(resolveLanguage('fr', 'en-GB'), 'fr');
    assert.equal(resolveLanguage('en', 'fr-FR'), 'en');
  });

  it('traduit en anglais et revient au français si le texte manque', () => {
    setLanguage('en');
    assert.equal(locale(), 'en-US');
    assert.equal(t('Annuler'), 'Cancel');
    assert.equal(t('Texte sans traduction'), 'Texte sans traduction');
    assert.equal(t('constructor'), 'constructor');
  });

  it('remplit les emplacements', () => {
    assert.equal(t('{a} puis {b}, {c}', { a: 1, b: 'deux' }), '1 puis deux, {c}');
    setLanguage('en');
    assert.equal(t('{name} est maintenant suivi.', { name: 'Léa $1' }), 'Léa $1 is now tracked.');
  });

  it('accorde au pluriel selon la langue', () => {
    const n = (count) => tn(count, '{n} vidéo', '{n} vidéos');
    assert.deepEqual([n(0), n(1), n(2)], ['0 vidéo', '1 vidéo', '2 vidéos']);
    setLanguage('en');
    assert.deepEqual([n(0), n(1), n(2)], ['0 videos', '1 video', '2 videos']);
  });

  it('met les nombres au format de la langue', () => {
    const french = F.full(12345);
    assert.match(french, /^12\s345$/u);
    setLanguage('en');
    assert.equal(F.full(12345), '12,345');
    assert.equal(F.signedPct(0), '±0%');
    setLanguage('fr');
    assert.equal(F.full(12345), french);
  });

  it('a une traduction anglaise pour chaque texte de public/', () => {
    const missing = [];
    let calls = 0;
    for (const { file, text } of sources('public/')) {
      const keys = [
        ...[...text.matchAll(new RegExp(`(?<![\\w.$])tr?\\(\\s*${LITERAL}`, 'g'))].map((m) => m[1]),
        ...[...text.matchAll(new RegExp(`(?<![\\w.$])tn\\([^'"\`]*?,\\s*${LITERAL},\\s*${LITERAL}`, 'g'))].flatMap((m) => [m[1], m[2]]),
      ].map(value);
      calls += keys.length;
      for (const key of keys) if (!Object.hasOwn(EN, key)) missing.push(`${file}: ${key}`);
    }
    assert.ok(calls > 500, `only ${calls} calls found`);
    assert.deepEqual(missing, []);
  });

  it('garde des emplacements cohérents', () => {
    const wrong = Object.entries(EN).filter(([fr, en]) => placeholders(en).some((name) => !placeholders(fr).includes(name)));
    assert.deepEqual(wrong, []);
  });
});

describe('textes du moteur', () => {
  it('traduit chaque message d’erreur écrit en toutes lettres', () => {
    const files = [...sources('src/'), { file: 'server.js', text: readFileSync(new URL('server.js', root), 'utf8') }];
    const messages = files.flatMap(({ text }) => [...text.matchAll(new RegExp(`new \\w*Error\\(\\s*${LITERAL}`, 'g'))].map((m) => value(m[1])));
    assert.ok(messages.length > 40, `only ${messages.length} messages found`);
    setLanguage('en');
    // already English: internal errors never shown in the interface
    const untranslated = messages.filter((m) => /[éèêàçù’]|\b(le|la|de|pas|un|une)\b/i.test(m) && translateServer(m) === m);
    assert.deepEqual(untranslated, []);
  });

  it('traduit les messages à valeurs', () => {
    setLanguage('en');
    assert.equal(translateServer('Compte introuvable ou banni sur TikTok.'), 'Account not found or banned on TikTok.');
    assert.equal(translateServer('Vidéos récentes indisponibles : Page introuvable (404)'), 'Recent videos unavailable: Page not found (404)');
    assert.equal(translateServer('L’objectif doit dépasser le nombre actuel d’abonnés (12 500).'), 'The goal must be higher than the current number of followers (12,500).');
    assert.equal(translateServer('Message inconnu'), 'Message inconnu');
  });

  it('traduit les alertes à l’affichage', () => {
    const alert = { type: 'spike', title: 'Une vidéo de Léa décolle', body: '« Mon été » : +12 500 vues en environ 1 h, 4 fois son rythme habituel.' };
    assert.deepEqual(translateAlert(alert), { title: alert.title, body: alert.body });
    setLanguage('en');
    assert.deepEqual(translateAlert(alert), { title: 'A video by Léa is taking off', body: '“Mon été”: +12,500 views in about 1 h, 4 times its usual pace.' });
    assert.deepEqual(translateAlert({ type: 'drop', title: 'Léa perd des abonnés', body: '−1 200 abonnés en 24 h (−2,5 %).' }), { title: 'Léa is losing followers', body: '−1,200 followers in 24 h (−2.5%).' });
    assert.equal(translateAlert({ type: 'recap', title: 'Ta journée : ≈ +1 204 abonnés', body: '+5 300 vues · Léa : +1 204' }).body, '+5,300 views · Léa : +1,204');
    // an idea is the person's own text
    assert.equal(translateAlert({ type: 'idea', title: 'Vidéo prévue aujourd’hui', body: '100 vues.' }).body, '100 vues.');
  });
});
