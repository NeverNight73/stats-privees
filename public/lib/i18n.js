// Interface language. The French text is the key: t('Bonjour') returns it unchanged in French and
// looks it up in i18n-en.js in English (a missing key falls back to French).
// Under Node (server, tests) the language is always French.
import EN from './i18n-en.js';

/** 'auto' (or anything unknown) follows the browser: French for fr-*, English otherwise. */
export function resolveLanguage(pref, navigatorLanguage) {
  if (pref === 'fr' || pref === 'en') return pref;
  return String(navigatorLanguage ?? '').toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

// Node has a navigator too: only a page (window + document) picks a language.
const inPage = typeof window !== 'undefined' && typeof document !== 'undefined';

function storedPreference() {
  try {
    return JSON.parse(localStorage.getItem('statsprivees:prefs') || '{}').lang;
  } catch {
    return null;
  }
}

let current = inPage ? resolveLanguage(storedPreference(), globalThis.navigator?.language) : 'fr';
if (inPage && document.documentElement) document.documentElement.lang = current;

export const language = () => current;
/** Locale for Intl and toLocale*(). */
export const locale = () => (current === 'en' ? 'en-US' : 'fr-FR');
/** For tests: the app itself reloads the page after a change of language. */
export function setLanguage(lang) {
  current = lang === 'en' ? 'en' : 'fr';
}

/** Translation of a French text, with {name} placeholders replaced by `values`. */
export function t(french, values) {
  const text = current === 'en' && Object.hasOwn(EN, french) ? EN[french] : french;
  return values ? text.replace(/\{(\w+)\}/g, (all, name) => (Object.hasOwn(values, name) ? String(values[name]) : all)) : text;
}

/** Singular or plural text for `n`, available as {n}. French: 0 is singular; English: only 1 is. */
export function tn(n, one, many, values) {
  const plural = current === 'en' ? n !== 1 : n > 1;
  return t(plural ? many : one, { n, ...values });
}
