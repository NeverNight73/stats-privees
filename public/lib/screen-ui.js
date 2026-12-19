// Screen mode ("mode écran"): big follower counters for a second monitor. Styles: /search-screen.css
import { t as tr, locale } from './i18n.js';
import * as F from './format.js';
import { translateServer as ts } from './i18n-server.js';
import { icon } from './icons.js';

const EVERY = 30_000;
let current = null; // stop() of the running screen

function cardHtml(a) {
  const latest = a.summary?.latest;
  const figure = F.full(latest?.followers);
  const d = a.summary?.deltas?.followers?.d1;
  const dir = d ? (d.abs > 0 ? 'up' : d.abs < 0 ? 'down' : '') : '';
  const v = Date.parse(a.lastRefresh) || 0;
  const avatar = a.avatar
    ? `<img class="screen-avatar" src="/media/${encodeURIComponent(a.avatar)}?v=${v}" alt="">`
    : `<span class="screen-avatar" aria-hidden="true">${F.esc((a.name || '?').trim().charAt(0).toUpperCase())}</span>`;
  const approx = latest?.followersApprox ? `<span class="screen-approx" title="${tr('Chiffre arrondi par le site')}">≈</span>` : '';
  return `<li class="screen-card">
    <div class="screen-who">${avatar}<span class="screen-name">${F.esc(a.name)}</span><span class="screen-plat p-${F.esc(a.platform)}">${icon(a.platform, 20)}<span class="screen-sr">${{ tiktok: 'TikTok', twitch: 'Twitch', bluesky: 'Bluesky', mastodon: 'Mastodon', telegram: 'Telegram' }[a.platform] ?? 'YouTube'}</span></span></div>
    <div class="screen-figure" data-len="${figure.length + (approx ? 1 : 0)}">${approx}${figure}</div>
    ${a.live?.online ? `<div class="screen-live">${tr('En direct')}${a.live.viewers == null ? '' : ` · ${tr('{n} spectateurs', { n: F.full(a.live.viewers) })}`}</div>` : ''}
    <div class="screen-delta ${dir}">${d ? tr('{n} sur 24 h', { n: F.signed(d.abs, F.full) }) : tr('abonnés')}</div>
  </li>`;
}

/**
 * @param {HTMLElement} container where the overlay is added (document.body advised)
 * @param {{ load: () => Promise<object[]>, onExit?: () => void }} opts load() returns GET /api/accounts
 * @returns {() => void} stop(): timers, wake lock and fullscreen released, overlay removed.
 *   Also stops by itself when the hash changes. Calling startScreen while running returns the same stop.
 */
export function startScreen(container, { load, onExit } = {}) {
  if (current) return current;

  const before = document.activeElement;
  const root = document.createElement('div');
  root.className = 'screen-mode';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', tr('Mode écran'));
  root.innerHTML = `
    <div class="screen-bar">
      <p class="screen-status" role="status">${tr('Chargement…')}</p>
      <button type="button" class="screen-exit">${tr('Quitter (Échap)')}</button>
    </div>
    <ul class="screen-grid"></ul>`;
  container.appendChild(root);
  const grid = root.querySelector('.screen-grid');
  const status = root.querySelector('.screen-status');

  // Everything behind the overlay is out of reach (keyboard, screen readers).
  const inerted = [];
  for (let node = root; node && node !== document.body; node = node.parentElement) {
    for (const sibling of node.parentElement?.children ?? []) {
      if (sibling === node || sibling.inert) continue;
      sibling.inert = true;
      inerted.push(sibling);
    }
  }
  document.documentElement.classList.add('screen-open');
  root.querySelector('.screen-exit').focus();

  let stopped = false;
  let timer = null;
  let loading = false;
  let lock = null;
  let locking = false;
  let wasFull = false;

  async function tick() {
    clearTimeout(timer);
    if (stopped || loading) return;
    loading = true;
    try {
      const accounts = [...(await load())];
      if (stopped) return;
      accounts.sort((a, b) => (b.summary?.latest?.followers ?? -1) - (a.summary?.latest?.followers ?? -1));
      grid.innerHTML = accounts.map(cardHtml).join('');
      grid.querySelectorAll('[data-len]').forEach((n) => n.style.setProperty('--len', n.dataset.len));
      status.textContent = accounts.length
        ? tr('Mis à jour à {time}', { time: new Date().toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }) })
        : tr('Aucun compte suivi pour l’instant.');
      status.classList.remove('err');
    } catch (err) {
      if (stopped) return;
      // The last figures stay on screen.
      status.textContent = tr('Actualisation impossible : {message}', { message: ts(err?.message ?? String(err)) });
      status.classList.add('err');
    } finally {
      loading = false;
      if (!stopped) timer = setTimeout(tick, EVERY);
    }
  }

  async function keepAwake() {
    if (lock || locking || stopped) return;
    locking = true;
    try {
      const got = await navigator.wakeLock.request('screen');
      if (stopped) await got.release();
      else {
        lock = got;
        got.addEventListener('release', () => (lock = null));
      }
    } catch {
      /* not supported or refused: the screen may sleep */
    } finally {
      locking = false;
    }
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    current = null;
    clearTimeout(timer);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('visibilitychange', onVisible);
    document.removeEventListener('fullscreenchange', onFullscreen);
    window.removeEventListener('hashchange', stop);
    lock?.release().catch(() => {});
    lock = null;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    root.remove();
    inerted.forEach((n) => (n.inert = false));
    document.documentElement.classList.remove('screen-open');
    if (before?.isConnected) before.focus({ preventScroll: true });
  }

  function exit() {
    stop();
    onExit?.();
  }
  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      exit();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      root.querySelector('.screen-exit').focus();
    }
  }
  function onVisible() {
    if (document.visibilityState !== 'visible') return;
    keepAwake(); // the system drops the lock when the page is hidden
    tick();
  }
  // In fullscreen the browser keeps Escape for itself: leaving fullscreen leaves the mode.
  function onFullscreen() {
    if (document.fullscreenElement) wasFull = true;
    else if (wasFull) exit();
  }

  document.addEventListener('keydown', onKey, true);
  document.addEventListener('visibilitychange', onVisible);
  document.addEventListener('fullscreenchange', onFullscreen);
  window.addEventListener('hashchange', stop);
  root.querySelector('.screen-exit').addEventListener('click', exit);
  current = stop;

  try {
    document.documentElement.requestFullscreen?.()?.catch(() => {});
  } catch {
    /* no fullscreen (WebView): the overlay already fills the window */
  }
  keepAwake();
  tick();
  return stop;
}
