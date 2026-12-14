// Quick search dialog (Ctrl+K / Cmd+K). Styles: /search-screen.css
import { t as tr, tn } from './i18n.js';
import { esc } from './format.js';
import { icon } from './icons.js';
import { search } from './search.js';

const GROUP = { account: tr('Comptes'), video: tr('Vidéos suivies'), page: tr('Pages') };

let options = null; // { load, onPick }
let dialog = null;
let results = [];
let active = 0;
let data = null;
let openCount = 0;
let message = '';

const el = (s) => dialog.querySelector(s);

function build() {
  dialog = document.createElement('dialog');
  dialog.className = 'search-dialog';
  dialog.setAttribute('aria-label', tr('Recherche rapide'));
  dialog.innerHTML = `
    <div class="search-head">
      <svg class="ico search-mark" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
      <input type="text" class="search-input" id="search-input" role="combobox" aria-label="${tr('Rechercher un compte, une vidéo ou une page')}"
        aria-expanded="true" aria-controls="search-list" aria-autocomplete="list" placeholder="${tr('Compte, vidéo, page…')}"
        autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" inputmode="search">
      <button type="button" class="search-close">${tr('Fermer')}</button>
    </div>
    <div class="search-list" id="search-list" role="listbox" aria-label="${tr('Résultats')}"></div>
    <p class="search-status" role="status"></p>`;
  document.body.appendChild(dialog);

  el('.search-input').addEventListener('input', () => {
    active = 0;
    render();
  });
  el('.search-close').addEventListener('click', close);
  dialog.addEventListener('keydown', onKey);
  // A click on the backdrop lands on the dialog element itself.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) return close();
    const option = e.target.closest('[role="option"]');
    if (option) pick(Number(option.dataset.i));
  });
  // Keep the focus in the input while clicking a result.
  el('.search-list').addEventListener('mousedown', (e) => e.preventDefault());
}

function onKey(e) {
  if (e.isComposing) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    close();
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!results.length) return;
    active = (active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
    mark();
  } else if (e.key === 'Enter' && e.target === el('.search-input')) {
    e.preventDefault();
    pick(active);
  } else if (e.key === 'Tab') {
    // Two stops only: the input and "Fermer".
    e.preventDefault();
    (document.activeElement === el('.search-input') ? el('.search-close') : el('.search-input')).focus();
  }
}

function render() {
  results = data ? search(el('.search-input').value, data) : [];
  active = Math.min(active, Math.max(0, results.length - 1));
  let html = '';
  let type = null;
  results.forEach((r, i) => {
    if (r.type !== type) {
      if (type) html += '</div>';
      type = r.type;
      html += `<div role="group" aria-label="${GROUP[type]}"><div class="search-group" aria-hidden="true">${GROUP[type]}</div>`;
    }
    html += `<div class="search-option" role="option" id="search-opt-${i}" data-i="${i}">${icon(r.icon, 16)}<span class="search-label">${esc(r.label)}</span><span class="search-sub">${esc(r.sub)}</span></div>`;
  });
  el('.search-list').innerHTML = html + (type ? '</div>' : '');
  el('.search-status').textContent =
    message || (results.length ? tn(results.length, '{n} résultat', '{n} résultats') : tr('Aucun résultat.'));
  mark();
}

function mark() {
  const input = el('.search-input');
  input.removeAttribute('aria-activedescendant');
  dialog.querySelectorAll('[role="option"]').forEach((o, i) => {
    o.setAttribute('aria-selected', String(i === active));
    if (i === active) {
      input.setAttribute('aria-activedescendant', o.id);
      o.scrollIntoView({ block: 'nearest' });
    }
  });
}

function pick(i) {
  const r = results[i];
  if (!r) return;
  close();
  if (options.onPick) options.onPick(r);
  else location.hash = r.hash;
}

function close() {
  if (dialog?.open) dialog.close();
}

export async function openSearch() {
  // Not before install, nor on top of another modal or the full-screen counters.
  if (!options || dialog?.open || document.querySelector('dialog[open], .screen-mode')) return;
  if (!dialog) build();
  const mine = ++openCount;
  data = null;
  active = 0;
  message = tr('Chargement…');
  el('.search-input').value = '';
  render();
  dialog.showModal();
  el('.search-input').focus();
  let loaded = null;
  let error = '';
  try {
    loaded = await options.load();
  } catch (err) {
    error = tr('Recherche impossible : {message}', { message: err?.message ?? err });
  }
  if (mine !== openCount) return;
  data = loaded;
  message = error;
  render();
}

/**
 * @param {{ load: () => Promise<{accounts:object[], videos:object[], pages:object[]}>, onPick?: (result:object) => void }} opts
 * @returns {() => void} uninstall
 */
export function installSearch(opts) {
  options = opts;
  const shortcut = (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key?.toLowerCase() !== 'k') return;
    e.preventDefault(); // the browser would focus its own search bar
    if (dialog?.open) close();
    else openSearch();
  };
  // Back button (Android) or any other navigation closes the dialog.
  document.addEventListener('keydown', shortcut);
  window.addEventListener('hashchange', close);
  return () => {
    document.removeEventListener('keydown', shortcut);
    window.removeEventListener('hashchange', close);
    close();
    dialog?.remove();
    dialog = null;
    options = null;
  };
}
