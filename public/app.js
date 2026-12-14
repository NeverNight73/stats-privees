// Statistique Réseaux — dashboard (vanilla JS, no external requests).
import * as F from './lib/format.js';
import * as M from './lib/metrics.js';
import { lineChart, columnChart, sparkline } from './lib/charts.js';
import { icon } from './lib/icons.js';
import { growthPanelsHtml, noteEffectHtml, recordsPanelHtml } from './lib/growth-ui.js';
import { ideasHtml } from './lib/ideas-ui.js';
import { widgetRows } from './lib/widget.js';
import { accentVars, hueColor, mix, normalizeHex, parseColor, readable } from './lib/custom.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const view = $('#view');
const DAY = M.DAY;

const PLATFORM = {
  youtube: {
    label: 'YouTube',
    reach: 'Vues totales',
    reachUnit: 'vues',
    open: 'Ouvrir sur YouTube',
    placeholder: 'Lien de la chaîne, @pseudo ou lien d’une vidéo',
    example: 'youtube.com/@squeezie',
    engagement: 'Likes divisés par les vues',
  },
  tiktok: {
    label: 'TikTok',
    reach: 'Likes totaux',
    reachUnit: 'likes',
    open: 'Ouvrir sur TikTok',
    placeholder: 'Lien du profil ou @pseudo',
    example: 'tiktok.com/@khaby.lame',
    engagement: 'Likes, commentaires et partages divisés par les vues',
  },
};
const RANGES = [
  ['7', '7 j'],
  ['30', '30 j'],
  ['90', '90 j'],
  ['365', '1 an'],
  ['all', 'Tout'],
];
const NAV = [
  ['', 'Vue d’ensemble', 'overview'],
  ['comparer', 'Comparer', 'compare'],
  ['videos', 'Vidéos suivies', 'film'],
  ['bilan', 'Bilan de la semaine', 'trend'],
  ['idees', 'Carnet d’idées', 'bulb'],
  ['alertes', 'Alertes', 'bell'],
  ['personnaliser', 'Personnaliser', 'palette'],
  ['reglages', 'Réglages', 'settings'],
];
const ALERT_ICON = { milestone: 'flag', viral: 'rocket', drop: 'down', reader: 'alert', record: 'trend', recap: 'bell', idea: 'bulb', update: 'download' };

// ---------- preferences (per browser, optional) ----------
const DEFAULT_PREFS = {
  platform: 'youtube',
  sort: 'followers',
  filter: 'all',
  layout: 'cards',
  range: '30',
  metric: 'followers',
  cmpMetric: 'followers',
  cmpRange: '30',
  cmpMode: 'pct',
  cmpSel: null,
  theme: 'auto',
  group: 'all',
  period: 'week',
  skin: 'classic',
  accent: null,
  zoom: '1',
  corners: 'theme',
  figures: 'theme',
  compact: false,
};
const SKINS = [['classic', 'Studio'], ['neon', 'Néon'], ['verre', 'Verre'], ['epure', 'Épuré'], ['riso', 'Riso'], ['brume', 'Brume'], ['archive', 'Archive'], ['terre', 'Terre'], ['telemetrie', 'Télémétrie'], ['bonbon', 'Bonbon']];
const GROUPS = { mine: 'Mes comptes', rival: 'Concurrents' };
const inGroup = (a) => prefs.group === 'all' || a.group === prefs.group;
const prefs = (() => {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem('statsprivees:prefs') || '{}') };
  } catch {
    return { ...DEFAULT_PREFS };
  }
})();
// Stored preferences can be stale or hand-edited: fall back to defaults on anything unexpected.
(function validatePrefs() {
  const allowed = {
    platform: ['youtube', 'tiktok'],
    sort: ['followers', 'growth', 'growthPct', 'name', 'recent'],
    filter: ['all', 'youtube', 'tiktok'],
    layout: ['cards', 'table'],
    range: ['7', '30', '90', '365', 'all'],
    cmpMetric: ['followers', 'reach'],
    cmpRange: ['30', '90', '365', 'all'],
    cmpMode: ['pct', 'abs'],
    theme: ['auto', 'light', 'dark'],
    group: ['all', 'mine', 'rival'],
    period: M.PERIOD_KINDS,
    skin: SKINS.map(([k]) => k),
    zoom: ['0.9', '1', '1.1', '1.2'],
    corners: ['theme', 'square', 'round'],
    figures: ['theme', 'din', 'sans', 'mono', 'serif'],
  };
  for (const [k, list] of Object.entries(allowed)) if (!list.includes(prefs[k])) prefs[k] = DEFAULT_PREFS[k];
  prefs.accent = normalizeHex(prefs.accent);
  prefs.compact = prefs.compact === true;
  if (typeof prefs.metric !== 'string') prefs.metric = 'followers';
  if (!Array.isArray(prefs.cmpSel) || !prefs.cmpSel.every((x) => typeof x === 'string')) prefs.cmpSel = null;
})();
function savePrefs() {
  try {
    localStorage.setItem('statsprivees:prefs', JSON.stringify(prefs));
  } catch {
    /* private mode: preferences simply are not remembered */
  }
}

/** Sort/filter/archive state of each account's video table, kept while the page is open. */
const videoStates = new Map();
function videoState(id) {
  if (!videoStates.has(id)) videoStates.set(id, { filter: 'all', archive: false, sort: { key: 'published', dir: 'desc' } });
  return videoStates.get(id);
}

// One global listener: close an open "Exporter" menu when clicking elsewhere.
document.addEventListener(
  'click',
  (e) => {
    const menu = document.querySelector('.menu[open]');
    if (menu && !menu.contains(e.target)) menu.open = false;
  },
  { capture: true },
);

// ---------- helpers ----------
/** Android app: the engine runs inside the app (android/web/phone/boot.js), no PC needed. */
const PHONE = Boolean(window.__localReady);
const HERE = PHONE ? 'ce téléphone' : 'cet ordinateur';

async function api(method, path, body) {
  if (PHONE) {
    const local = await window.__localReady;
    const r = await local.request(method, path, body);
    if (r.status === 204) return null;
    let data = null;
    try {
      data = JSON.parse(new TextDecoder().decode(r.body));
    } catch {
      /* not JSON */
    }
    if (r.status >= 400) throw new Error(data?.error || `Erreur ${r.status}`);
    return data;
  }
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  // Phone signed out (password changed on the PC, session expired): back to the sign-in page.
  if (res.status === 401 && path !== '/api/login') location.replace('/login.html');
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `Erreur ${res.status}`);
  return data;
}

function toast(message, kind = 'info') {
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  t.innerHTML = `${icon(kind === 'error' ? 'alert' : 'check', 16)}<span></span>`;
  t.querySelector('span').textContent = message;
  $('#toasts').appendChild(t);
  const life = kind === 'error' ? 8000 : 4500;
  setTimeout(() => t.classList.add('out'), life);
  setTimeout(() => t.remove(), life + 400);
}

const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const platHtml = (p) => `<span class="plat p-${p}">${icon(p, 14)}${PLATFORM[p].label}</span>`;

function avatarHtml(a, size = '') {
  if (a.avatar) {
    const v = Date.parse(a.lastRefresh) || 0;
    return `<img class="avatar ${size}" src="/media/${encodeURIComponent(a.avatar)}?v=${v}" alt="" loading="lazy">`;
  }
  const letter = (a.name || '?').trim().charAt(0).toUpperCase() || '?';
  return `<span class="avatar letter ${size}" aria-hidden="true">${F.esc(letter)}</span>`;
}

/** Avatar with the platform mark tucked in the corner. */
function avatarWrap(a, size = '') {
  return `<span class="av-wrap ${size} p-${a.platform}">${avatarHtml(a, size)}<span class="av-plat" title="${PLATFORM[a.platform].label}">${icon(a.platform, size === 'lg' ? 15 : 11)}</span></span>`;
}

/** Followers as a figure: "≈20,3 M" when YouTube rounded it, otherwise compact or every digit. */
function followersHtml(latest, { full = false } = {}) {
  const v = latest?.followers;
  if (v == null) return F.DASH;
  if (latest.followersApprox) return `<span class="approx" title="Arrondi par YouTube">≈</span>${F.compact(v)}`;
  return full ? F.full(v) : F.compact(v);
}

function chip(d, period, { pct = false } = {}) {
  const per = period ? `<small>${period}</small>` : '';
  if (!d) return `<span class="chg" title="Pas encore assez d’historique">${F.DASH}${per}</span>`;
  const dir = d.abs > 0 ? 'up' : d.abs < 0 ? 'down' : '';
  const since = `Depuis le ${F.dateTime(d.from)}${d.partial ? ' (historique plus court que la période)' : ''}`;
  const p = pct && d.pct != null ? ` (${F.signedPct(d.pct, Math.abs(d.pct) < 0.001 ? 2 : 1)})` : '';
  return `<span class="chg ${dir}" title="${F.esc(since)}">${dir ? icon(dir, 12) : ''}${F.signed(d.abs)}${p}${period ? `<small>${period}${d.partial ? '*' : ''}</small>` : ''}</span>`;
}

function deltaText(d) {
  if (!d) return `<span class="muted">${F.DASH}</span>`;
  const cls = d.abs > 0 ? 'txt-up' : d.abs < 0 ? 'txt-down' : 'muted';
  return `<span class="${cls}" title="Depuis le ${F.esc(F.dateTime(d.from))}">${F.signed(d.abs)}</span>`;
}

/** Short relative time for tight spots: "il y a 3 h". */
function since(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return F.DASH;
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'à l’instant';
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  return `il y a ${Math.round(s / 86400)} j`;
}

const hasError = (a) => a.lastError && (!a.lastRefresh || Date.parse(a.lastError.at) > Date.parse(a.lastRefresh));
const numOr = (x, f) => (x == null || !Number.isFinite(x) ? f : x);

function setBusy(btn, busy, label) {
  if (!btn) return;
  if (busy) {
    btn.dataset.html = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spin" aria-hidden="true"></span>${label ? `<span class="btn-label">${F.esc(label)}</span>` : ''}`;
  } else if (btn.dataset.html !== undefined) {
    btn.disabled = false;
    btn.innerHTML = btn.dataset.html;
    delete btn.dataset.html;
  }
}

function applyWidths(root = view) {
  $$('[data-w]', root).forEach((el) => (el.style.width = `${Math.max(0, Math.min(100, Number(el.dataset.w)))}%`));
}

// ---------- chrome: nav, theme, sidebar, tally ----------
$('#nav').innerHTML = NAV.map(
  ([k, l, i]) => `<a href="#/${k}" data-nav="${k}">${icon(i, 17)}<span>${l}</span>${k === 'alertes' ? '<span class="nav-badge" id="alert-badge" hidden></span>' : ''}</a>`,
).join('');

const THEMES = ['auto', 'light', 'dark'];
const THEME_LABEL = { auto: 'automatique', light: 'clair', dark: 'sombre' };
const THEME_ICON = { auto: 'monitor', light: 'sun', dark: 'moon' };
function applyTheme() {
  const root = document.documentElement;
  if (prefs.theme === 'auto') delete root.dataset.theme;
  else root.dataset.theme = prefs.theme;
  if (prefs.skin === 'classic') delete root.dataset.skin;
  else root.dataset.skin = prefs.skin;
  applyCustom();
  $$('[data-mode-pick]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.modePick === prefs.theme)));
  const btn = $('#theme');
  btn.innerHTML = icon(THEME_ICON[prefs.theme], 17);
  btn.title = `Thème ${THEME_LABEL[prefs.theme]}`;
  btn.setAttribute('aria-label', `Thème ${THEME_LABEL[prefs.theme]}, cliquer pour changer`);
}
$('#theme').addEventListener('click', () => {
  prefs.theme = THEMES[(THEMES.indexOf(prefs.theme) + 1) % THEMES.length];
  savePrefs();
  applyTheme();
  toast(`Thème ${THEME_LABEL[prefs.theme]}`);
});

let sideAccounts = [];
function renderSidebar(currentId) {
  const ul = $('#side-list');
  if (!sideAccounts.length) {
    ul.innerHTML = '<li class="side-empty">Aucun compte pour l’instant.</li>';
    return;
  }
  ul.innerHTML = [...sideAccounts]
    .sort(SORTS.followers[1])
    .map((a) => {
      const d = a.summary.deltas.followers.d7;
      const cls = d ? (d.abs > 0 ? 'up' : d.abs < 0 ? 'down' : '') : '';
      return `<li><a href="#/compte/${encodeURIComponent(a.id)}"${a.id === currentId ? ' aria-current="page"' : ''}>${avatarHtml(a, 'xs')}<span class="nm">${F.esc(a.name)}</span><span class="dt ${cls}" title="Abonnés gagnés sur 7 jours">${d ? F.signed(d.abs) : ''}</span></a></li>`;
    })
    .join('');
}
async function loadSidebar(currentId) {
  try {
    sideAccounts = await api('GET', '/api/accounts');
  } catch {
    return;
  }
  updateWidget();
  renderSidebar(currentId);
}

/** Android app: hand the figures to the home screen widget. */
function updateWidget() {
  if (!window.Native?.setWidget) return;
  window.Native.setWidget(JSON.stringify(widgetRows(sideAccounts)));
}

let statusTimer = null;
let userRun = false; // "Tout actualiser" clicked: show progress + a toast at the end
let seenRevision = null;
const isLive = (st) => st.autoRefreshHours > 0 && st.autoRefreshHours * 3600 <= 60;
function renderStatus(st) {
  const btn = $('#refresh-all');
  const busyUser = userRun && st.refreshingAll;
  btn.disabled = busyUser;
  btn.querySelector('.btn-ico').innerHTML = busyUser ? '<span class="spin"></span>' : icon('refresh', 15);
  const tally = $('#tally');
  const ready = st.autoRefreshHours && !st.accounts;
  tally.classList.toggle('busy', st.refreshingAll);
  tally.classList.toggle('off', !st.refreshingAll && !st.nextRunAt && !ready);
  const main = st.refreshingAll && !isLive(st)
    ? 'Relevé en cours'
    : st.nextRunAt || (st.refreshingAll && isLive(st))
      ? isLive(st)
        ? 'Suivi en direct, toutes les 30 s'
        : 'Suivi automatique actif'
      : ready
        ? 'Suivi automatique prêt'
        : 'Suivi automatique en pause';
  const sub = st.refreshingAll
    ? 'Lecture des pages publiques…'
    : st.nextRunAt
      ? `Prochain relevé ${F.relTime(st.nextRunAt)}`
      : ready
        ? 'Ajoute un compte pour commencer'
        : 'Réactive-le dans Réglages';
  $('#tally-main').textContent = main;
  $('#tally-sub').textContent = sub;
  tally.title = `${main}. ${sub}`;
}
async function pollStatus() {
  let st;
  try {
    st = await api('GET', '/api/status');
  } catch {
    $('#tally-main').textContent = 'Serveur injoignable';
    $('#tally-sub').textContent = PHONE ? 'Relance l’app' : 'Relance start.bat';
    $('#tally').classList.add('off');
    return;
  }
  renderStatus(st);
  announceAlerts(st);
  // New readings arrived since the page was drawn: redraw it quietly.
  if (seenRevision !== null && st.revision !== seenRevision && !(userRun && st.refreshingAll)) quietRefresh();
  seenRevision = st.revision;
  if (userRun && st.refreshingAll && !statusTimer) {
    statusTimer = setInterval(async () => {
      const s2 = await api('GET', '/api/status').catch(() => null);
      if (!s2) return;
      renderStatus(s2);
      if (!s2.refreshingAll) {
        clearInterval(statusTimer);
        statusTimer = null;
        userRun = false;
        renderStatus(s2);
        seenRevision = s2.revision;
        toast('Relevé terminé.');
        quietRefresh();
      }
    }, 2000);
  }
}

// ---------- alerts: badge, toasts, browser notifications ----------
let seenAlertId = null;
async function announceAlerts(st) {
  const badge = $('#alert-badge');
  badge.hidden = !st.unreadAlerts;
  badge.textContent = st.unreadAlerts > 99 ? '99+' : String(st.unreadAlerts || '');
  badge.setAttribute('aria-label', `${st.unreadAlerts} alerte(s) non lue(s)`);
  if (seenAlertId === null) {
    seenAlertId = st.lastAlertId; // existing alerts are not announced again on page load
    return;
  }
  if (st.lastAlertId <= seenAlertId) return;
  const after = seenAlertId;
  seenAlertId = st.lastAlertId;
  const data = await api('GET', `/api/alerts?after=${after}`).catch(() => null);
  for (const a of (data?.items ?? []).slice(0, 3).reverse()) {
    toast(a.title);
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        const n = new Notification(a.title, { body: a.body, icon: '/favicon.svg', tag: a.key });
        n.onclick = () => {
          window.focus();
          location.hash = a.accountId ? `#/compte/${encodeURIComponent(a.accountId)}` : '#/alertes';
        };
      } catch {
        /* some browsers only allow notifications from a service worker */
      }
    }
  }
}

/** Redraw the current page in place, unless the person is in the middle of something. */
function quietRefresh() {
  if (document.visibilityState !== 'visible') return;
  const busy =
    $('dialog[open]') ||
    $('.menu[open]') ||
    $('.tip:not([hidden])') ||
    $('#add-busy:not([hidden])') ||
    (view.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName));
  if (busy) return;
  const historyOpen = $('#history')?.open;
  router({ quiet: true }).then(() => {
    if (historyOpen && $('#history')) $('#history').open = true;
  });
}

$('#refresh-all').addEventListener('click', async () => {
  try {
    userRun = true;
    await api('POST', '/api/refresh-all', {});
    toast('Relevé de tous les comptes lancé.');
  } catch (err) {
    userRun = false;
    toast(err.message, 'error');
  }
  pollStatus();
});
// Checks for new readings every 30 s (and right away when the window comes back).
setInterval(pollStatus, 30000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') pollStatus();
});

// ---------- router ----------
let renderToken = 0;
function skeletonHtml() {
  return `<div class="skel skel-head"></div><div class="skel skel-board"></div><div class="skel-grid"><div class="skel skel-card"></div><div class="skel skel-card"></div><div class="skel skel-card"></div></div>`;
}
/** @param {{ quiet?: boolean }} [opts] quiet = background redraw: no loading placeholder. */
async function router({ quiet = false } = {}) {
  const token = ++renderToken;
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  let page = parts[0] || '';
  let id = null;
  try {
    id = parts[1] ? decodeURIComponent(parts[1]) : null;
  } catch {
    page = '';
  }
  const navPage = page === 'video' ? 'videos' : page;
  $$('#nav a').forEach((a) => (a.dataset.nav === navPage ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  renderSidebar(page === 'compte' ? id : null);
  const skel = quiet
    ? null
    : setTimeout(() => {
        if (token === renderToken) view.innerHTML = skeletonHtml();
      }, 160);
  try {
    if (page === 'compte' && id) await renderAccount(id, token);
    else if (page === 'comparer') await renderCompare(token);
    else if (page === 'alertes') await renderAlerts(token);
    else if (page === 'idees') await renderIdeas(token);
    else if (page === 'videos') await renderVideos(token);
    else if (page === 'bilan') await renderReport(token);
    else if (page === 'video' && id) await renderVideo(id, token);
    else if (page === 'reglages') await renderSettings(token);
    else if (page === 'personnaliser') await renderCustom(token);
    else await renderDashboard(token);
  } catch (err) {
    if (token === renderToken) {
      view.innerHTML = `<section class="panel empty"><h2>Page indisponible</h2><p>${F.esc(err.message)}</p><a class="btn" href="#/">${icon('back', 15)}Retour à la vue d’ensemble</a></section>`;
    }
  } finally {
    clearTimeout(skel);
  }
  if (token === renderToken) loadSidebar(page === 'compte' ? id : null);
}
window.addEventListener('hashchange', () => {
  router().then(() => view.focus({ preventScroll: true }));
  window.scrollTo(0, 0);
});

// ---------- overview ----------
const SORTS = {
  followers: ['Abonnés', (a, b) => numOr(b.summary.latest?.followers, -1) - numOr(a.summary.latest?.followers, -1)],
  growth: ['Gain sur 7 jours', (a, b) => numOr(b.summary.deltas.followers.d7?.abs, -1e15) - numOr(a.summary.deltas.followers.d7?.abs, -1e15)],
  growthPct: ['Croissance en % sur 7 jours', (a, b) => numOr(b.summary.deltas.followers.d7?.pct, -1e15) - numOr(a.summary.deltas.followers.d7?.pct, -1e15)],
  name: ['Nom', (a, b) => (a.name || '').localeCompare(b.name || '', 'fr')],
  recent: ['Ajout le plus récent', (a, b) => (Date.parse(b.addedAt) || 0) - (Date.parse(a.addedAt) || 0)],
};

function addFormHtml() {
  const P = PLATFORM[prefs.platform];
  return `<form id="add-form" class="add-form" autocomplete="off" novalidate aria-label="Suivre un compte">
    <div class="seg" role="radiogroup" aria-label="Plateforme">
      ${Object.entries(PLATFORM).map(([k, p]) => `<button type="button" role="radio" class="p-${k}" data-platform="${k}" aria-checked="${prefs.platform === k}">${icon(k, 15)}${p.label}</button>`).join('')}
    </div>
    <div class="with-ico">${icon('link', 15)}<label class="sr-only" for="add-input">Lien ou pseudo du compte</label><input id="add-input" class="input" name="input" placeholder="${F.esc(P.placeholder)}" spellcheck="false" autocapitalize="off"></div>
    <button class="btn primary" type="submit" id="add-btn">${icon('plus', 15)}Suivre</button>
    <p class="form-error add-error" id="add-error" role="alert"></p>
    <p class="add-hint" id="add-hint">Exemple : <code>${F.esc(P.example)}</code>. Le compte doit être public.</p>
    <div class="add-busy" id="add-busy" hidden></div>
  </form>`;
}

function boardHtml(accounts) {
  const withF = accounts.filter((a) => a.summary.latest?.followers != null);
  const total = withF.reduce((s, a) => s + a.summary.latest.followers, 0);
  const anyApprox = withF.some((a) => a.summary.latest.followersApprox);
  const d7 = accounts.map((a) => a.summary.deltas.followers.d7?.abs).filter((x) => x != null);
  const gain = d7.reduce((s, x) => s + x, 0);
  const yt = accounts.filter((a) => a.platform === 'youtube');
  const tt = accounts.filter((a) => a.platform === 'tiktok');
  const sum = (list, f) => list.reduce((s, a) => s + (a.summary.latest?.[f] ?? 0), 0);
  const errors = accounts.filter(hasError).length;
  const scope = [yt.length ? plural(yt.length, 'chaîne YouTube', 'chaînes YouTube') : '', tt.length ? plural(tt.length, 'compte TikTok', 'comptes TikTok') : '']
    .filter(Boolean)
    .join(' et ');
  const rows = [
    `<div><dt>${icon('trend', 16)}Gain sur 7 jours</dt><dd class="${gain > 0 ? 'up' : gain < 0 ? 'down' : ''}">${d7.length ? F.signed(gain) : `${F.DASH}<small>dès le 2ᵉ relevé</small>`}</dd></div>`,
    yt.length ? `<div><dt>${icon('eye', 16)}Vues YouTube</dt><dd>${F.compact(sum(yt, 'views'))}</dd></div>` : '',
    tt.length ? `<div><dt>${icon('heart', 16)}Likes TikTok</dt><dd>${F.compact(sum(tt, 'likes'))}</dd></div>` : '',
    `<div><dt>${icon('film', 16)}Vidéos publiées</dt><dd>${F.full(sum(accounts, 'videos'))}</dd></div>`,
    errors ? `<div><dt>${icon('alert', 16)}Comptes en erreur</dt><dd class="down">${errors}</dd></div>` : '',
  ].join('');
  return `<section class="board" aria-label="Audience cumulée">
    <div class="board-main">
      <div class="board-label">${icon('users', 16)}Abonnés cumulés</div>
      <div class="board-figure">${anyApprox ? '<span class="approx" title="Inclut des chiffres arrondis par YouTube">≈</span>' : ''}${F.full(total)}</div>
      <p class="board-sub">Sur ${scope}.${anyApprox ? ' YouTube arrondit ses abonnés publics.' : ''}</p>
    </div>
    <dl class="board-side">${rows}</dl>
  </section>`;
}

function cardHtml(a) {
  const s = a.summary;
  const L = s.latest ?? {};
  const P = PLATFORM[a.platform];
  const err = hasError(a);
  return `<article class="acc-card p-${a.platform}">
    <div class="acc-top">
      ${avatarWrap(a)}
      <div class="acc-who">
        <a class="acc-link" href="#/compte/${encodeURIComponent(a.id)}">${F.esc(a.name)}</a>
        <span class="handle">${F.esc(a.handle ?? '')}</span>
      </div>
      <button class="btn ghost icon" type="button" data-refresh="${F.esc(a.id)}" title="Actualiser" aria-label="Actualiser ${F.esc(a.name)}">${a.refreshing ? '<span class="spin"></span>' : icon('refresh', 16)}</button>
    </div>
    <div class="acc-figure">
      <div><div class="fig">${followersHtml(L)}</div><div class="acc-unit">abonnés</div></div>
      ${sparkline(s.spark, 128, 40)}
    </div>
    <div class="chips">${chip(s.deltas.followers.d1, '24 h')}${chip(s.deltas.followers.d7, '7 j')}</div>
    ${
      s.goal
        ? `<div class="goal-mini${s.goal.reached ? ' reached' : ''}" title="${s.goal.reached ? 'Objectif atteint' : `Encore ${F.esc(F.full(s.goal.remaining))} abonnés`}"><span>${icon('flag', 12)} Objectif ${F.compact(s.goal.target)}</span><span class="goal-track sm"><i data-w="${s.goal.pct * 100}"></i></span><span>${F.pct(s.goal.pct, 0)}</span></div>`
        : ''
    }
    <dl class="acc-stats">
      <div><dt>${P.reach}</dt><dd>${F.compact(L[s.reachField])}</dd></div>
      <div><dt>Vidéos</dt><dd>${F.full(L.videos)}</dd></div>
      <div><dt>Relevé</dt><dd title="${F.esc(F.dateTime(a.lastRefresh))}">${since(a.lastRefresh)}</dd></div>
    </dl>
    ${err ? `<p class="acc-error">${icon('alert', 14)}<span>${F.esc(a.lastError.message)}</span></p>` : ''}
  </article>`;
}

function tableHtml(list) {
  const rows = list
    .map((a, i) => {
      const s = a.summary;
      const L = s.latest ?? {};
      return `<tr>
        <td class="rank">${i + 1}</td>
        <td><div class="acc-cell">${avatarWrap(a, 'sm')}<div><a href="#/compte/${encodeURIComponent(a.id)}">${F.esc(a.name)}</a><div class="sub">${platHtml(a.platform)}<span class="handle">${F.esc(a.handle ?? '')}</span></div></div></div></td>
        <td class="num"><span class="fig">${followersHtml(L)}</span></td>
        <td class="num">${deltaText(s.deltas.followers.d1)}</td>
        <td class="num">${deltaText(s.deltas.followers.d7)}</td>
        <td class="num">${deltaText(s.deltas.followers.d30)}</td>
        <td class="num">${F.compact(L[s.reachField])} <span class="muted">${PLATFORM[a.platform].reachUnit}</span></td>
        <td class="num">${F.full(L.videos)}</td>
        <td>${sparkline(s.spark, 96, 28)}</td>
        <td class="num ${hasError(a) ? 'txt-down' : 'muted'}">${hasError(a) ? `${icon('alert', 13)} erreur` : since(a.lastRefresh)}</td>
      </tr>`;
    })
    .join('');
  return `<div class="panel"><div class="table-wrap"><table>
    <thead><tr><th scope="col"><span class="sr-only">Rang</span></th><th scope="col">Compte</th><th scope="col" class="num">Abonnés</th><th scope="col" class="num">24 h</th><th scope="col" class="num">7 j</th><th scope="col" class="num">30 j</th><th scope="col" class="num">Audience</th><th scope="col" class="num">Vidéos</th><th scope="col">30 derniers jours</th><th scope="col" class="num">Relevé</th></tr></thead>
    <tbody>${rows}</tbody></table></div></div>`;
}

function accountsSectionHtml(accounts) {
  const list = accounts.filter((a) => prefs.filter === 'all' || a.platform === prefs.filter).sort(SORTS[prefs.sort]?.[1] ?? SORTS.followers[1]);
  return `<div class="toolbar">
    <h2>Comptes suivis</h2>
    <div class="seg" role="radiogroup" aria-label="Filtrer par plateforme">
      ${[['all', 'Tous'], ['youtube', 'YouTube'], ['tiktok', 'TikTok']].map(([k, l]) => `<button type="button" role="radio" data-filter="${k}" aria-checked="${prefs.filter === k}">${l}</button>`).join('')}
    </div>
    <label class="sr-only" for="sort">Trier par</label>
    <select id="sort" class="select">${Object.entries(SORTS).map(([k, [l]]) => `<option value="${k}" ${prefs.sort === k ? 'selected' : ''}>Trier : ${l}</option>`).join('')}</select>
    <div class="seg" role="radiogroup" aria-label="Affichage">
      <button type="button" role="radio" data-layout="cards" aria-checked="${prefs.layout === 'cards'}" title="Cartes">${icon('grid', 15)}<span class="sr-only">Cartes</span></button>
      <button type="button" role="radio" data-layout="table" aria-checked="${prefs.layout === 'table'}" title="Classement">${icon('list', 15)}<span class="sr-only">Classement</span></button>
    </div>
  </div>
  ${
    list.length
      ? prefs.layout === 'table'
        ? tableHtml(list)
        : `<div class="acc-grid">${list.map(cardHtml).join('')}</div>`
      : '<p class="panel muted">Aucun compte pour ce filtre.</p>'
  }`;
}

function emptyHtml() {
  return `<section class="panel empty">
    <h2>Commence par suivre un compte</h2>
    <p>L’app lit les chiffres publics des chaînes YouTube et des profils TikTok, sans clé API ni connexion. Tout reste sur ${HERE}.</p>
    <ol class="steps">
      <li>Choisis YouTube ou TikTok.</li>
      <li>Colle un lien ou un @pseudo, puis clique sur « Suivre ».</li>
      <li>Reviens plus tard : chaque relevé ajoute un point aux courbes de croissance.</li>
    </ol>
  </section>`;
}

async function renderDashboard(token) {
  const [accounts, health] = await Promise.all([api('GET', '/api/accounts'), api('GET', '/api/health').catch(() => null)]);
  if (token !== renderToken) return;
  sideAccounts = accounts;
  document.title = 'Statistique Réseaux';
  const last = accounts.map((a) => Date.parse(a.lastRefresh)).filter(Number.isFinite).sort((a, b) => b - a)[0];
  const lede = accounts.length
    ? `${plural(accounts.length, 'compte suivi', 'comptes suivis')}${last ? `, dernier relevé ${F.relTime(new Date(last).toISOString())}` : ''}.`
    : 'Suis une chaîne YouTube ou un compte TikTok pour commencer.';
  view.innerHTML = `
  <header class="page-head">
    <div><h1>Vue d’ensemble</h1><p class="lede">${lede}</p></div>
    ${addFormHtml()}
  </header>
  ${readersBannerHtml(health, accounts)}
  ${(() => {
    if (!accounts.length) return emptyHtml();
    const grouped = accounts.some((a) => a.group);
    if (!grouped) prefs.group = 'all';
    const scoped = accounts.filter(inGroup);
    const bar = grouped
      ? `<div class="toolbar group-bar"><div class="seg" role="radiogroup" aria-label="Groupe">${[['all', 'Tous les comptes'], ['mine', GROUPS.mine], ['rival', GROUPS.rival]]
          .map(([k, l]) => `<button type="button" role="radio" data-group="${k}" aria-checked="${prefs.group === k}">${l} (${k === 'all' ? accounts.length : accounts.filter((a) => a.group === k).length})</button>`)
          .join('')}</div></div>`
      : '';
    return bar + (scoped.length ? boardHtml(scoped) + accountsSectionHtml(scoped) : '<p class="panel muted">Aucun compte dans ce groupe : choisis le groupe d’un compte depuis sa fiche.</p>');
  })()}`;
  $$('[data-group]').forEach((b) =>
    b.addEventListener('click', () => {
      prefs.group = b.dataset.group;
      savePrefs();
      router({ quiet: true });
    }),
  );
  bindDashboard();
  applyWidths(view);
}

function setPlatform(p) {
  prefs.platform = p;
  savePrefs();
  $$('[data-platform]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.platform === p)));
  $('#add-input').placeholder = PLATFORM[p].placeholder;
  $('#add-hint').innerHTML = `Exemple : <code>${F.esc(PLATFORM[p].example)}</code>. Le compte doit être public.`;
}

function bindDashboard() {
  $$('[data-platform]').forEach((b) => b.addEventListener('click', () => setPlatform(b.dataset.platform)));
  const input = $('#add-input');
  input.addEventListener('input', () => {
    const v = input.value.toLowerCase();
    if (v.includes('tiktok.com') && prefs.platform !== 'tiktok') setPlatform('tiktok');
    else if ((v.includes('youtube.com') || v.includes('youtu.be')) && prefs.platform !== 'youtube') setPlatform('youtube');
  });
  // The error stays under the field until the user types again.
  const showError = (message) => {
    $('#add-error').textContent = message;
    input.setAttribute('aria-invalid', String(Boolean(message)));
    if (message) input.setAttribute('aria-describedby', 'add-error');
    else input.removeAttribute('aria-describedby');
  };
  input.addEventListener('input', () => showError(''));
  $('#add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    const value = input.value.trim();
    if (!value) {
      showError('Colle un lien ou un @pseudo.');
      input.focus();
      return;
    }
    const btn = $('#add-btn');
    const busy = $('#add-busy');
    setBusy(btn, true, 'Lecture…');
    input.disabled = true;
    busy.hidden = false;
    busy.innerHTML = `<span class="spin" aria-hidden="true"></span>Lecture des chiffres publics${prefs.platform === 'tiktok' ? ', jusqu’à 20 secondes pour TikTok' : ''}…`;
    try {
      const acc = await api('POST', '/api/accounts', { platform: prefs.platform, input: value });
      toast(`${acc.name} est maintenant suivi.`);
      if (acc.lastWarning) toast(acc.lastWarning, 'error');
      await router();
    } catch (err) {
      showError(err.message);
      setBusy(btn, false);
      input.disabled = false;
      busy.hidden = true;
      input.focus();
    }
  });
  $$('[data-filter]').forEach((b) =>
    b.addEventListener('click', () => {
      prefs.filter = b.dataset.filter;
      savePrefs();
      router();
    }),
  );
  $$('[data-layout]').forEach((b) =>
    b.addEventListener('click', () => {
      prefs.layout = b.dataset.layout;
      savePrefs();
      router();
    }),
  );
  $('#sort')?.addEventListener('change', (e) => {
    prefs.sort = e.target.value;
    savePrefs();
    router();
  });
  $$('[data-refresh]').forEach((b) => b.addEventListener('click', () => refreshOne(b.dataset.refresh, b)));
}

async function refreshOne(id, btn) {
  setBusy(btn, true);
  try {
    const a = await api('POST', `/api/accounts/${encodeURIComponent(id)}/refresh`);
    toast(`${a.name} actualisé.`);
    if (a.lastWarning) toast(a.lastWarning, 'error');
  } catch (err) {
    toast(err.message, 'error');
  }
  await router();
}

// ---------- account page ----------
function rangeFilter(points, range) {
  if (range === 'all' || !points.length) return points;
  const end = points[points.length - 1].t;
  return points.filter((p) => p.t >= end - Number(range) * DAY);
}

const fmtScore = (x) => `×${x.toLocaleString('fr-FR', { maximumFractionDigits: x < 10 ? 1 : 0 })}`;
/** Score chip: views compared with a usual video of the account (×1 = usual). */
function scoreHtml(s) {
  if (!s) return `<span class="muted">${F.DASH}</span>`;
  if (s.young) return '<span class="muted" title="Publiée il y a moins de 48 h : le score arrive ensuite.">récente</span>';
  const cls = s.score >= 2 ? 'hot' : s.score >= 1.2 ? 'up' : s.score >= 0.8 ? 'mid' : 'low';
  const usual = s.kind === 'short' ? 'd’un Short habituel' : s.kind === 'long' ? 'd’une vidéo longue habituelle' : 'd’une vidéo habituelle';
  const times = s.score.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  return `<span class="score ${cls}" title="${F.esc(`${times} fois les vues ${usual} du compte (${F.full(Math.round(s.ref))} vues)`)}">${fmtScore(s.score)}</span>`;
}

function accountVideoThumb(a, v) {
  const portrait = a.platform === 'tiktok' ? ' portrait' : '';
  return v.thumb ? `<img class="thumb${portrait}" src="/media/${encodeURIComponent(v.thumb)}" alt="" loading="lazy">` : `<span class="thumb${portrait}" aria-hidden="true"></span>`;
}

/** Best videos of the account by score, with the baseline explained. */
function rankingHtml(a, current, sc) {
  if (!current.length) return '';
  const youtubeKinds = a.platform === 'youtube' && [...sc.scores.values()].some((s) => s.kind === 'short') && [...sc.scores.values()].some((s) => s.kind === 'long');
  let body;
  if (!sc.ready) {
    body = `<p class="hint">Le classement apparaît dès ${M.SCORE_MIN_VIDEOS} vidéos publiées depuis plus de 48 h (pour l’instant : ${sc.sample}).</p>`;
  } else {
    const top = M.topVideos(current, sc.scores, 5);
    const max = Math.max(...top.map((v) => sc.scores.get(v.id).score), 1);
    body = `<ol class="top-list">${top
      .map((v) => {
        const s = sc.scores.get(v.id);
        const meta = [`<span>${F.full(v.stats.views)} vues</span>`, `<span>${F.date(v.published)}</span>`, v.isShort ? '<span class="tag">Short</span>' : ''].join('');
        return `<li>${accountVideoThumb(a, v)}<div class="top-body"><a class="vid-title" href="${F.esc(F.safeUrl(v.url))}" target="_blank" rel="noopener noreferrer">${F.esc(v.title || 'Sans titre')}</a><div class="vid-meta">${meta}</div><div class="meter" aria-hidden="true"><i data-w="${(s.score / max) * 100}"></i></div></div>${scoreHtml(s)}</li>`;
      })
      .join('')}</ol>`;
  }
  const note = sc.ready
    ? `Score = vues de la vidéo ÷ vues d’une vidéo habituelle du compte (${F.full(Math.round(sc.median))} vues, médiane de ${plural(sc.sample, 'vidéo', 'vidéos')} de plus de 48 h)${youtubeKinds ? ' ; les Shorts sont comparés aux Shorts' : ''}. ×1 = habituel, ×2 = deux fois plus de vues.`
    : 'Score = vues de la vidéo comparées à une vidéo habituelle du compte. ×1 = habituel, ×2 = deux fois plus de vues.';
  return `<section class="panel" id="ranking" aria-labelledby="rank-title">
    <div class="panel-head"><h2 id="rank-title">Vidéos qui ont le mieux marché</h2></div>
    <p class="panel-note">${note}</p>
    ${body}
  </section>`;
}

function videoColumns(platform, scores = new Map()) {
  const cols = [
    { key: 'published', label: 'Vidéo', get: (v) => Date.parse(v.published) || 0 },
    { key: 'views', label: 'Vues', num: true, get: (v) => v.stats.views },
    { key: 'score', label: 'Score', num: true, get: (v) => scores.get(v.id)?.score, title: 'Vues comparées à une vidéo habituelle du compte : ×1 = habituel, ×2 = deux fois plus' },
    { key: 'gain', label: 'Sur 24 h', num: true, get: (v) => M.videoGain(v, DAY)?.abs, title: 'Vues gagnées depuis le relevé d’il y a environ 24 heures' },
    { key: 'vpd', label: 'Par jour', num: true, get: (v) => M.viewsPerDay(v), title: 'Vues moyennes par jour depuis la publication' },
    { key: 'likes', label: 'Likes', num: true, get: (v) => v.stats.likes },
  ];
  if (platform === 'tiktok') {
    cols.push(
      { key: 'comments', label: 'Comm.', num: true, get: (v) => v.stats.comments, title: 'Commentaires' },
      { key: 'shares', label: 'Partages', num: true, get: (v) => v.stats.shares },
      { key: 'saves', label: 'Favoris', num: true, get: (v) => v.stats.saves },
    );
  }
  cols.push({ key: 'eng', label: 'Engagement', num: true, get: (v) => M.engagementRate(v.stats), title: PLATFORM[platform].engagement });
  return cols;
}

function videosTableHtml(a, videos, sort, watched = new Set(), scores = new Map()) {
  const cols = videoColumns(a.platform, scores);
  const col = cols.find((c) => c.key === sort.key) ?? cols[0];
  const sorted = [...videos].sort((x, y) => {
    const d = numOr(col.get(y), -1e15) - numOr(col.get(x), -1e15);
    return sort.dir === 'asc' ? -d : d;
  });
  const maxViews = Math.max(1, ...videos.map((v) => v.stats.views ?? 0));
  const head = cols
    .map((c) => {
      const active = c.key === col.key;
      return `<th scope="col" class="${c.num ? 'num' : ''}" ${active ? `aria-sort="${sort.dir === 'asc' ? 'ascending' : 'descending'}"` : ''} ${c.title ? `title="${F.esc(c.title)}"` : ''}><button type="button" class="sort" data-sort="${c.key}">${c.label}${active ? icon(sort.dir === 'asc' ? 'up' : 'down', 12) : ''}</button></th>`;
    })
    .join('');
  const rows = sorted
    .map((v) => {
      const gain = M.videoGain(v, DAY);
      const thumb = accountVideoThumb(a, v);
      const meta = [`<span>${F.date(v.published)}</span>`, v.duration ? `<span>${F.duration(v.duration)}</span>` : '', v.isShort ? '<span class="tag">Short</span>' : ''].join('');
      const eng = M.engagementRate(v.stats);
      const cells = [
        `<td><div class="vid">${thumb}<div><a class="vid-title" href="${F.esc(F.safeUrl(v.url))}" target="_blank" rel="noopener noreferrer">${F.esc(v.title || 'Sans titre')}</a><div class="vid-meta">${meta}</div></div></div></td>`,
        `<td class="num">${F.full(v.stats.views)}<div class="meter" aria-hidden="true"><i data-w="${((v.stats.views ?? 0) / maxViews) * 100}"></i></div></td>`,
        `<td class="num">${scoreHtml(scores.get(v.id))}</td>`,
        `<td class="num">${gain ? `<span class="${gain.abs > 0 ? 'txt-up' : ''}" title="Depuis le ${F.esc(F.dateTime(gain.from))}">${F.signed(gain.abs)}</span>` : `<span class="muted">${F.DASH}</span>`}</td>`,
        `<td class="num">${F.compact(M.viewsPerDay(v))}</td>`,
        `<td class="num">${F.full(v.stats.likes)}</td>`,
      ];
      if (a.platform === 'tiktok') cells.push(`<td class="num">${F.full(v.stats.comments)}</td>`, `<td class="num">${F.full(v.stats.shares)}</td>`, `<td class="num">${F.full(v.stats.saves)}</td>`);
      cells.push(`<td class="num">${F.pct(eng, 2)}</td>`);
      cells.push(
        `<td class="num">${
          watched.has(v.id)
            ? `<span class="tag">${icon('check', 12)} Suivie</span>`
            : `<button type="button" class="btn ghost small" data-watch="${F.esc(v.url)}" title="Suivre cette vidéo heure par heure">${icon('plus', 13)}Suivre</button>`
        }</td>`,
      );
      return `<tr>${cells.join('')}</tr>`;
    })
    .join('');
  return `<div class="table-wrap"><table><thead><tr>${head}<th scope="col"><span class="sr-only">Suivi</span></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

const GOAL_STEPS = [100, 250, 500, 1e3, 2.5e3, 5e3, 1e4, 2.5e4, 5e4, 1e5, 2.5e5, 5e5, 1e6, 2.5e6, 5e6, 1e7, 2.5e7, 5e7, 1e8, 2.5e8, 5e8, 1e9];

/** Followers goal: progress bar, what is left, estimated arrival date at the current pace. */
function goalHtml(s) {
  const g = s.goal;
  const cur = s.latest?.followers;
  const suggestions = GOAL_STEPS.filter((x) => cur == null || x > cur).slice(0, 3);
  const form = `<form class="goal-form" id="goal-form" novalidate>
      <label class="sr-only" for="goal-input">Objectif d’abonnés</label>
      <input id="goal-input" class="input" type="number" min="1" step="1" inputmode="numeric" placeholder="Nombre d’abonnés visé">
      <button class="btn primary" type="submit">${icon('flag', 15)}${g ? 'Changer l’objectif' : 'Fixer l’objectif'}</button>
      ${suggestions.length ? `<span class="goal-sugg"><span class="muted small">Suggestions :</span>${suggestions.map((x) => `<button type="button" class="btn small" data-goal="${x}">${F.full(x)}</button>`).join('')}</span>` : ''}
    </form>`;
  if (!g) {
    return `<section class="panel goal" id="goal"><h2>Objectif</h2><p class="prose">Fixe un nombre d’abonnés à atteindre : l’app suit ta progression et estime la date d’arrivée.</p>${form}</section>`;
  }
  const meta = g.reached
    ? `${icon('check', 14)} Objectif atteint${g.reachedAt ? ` le ${F.date(g.reachedAt)}` : ''}. Fixe le suivant quand tu veux.`
    : `Encore ${F.full(g.remaining)} abonnés. ${
        g.eta
          ? `Arrivée estimée vers le <strong>${F.date(g.eta)}</strong>, au rythme actuel (${F.signed(s.forecast.perDay)} par jour sur 14 jours).`
          : 'Au rythme actuel, le compte ne progresse pas : la date d’arrivée ne peut pas être estimée.'
      }`;
  return `<section class="panel goal${g.reached ? ' reached' : ''}" id="goal" aria-labelledby="goal-title">
    <div class="panel-head"><h2 id="goal-title">${icon('flag', 16)} Objectif : ${F.full(g.target)} abonnés</h2><span class="spacer"></span>
      <button class="btn ghost small" type="button" id="goal-edit">Modifier</button>
      <button class="btn ghost small danger" type="button" id="goal-remove">Retirer</button></div>
    <div class="goal-row"><span class="goal-pct fig">${F.pct(g.pct, 0)}</span><div class="goal-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(g.pct * 100)}" aria-label="Progression vers l’objectif"><i data-w="${g.pct * 100}"></i></div></div>
    <p class="goal-meta">${meta}</p>
    <div id="goal-edit-zone" hidden>${form}</div>
  </section>`;
}

const fmtRatio = (r) => (r == null ? F.DASH : `×${r.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`);

// ---------- compare two periods ----------
const PERIODS = [
  ['week', 'Semaine'],
  ['month', 'Mois'],
  ['30d', '30 jours'],
  ['year', 'Sur un an'],
];
const PERIOD_NAMES = {
  week: ['Cette semaine', 'Semaine dernière'],
  month: ['Ce mois-ci', 'Mois dernier'],
  '30d': ['30 derniers jours', 'Les 30 jours d’avant'],
  year: ['30 derniers jours', 'Il y a un an'],
};

function periodRange({ start, end }, { withYear = false, endsNow = false } = {}) {
  const f = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
  return `${f(start)} → ${endsNow ? 'aujourd’hui' : f(end - 1)}`;
}

/** "+34 %" when the previous value is positive, otherwise the plain difference. */
function periodDiff(cur, prev, { pct = true } = {}) {
  if (cur == null || prev == null) return `<span class="muted">${F.DASH}</span>`;
  const d = cur - prev;
  const cls = d > 0 ? 'txt-up' : d < 0 ? 'txt-down' : 'muted';
  if (pct && prev > 0) {
    const p = d / prev;
    return `<span class="${cls}">${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p * 100).toLocaleString('fr-FR', { maximumFractionDigits: Math.abs(p) < 0.1 ? 1 : 0 })} %</span>`;
  }
  return `<span class="${cls}">${d === 0 ? '=' : F.signed(d)}</span>`;
}

/** Table body of the period comparison (redrawn when the period kind changes). */
function periodsTableHtml(a, snaps, videos, sc, kind) {
  const reach = M.reachField(a.platform);
  const per = M.comparePeriods(kind);
  const cur = M.periodStats(snaps, videos, per.current, { reach, scores: sc.scores });
  const prev = M.periodStats(snaps, videos, per.previous, { reach, scores: sc.scores });
  const [nameCur, namePrev] = PERIOD_NAMES[per.kind];
  const withYear = per.kind === 'year';
  let since = null; // tracking started during a period: its gain counts from the first reading
  const cell = (g) => {
    if (!g) return `<span class="muted">${F.DASH}</span>`;
    if (g.since) since = g.since;
    return `${F.signed(g.value)}${g.since ? '<sup>*</sup>' : ''}`;
  };
  const rows = [
    ['Abonnés gagnés', 'followers', true],
    [reach === 'views' ? 'Vues gagnées' : 'Likes gagnés', reach, true],
    ['Vidéos publiées', 'videos', false],
  ]
    .map(([label, field, pct]) => {
      const c = cur.gains[field];
      const p = prev.gains[field];
      const fmt = (g) => (field === 'videos' && g ? `${F.full(g.value)}${g.since ? '<sup>*</sup>' : ''}` : cell(g));
      if (field === 'videos') [c, p].forEach((g) => g?.since && (since = g.since));
      return `<tr><th scope="row">${label}</th><td class="num">${fmt(c)}</td><td class="num">${fmt(p)}</td><td class="num">${periodDiff(c?.value, p?.value, { pct })}</td></tr>`;
    })
    .join('');
  const bestCell = (s) =>
    s.best
      ? `<div class="per-best"><a class="vid-title" href="${F.esc(F.safeUrl(s.best.url))}" target="_blank" rel="noopener noreferrer">${F.esc(s.best.title || 'Sans titre')}</a>${scoreHtml(sc.scores.get(s.best.id))}</div>`
      : `<span class="muted">${F.DASH}</span>`;
  const notes = [];
  if (since) notes.push(`* Depuis le premier relevé, le ${F.date(new Date(since).toISOString())}.`);
  if (Object.values(prev.gains).every((g) => g == null)) {
    notes.push('Pas encore de relevé sur la période précédente : l’app ne suivait pas ce compte. Tu peux saisir des chiffres passés avec « Ajouter un relevé ».');
  }
  if (a.platform === 'youtube') notes.push('YouTube arrondit les abonnés : sur une courte période, l’écart peut rester à zéro.');
  notes.push('La période précédente a la même durée que l’actuelle, pour comparer à date égale.');
  return `<div class="table-wrap"><table class="per-table">
      <thead><tr><th scope="col"><span class="sr-only">Mesure</span></th>
        <th scope="col" class="num">${nameCur}<small>${periodRange(per.current, { withYear, endsNow: true })}</small></th>
        <th scope="col" class="num">${namePrev}<small>${periodRange(per.previous, { withYear })}</small></th>
        <th scope="col" class="num">Écart</th></tr></thead>
      <tbody>${rows}
        <tr><th scope="row">Meilleure vidéo publiée</th><td>${bestCell(cur)}</td><td>${bestCell(prev)}</td><td></td></tr>
      </tbody>
    </table></div>
    <p class="hint">${notes.join(' ')}</p>`;
}

function periodsHtml() {
  return `<section class="panel" aria-labelledby="per-title">
    <div class="panel-head">
      <h2 id="per-title">Comparer deux périodes</h2>
      <span class="spacer"></span>
      <div class="seg" role="radiogroup" aria-label="Périodes comparées">${PERIODS.map(([k, l]) => `<button type="button" role="radio" data-period="${k}" aria-checked="${prefs.period === k}">${l}</button>`).join('')}</div>
    </div>
    <div id="periods"></div>
  </section>`;
}

/** "What works in titles": features of the titles compared through the video scores. */
function titlesHtml(videos, sc) {
  const ti = M.titleInsights(videos, sc.scores);
  const head = '<div class="panel-head"><h2 id="titles-title">Ce qui marche dans les titres</h2></div>';
  if (!ti.ready) {
    return `<section class="panel" id="titles" aria-labelledby="titles-title">${head}<p class="prose">Il faut au moins ${M.TITLE_MIN_VIDEOS} vidéos publiées depuis plus de 48 heures pour comparer les titres (${ti.sample} pour l’instant). L’app garde les anciennes vidéos à chaque relevé : l’analyse s’affine avec le temps.</p></section>`;
  }
  const tip = ti.tips.find((t) => t.good);
  const avoid = ti.tips.find((t) => !t.good);
  const what = (t) => `<strong>${F.esc(t.label.toLowerCase())}</strong>`;
  const sentences = [
    tip ? `Les titres avec ${what(tip)} font en médiane ${fmtRatio(tip.ratio)} par rapport aux autres (${plural(tip.n, 'vidéo', 'vidéos')}).` : '',
    avoid ? `${tip ? 'À l’inverse, ceux' : 'Les titres'} avec ${what(avoid)} font moins bien : ${fmtRatio(avoid.ratio)} (${plural(avoid.n, 'vidéo', 'vidéos')}).` : '',
  ].filter(Boolean);
  const lead = sentences.length
    ? `<div class="alert advice">${icon(tip ? 'trend' : 'info', 16)}<span>${sentences.join(' ')}</span></div>`
    : `<p class="hint">Aucun élément de titre ne se détache encore nettement (il faut 20 % d’écart et au moins ${M.TITLE_MIN_GROUP} vidéos avec et sans).</p>`;
  const row = ({ label, value, width, n, cls = '', title = '' }) =>
    `<li class="${cls}"${title ? ` title="${F.esc(title)}"` : ''}><span class="ins-label">${cls.includes('best') ? icon('check', 12) : ''}${F.esc(label)}</span><span class="ins-bar" aria-hidden="true"><i data-w="${width}"></i></span><span class="ins-val">${fmtRatio(value)}</span><span class="ins-n">${n}</span></li>`;
  const maxF = Math.max(...ti.features.map((f) => f.ratio ?? 0), 1);
  const features = ti.features
    .map((f) =>
      row({
        label: f.label,
        value: f.ratio,
        width: ((f.ratio ?? 0) / maxF) * 100,
        n: `${f.n} avec, ${f.nWithout} sans`,
        cls: [f.ratio == null ? 'few' : '', f.id === tip?.id ? 'best' : ''].filter(Boolean).join(' '),
        title: f.ratio == null ? `Il faut au moins ${M.TITLE_MIN_GROUP} vidéos avec et ${M.TITLE_MIN_GROUP} sans pour comparer.` : `Score médian : ${fmtRatio(f.withMedian)} avec, ${fmtRatio(f.withoutMedian)} sans`,
      }),
    )
    .join('');
  const maxL = Math.max(...ti.lengths.map((l) => l.median ?? 0), 1);
  const lengths = ti.lengths
    .map((l) => row({ label: l.label, value: l.median, width: (l.median / maxL) * 100, n: plural(l.n, 'vidéo', 'vidéos'), cls: [l.n < M.TITLE_MIN_GROUP ? 'few' : '', l === ti.bestLength ? 'best' : ''].filter(Boolean).join(' '), title: 'Score médian des vidéos' }))
    .join('');
  const maxH = Math.max(...ti.hashtags.map((h) => h.median), 1);
  const tags = ti.hashtags.length
    ? `<ul class="ins-list">${ti.hashtags.map((h) => row({ label: `#${h.tag}`, value: h.median, width: (h.median / maxH) * 100, n: plural(h.n, 'vidéo', 'vidéos'), title: 'Score médian des vidéos avec ce hashtag' })).join('')}</ul>`
    : `<p class="muted small">Aucun hashtag utilisé dans au moins ${M.TITLE_MIN_GROUP} vidéos.</p>`;
  return `<section class="panel" id="titles" aria-labelledby="titles-title">
    ${head}
    <p class="panel-note">D’après ${plural(ti.sample, 'vidéo', 'vidéos')} de plus de 48 heures et leur score (×1,0 = vidéo habituelle). « Avec » comparé à « sans » : ×1,5 veut dire 50 % de vues en plus.${ti.sample < 20 ? ' Avec moins de 20 vidéos, un écart peut venir du hasard.' : ''}</p>
    ${lead}
    <div class="ins-grid">
      <div class="ins-dim"><h3>Dans le titre</h3><ul class="ins-list">${features}</ul></div>
      <div class="ins-dim"><h3>Longueur</h3><ul class="ins-list">${lengths}</ul></div>
      <div class="ins-dim"><h3>Hashtags</h3>${tags}</div>
    </div>
  </section>`;
}

/** "When to post": weekday, time slot and format compared to the account's usual views. */
function insightsHtml(a, videos) {
  const ins = M.postingInsights(videos, { platform: a.platform });
  if (ins.sample < 4) {
    return `<section class="panel" id="insights"><h2>Quand publier ?</h2><p class="prose">Il faut au moins 4 vidéos publiées depuis plus de 48 heures pour comparer les jours et les heures${ins.sample ? ` (${plural(ins.sample, 'disponible', 'disponibles')} pour l’instant)` : ''}. L’app garde les anciennes vidéos à chaque relevé : l’analyse s’affine avec le temps.</p></section>`;
  }
  const tip = ins.tips[0];
  const lead = tip
    ? `<div class="alert advice">${icon('trend', 16)}<span><strong>${F.esc(tip.label)}</strong> : tes vidéos y font en médiane ${fmtRatio(tip.ratio)} tes vues habituelles (${plural(tip.n, 'vidéo', 'vidéos')}).</span></div>`
    : `<p class="hint">Aucun créneau ne se détache encore nettement. Il faut au moins ${M.INSIGHT_MIN_VIDEOS} vidéos dans un créneau et 20 % de vues en plus que d’habitude.</p>`;
  const dims = ins.dims
    .map((d) => {
      if (!d.rows.length) {
        return `<div class="ins-dim"><h3>${d.title}</h3><p class="muted small">Durées inconnues : active le détail des vidéos TikTok dans Réglages.</p></div>`;
      }
      const max = Math.max(...d.rows.map((r) => r.ratio ?? 0), 1);
      return `<div class="ins-dim"><h3>${d.title}</h3><ul class="ins-list">${d.rows
        .map((r) => {
          const cls = [r === d.best ? 'best' : '', r.n < M.INSIGHT_MIN_VIDEOS ? 'few' : ''].filter(Boolean).join(' ');
          return `<li class="${cls}" title="Vues médianes : ${F.esc(F.full(r.median))}"><span class="ins-label">${r === d.best ? icon('check', 12) : ''}${F.esc(r.label)}</span><span class="ins-bar" aria-hidden="true"><i data-w="${((r.ratio ?? 0) / max) * 100}"></i></span><span class="ins-val">${fmtRatio(r.ratio)}</span><span class="ins-n">${plural(r.n, 'vidéo', 'vidéos')}</span></li>`;
        })
        .join('')}</ul></div>`;
    })
    .join('');
  return `<section class="panel" id="insights" aria-labelledby="ins-title">
    <div class="panel-head"><h2 id="ins-title">Quand publier ?</h2></div>
    <p class="panel-note">D’après ${plural(ins.sample, 'vidéo publiée', 'vidéos publiées')} depuis plus de 48 heures, à l’heure de ton ordinateur. ×1,0 correspond à la médiane du compte (${F.compact(ins.baseMedian)} vues) ; les créneaux grisés ont moins de ${M.INSIGHT_MIN_VIDEOS} vidéos.</p>
    ${lead}
    <div class="ins-grid">${dims}</div>
  </section>`;
}

function historyHtml(a, snaps) {
  const reach = M.reachField(a.platform);
  const recent = snaps.slice(-150).reverse();
  return `<details class="panel" id="history">
    <summary>Historique des relevés (${snaps.length})</summary>
    <p class="panel-note">Les 150 derniers relevés. L’export CSV contient tout l’historique.</p>
    <div class="table-wrap"><table>
      <thead><tr><th scope="col">Date</th><th scope="col" class="num">Abonnés</th><th scope="col" class="num">${PLATFORM[a.platform].reach}</th><th scope="col" class="num">Vidéos</th><th scope="col">Source</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${recent
        .map(
          (s) => `<tr><td>${F.dateTime(s.t)}</td><td class="num">${s.followersApprox ? '≈' : ''}${F.full(s.followers)}</td><td class="num">${F.full(s[reach])}</td><td class="num">${F.full(s.videos)}</td><td>${s.source === 'manual' ? '<span class="tag">Manuel</span>' : '<span class="muted">Automatique</span>'}</td>
          <td class="num"><button type="button" class="btn ghost small danger" data-del-snap="${F.esc(s.t)}" aria-label="Supprimer le relevé du ${F.esc(F.dateTime(s.t))}">${icon('trash', 14)}Supprimer</button></td></tr>`,
        )
        .join('')}</tbody>
    </table></div>
  </details>`;
}

function manualDialogHtml(a) {
  const reach = M.reachField(a.platform);
  return `<dialog id="manual" aria-labelledby="manual-title">
    <form id="manual-form" novalidate>
      <h2 id="manual-title">Ajouter un relevé</h2>
      <p class="muted">Pour saisir un chiffre passé (depuis YouTube Studio ou TikTok Analytics, par exemple) ou combler un trou. Laisse vide ce que tu ne connais pas.</p>
      <div class="form-grid">
        <label class="field"><span>Date et heure</span><input class="input" type="datetime-local" name="t" required value="${F.toLocalInput()}"></label>
        <label class="field"><span>Abonnés</span><input class="input" type="number" name="followers" min="0" step="1" inputmode="numeric"></label>
        <label class="field"><span>${PLATFORM[a.platform].reach}</span><input class="input" type="number" name="${reach}" min="0" step="1" inputmode="numeric"></label>
        <label class="field"><span>Vidéos publiées</span><input class="input" type="number" name="videos" min="0" step="1" inputmode="numeric"></label>
      </div>
      <p class="form-error" id="manual-error" role="alert"></p>
      <div class="dialog-actions">
        <button type="button" class="btn" id="manual-cancel">Annuler</button>
        <button type="submit" class="btn primary">Ajouter le relevé</button>
      </div>
    </form>
  </dialog>`;
}

/** Today as YYYY-MM-DD in local time (value of an <input type="date">). */
const todayLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

/** Notes pinned on the curves: list (newest first) + add form. */
function notesPanelHtml(notes, effect = () => '') {
  const list = notes.length
    ? `<ul class="notes-list">${[...notes]
        .reverse()
        .map(
          (n) =>
            `<li><span class="note-dot" aria-hidden="true"></span><div class="note-body"><span class="note-date">${F.date(n.t)}</span><span class="note-text">${F.esc(n.text)}</span>${effect(n)}</div><button class="btn ghost icon" type="button" data-note-del="${F.esc(n.id)}" title="Supprimer la note" aria-label="Supprimer la note du ${F.date(n.t)}">${icon('trash', 15)}</button></li>`,
        )
        .join('')}</ul>`
    : '<p class="hint">Marque un jour pour expliquer un pic ou une chute : « collab avec Léa », « vidéo sponsorisée », « live ». Un repère orange apparaît alors sur les courbes.</p>';
  const today = todayLocal();
  return `<div class="notes">
    <h3 class="chart-sub">Notes sur les courbes${notes.length ? ` (${notes.length})` : ''}</h3>
    ${list}
    <form class="note-form" id="note-form" novalidate>
      <label class="sr-only" for="note-day">Jour</label>
      <input class="input" type="date" id="note-day" value="${today}" max="${today}" required>
      <label class="sr-only" for="note-text">Note</label>
      <input class="input note-input" id="note-text" maxlength="140" placeholder="Collab avec Léa, vidéo sponsorisée, live…" autocomplete="off">
      <button class="btn" type="submit">${icon('plus', 15)}Ajouter la note</button>
    </form>
  </div>`;
}

async function renderAccount(id, token) {
  const data = await api('GET', `/api/accounts/${encodeURIComponent(id)}`);
  if (token !== renderToken) return;
  const { account: a, snapshots: snaps, videos } = data;
  const watchedIds = new Set(data.watched ?? []);
  const s = a.summary;
  const L = s.latest ?? {};
  const P = PLATFORM[a.platform];
  const reach = s.reachField;
  const vs = s.videos;
  const err = hasError(a);
  document.title = `${a.name} · Statistique Réseaux`;
  const metrics = [
    ['followers', 'Abonnés'],
    [reach, P.reach],
    ['videos', 'Vidéos'],
  ];
  if (!metrics.some(([k]) => k === prefs.metric)) prefs.metric = 'followers';
  // Per-account table state (a "Shorts" filter on a YouTube channel must not empty a TikTok table).
  const vstate = videoState(a.id);
  const { current, archived } = M.splitVideos(a, videos);
  const sc = M.videoScores(current, { platform: a.platform, targets: [...current, ...archived] });
  if (!archived.length) vstate.archive = false;
  const shown = vstate.archive ? archived : current;
  const shorts = shown.filter((v) => v.isShort).length;
  const canFilter = a.platform === 'youtube' && shorts > 0 && shorts < shown.length;
  if (!canFilter) vstate.filter = 'all';
  const fc = s.forecast;
  const meta = [
    platHtml(a.platform),
    a.handle ? `<span>${F.esc(a.handle)}</span>` : '',
    a.meta?.country ? `<span>${F.esc(a.meta.country)}</span>` : '',
    a.meta?.joined ? `<span>Créé le ${F.date(a.meta.joined)}</span>` : '',
    a.platform === 'tiktok' && L.following != null ? `<span>${F.full(L.following)} abonnements</span>` : '',
    `<a href="${F.esc(F.safeUrl(a.url))}" target="_blank" rel="noopener noreferrer">${P.open}${icon('external', 13)}</a>`,
  ]
    .filter(Boolean)
    .join('');
  const desc = (a.meta?.description || '').trim();
  const reachDelta = s.deltas[reach]?.d7;
  const vidDelta = s.deltas.videos?.d30;
  const notes = a.notes ?? [];
  const marks = notes.map((n) => ({ t: Date.parse(n.t), text: n.text }));

  view.innerHTML = `
  <a class="back" href="#/">${icon('back', 16)}Vue d’ensemble</a>
  <header class="acc-head">
    ${avatarWrap(a, 'lg')}
    <div class="who">
      <h1>${F.esc(a.name)}</h1>
      <div class="acc-meta">${meta}</div>
    </div>
    <div class="acc-actions">
      <button class="btn primary" type="button" id="acc-refresh">${icon('refresh', 15)}Actualiser</button>
      <button class="btn" type="button" id="acc-manual">${icon('pen', 15)}Ajouter un relevé</button>
      <details class="menu"><summary class="btn">${icon('download', 15)}Exporter</summary>
        <div class="menu-list">
          <a href="/api/accounts/${encodeURIComponent(a.id)}/snapshots.csv" download>${icon('list', 15)}Historique des relevés (CSV)</a>
          <a href="/api/accounts/${encodeURIComponent(a.id)}/videos.csv" download>${icon('film', 15)}Vidéos (CSV)</a>
        </div>
      </details>
      <label class="sr-only" for="acc-group">Groupe</label>
      <select id="acc-group" class="select" title="Groupe du compte">${[['', 'Sans groupe'], ['mine', GROUPS.mine], ['rival', GROUPS.rival]]
        .map(([k, l]) => `<option value="${k}" ${(a.group ?? '') === k ? 'selected' : ''}>${l}</option>`)
        .join('')}</select>
      <button class="btn ghost danger icon" type="button" id="acc-delete" title="Supprimer ce compte" aria-label="Supprimer ce compte">${icon('trash', 17)}</button>
    </div>
  </header>
  ${desc ? `<p class="acc-desc">${F.esc(desc.length > 280 ? `${desc.slice(0, 280)}…` : desc)}</p>` : ''}
  ${err ? `<div class="alert err" role="alert">${icon('alert', 16)}<span>Le dernier relevé a échoué (${F.relTime(a.lastError.at)}) : ${F.esc(a.lastError.message)}</span></div>` : ''}
  ${a.lastWarning && !err ? `<div class="alert warn">${icon('info', 16)}<span>${F.esc(a.lastWarning)}</span></div>` : ''}
  <p class="status-line"><span>${icon('clock', 14)}Dernier relevé ${F.relTime(a.lastRefresh)}</span><span>${icon('list', 14)}${plural(s.snapshotCount, 'relevé', 'relevés')} en historique</span><span>${icon('plus', 14)}Suivi depuis le ${F.date(a.addedAt)}</span></p>

  <section class="board account" aria-label="Chiffres clés">
    <div class="board-main">
      <div class="board-label">${icon('users', 16)}Abonnés</div>
      <div class="board-figure">${followersHtml(L, { full: true })}</div>
      <div class="board-sub chips">${chip(s.deltas.followers.d1, '24 h', { pct: true })}${chip(s.deltas.followers.d7, '7 j', { pct: true })}${chip(s.deltas.followers.d30, '30 j', { pct: true })}</div>
      ${L.followersApprox ? '<p class="board-note">YouTube arrondit publiquement les abonnés à trois chiffres : la courbe avance par paliers.</p>' : ''}
    </div>
    <dl class="board-side">
      <div><dt>${icon(reach === 'views' ? 'eye' : 'heart', 16)}${P.reach}</dt><dd title="${F.esc(F.full(L[reach]))}">${F.compact(L[reach])}${reachDelta ? `<small>${F.signed(reachDelta.abs)} en 7 j</small>` : ''}</dd></div>
      <div><dt>${icon('film', 16)}Vidéos publiées</dt><dd>${F.full(L.videos)}${vidDelta ? `<small>${F.signed(vidDelta.abs)} en 30 j</small>` : ''}</dd></div>
      <div><dt>${icon('trend', 16)}Abonnés dans 30 jours</dt><dd>${fc ? `${L.followersApprox ? '≈' : ''}${F.compact(fc.value)}<small>${F.signed(fc.perDay)} par jour</small>` : `${F.DASH}<small>après 12 h de suivi</small>`}</dd></div>
    </dl>
  </section>

  ${goalHtml(s)}
  <dl class="strip" aria-label="Vidéos récentes">
    <div><dt>Vues médianes par vidéo</dt><dd><span class="fig">${F.compact(vs.medianViews)}</span><p class="sub">Sur ${plural(vs.count, 'vidéo récente', 'vidéos récentes')}</p></dd></div>
    <div><dt>Engagement moyen</dt><dd><span class="fig">${F.pct(vs.avgEngagement, 2)}</span><p class="sub">${P.engagement}</p></dd></div>
    <div><dt>Rythme de publication</dt><dd><span class="fig">${vs.postsPerWeek != null ? `${vs.postsPerWeek.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} par sem.` : F.DASH}</span><p class="sub">D’après les vidéos récentes</p></dd></div>
    <div><dt>Dernière publication</dt><dd><span class="fig">${vs.lastPostAt ? since(vs.lastPostAt) : F.DASH}</span><p class="sub">${vs.lastPostAt ? F.date(vs.lastPostAt) : ''}</p></dd></div>
  </dl>

  <section class="panel" aria-labelledby="evo-title">
    <div class="panel-head">
      <h2 id="evo-title">Évolution</h2>
      <span class="spacer"></span>
      <div class="chart-controls">
        <div class="seg" role="radiogroup" aria-label="Mesure">${metrics.map(([k, l]) => `<button type="button" role="radio" data-metric="${k}" aria-checked="${prefs.metric === k}">${l}</button>`).join('')}</div>
        <div class="seg" role="radiogroup" aria-label="Période">${RANGES.map(([k, l]) => `<button type="button" role="radio" data-range="${k}" aria-checked="${prefs.range === k}">${l}</button>`).join('')}</div>
      </div>
    </div>
    <div id="chart-main"></div>
    <h3 class="chart-sub">Gain par jour</h3>
    <div id="chart-gains"></div>
    ${snaps.length < 2 ? '<p class="hint">Les courbes se remplissent à chaque relevé automatique, tant que l’app tourne. Tu peux aussi saisir des chiffres passés avec « Ajouter un relevé ».</p>' : ''}
    ${notesPanelHtml(notes, (n) => noteEffectHtml(snaps, n, { reach, reachName: reach === 'views' ? 'vues' : 'likes' }))}
  </section>

  ${snaps.length ? periodsHtml() : ''}

  <section class="panel" aria-labelledby="vid-title">
    <div class="panel-head">
      <h2 id="vid-title">${vstate.archive ? 'Vidéos archivées' : 'Vidéos récentes'} (${shown.length})</h2>
      <span class="spacer"></span>
      ${
        canFilter
          ? `<div class="seg" role="radiogroup" aria-label="Type de vidéo">${[['all', 'Toutes'], ['long', 'Vidéos'], ['short', 'Shorts']].map(([k, l]) => `<button type="button" role="radio" data-vf="${k}" aria-checked="${vstate.filter === k}">${l}</button>`).join('')}</div>`
          : ''
      }
      ${
        archived.length
          ? `<div class="seg" role="radiogroup" aria-label="Période des vidéos"><button type="button" role="radio" data-arch="0" aria-checked="${!vstate.archive}">Actuelles (${current.length})</button><button type="button" role="radio" data-arch="1" aria-checked="${vstate.archive}">${icon('archive', 14)}Archives (${archived.length})</button></div>`
          : ''
      }
    </div>
    <p class="panel-note">${
      vstate.archive
        ? 'Ces vidéos ne figurent plus dans le flux public : leurs chiffres sont figés au dernier relevé où elles apparaissaient. Elles ne comptent pas dans les moyennes.'
        : `${a.platform === 'youtube' ? 'Les 15 dernières vidéos publiées, d’après le flux public de YouTube, qui ne donne pas les commentaires.' : 'Les 10 dernières vidéos du profil.'} La colonne « Sur 24 h » se remplit à partir du deuxième relevé.`
    }</p>
    <div id="videos">${shown.length ? '' : '<p class="chart-empty">Aucune vidéo récente trouvée.</p>'}</div>
  </section>

  ${rankingHtml(a, current, sc)}
  ${current.length ? titlesHtml(videos, sc) : ''}
  ${insightsHtml(a, videos)}
  ${recordsPanelHtml(snaps, videos)}
  ${growthPanelsHtml(snaps, current, videos)}
  ${historyHtml(a, snaps)}
  ${manualDialogHtml(a)}`;

  const drawCharts = () => {
    const field = prefs.metric;
    const label = metrics.find(([k]) => k === field)?.[1] ?? field;
    const pts = snaps.filter((x) => x[field] != null).map((x) => ({ t: Date.parse(x.t), v: x[field] }));
    lineChart($('#chart-main'), {
      series: [{ name: label, slot: 1, points: rangeFilter(pts, prefs.range) }],
      yFormat: F.compact,
      tipFormat: (v) => F.full(v),
      ariaLabel: `${label} de ${a.name} sur la période choisie. Flèches gauche et droite pour parcourir les relevés.`,
      height: 290,
      marks,
    });
    const series = M.dailySeries(snaps, field).map((p) => ({ ...p, t: Date.parse(p.t) }));
    const gains = M.dailyGains(series).map((g) => ({ t: g.t, v: g.gain }));
    const range = prefs.range === 'all' ? Infinity : Number(prefs.range);
    const end = gains.length ? gains[gains.length - 1].t : 0;
    columnChart($('#chart-gains'), {
      points: gains.filter((g) => g.t >= end - range * DAY),
      yFormat: (v) => (v === 0 ? '0' : F.signed(v)),
      tipFormat: (v) => `${F.signed(v, F.full)} ${label.toLowerCase()}`,
      ariaLabel: `Gain quotidien de ${label.toLowerCase()}. Flèches gauche et droite pour parcourir les jours.`,
      marks,
    });
  };
  drawCharts();
  const drawPeriods = () => {
    const box = $('#periods');
    if (box) box.innerHTML = periodsTableHtml(a, snaps, videos, sc, prefs.period);
  };
  drawPeriods();
  $$('[data-period]').forEach((b) =>
    b.addEventListener('click', () => {
      prefs.period = b.dataset.period;
      savePrefs();
      $$('[data-period]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      drawPeriods();
    }),
  );
  $('#note-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const day = $('#note-day').value;
    const text = $('#note-text').value.trim();
    if (!day) return toast('Choisis le jour de la note.', 'error');
    if (!text) return toast('Écris la note.', 'error');
    try {
      await api('POST', `/api/accounts/${encodeURIComponent(a.id)}/notes`, { t: new Date(`${day}T12:00`).toISOString(), text });
      toast('Note ajoutée sur les courbes.');
      router({ quiet: true });
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  $$('[data-note-del]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Supprimer cette note ?')) return;
      try {
        await api('DELETE', `/api/accounts/${encodeURIComponent(a.id)}/notes/${encodeURIComponent(b.dataset.noteDel)}`);
        toast('Note supprimée.');
        router({ quiet: true });
      } catch (err) {
        toast(err.message, 'error');
      }
    }),
  );
  applyWidths($('#insights'));
  applyWidths($('#goal'));
  applyWidths($('#ranking'));
  applyWidths($('#titles'));
  const saveGoal = async (target) => {
    try {
      await api('PUT', `/api/accounts/${encodeURIComponent(a.id)}/goal`, { target });
      toast(target ? 'Objectif enregistré.' : 'Objectif retiré.');
      router({ quiet: true });
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  $('#goal-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#goal-input').value.trim();
    if (!v) return toast('Indique un nombre d’abonnés.', 'error');
    saveGoal(Number(v));
  });
  $$('[data-goal]').forEach((b) => b.addEventListener('click', () => saveGoal(Number(b.dataset.goal))));
  $('#goal-edit')?.addEventListener('click', () => {
    $('#goal-edit-zone').hidden = false;
    $('#goal-input').focus();
  });
  $('#goal-remove')?.addEventListener('click', () => {
    if (confirm('Retirer cet objectif ?')) saveGoal(null);
  });

  const drawVideos = () => {
    if (!shown.length) return;
    const f = vstate.filter;
    const list = f === 'short' ? shown.filter((v) => v.isShort) : f === 'long' ? shown.filter((v) => !v.isShort) : shown;
    $('#videos').innerHTML = videosTableHtml(a, list, vstate.sort, watchedIds, sc.scores);
    $$('[data-watch]', $('#videos')).forEach((b) =>
      b.addEventListener('click', async () => {
        setBusy(b, true);
        try {
          const w = await api('POST', '/api/videos', { input: b.dataset.watch });
          watchedIds.add(w.ref.videoId);
          toast('Vidéo suivie : retrouve-la dans « Vidéos suivies ».');
          drawVideos();
        } catch (err) {
          toast(err.message, 'error');
          setBusy(b, false);
        }
      }),
    );
    applyWidths($('#videos'));
    $$('[data-sort]', $('#videos')).forEach((b) =>
      b.addEventListener('click', () => {
        const k = b.dataset.sort;
        vstate.sort = { key: k, dir: vstate.sort.key === k && vstate.sort.dir === 'desc' ? 'asc' : 'desc' };
        drawVideos();
        $(`[data-sort="${k}"]`, $('#videos'))?.focus();
      }),
    );
  };
  drawVideos();

  $$('[data-arch]').forEach((b) =>
    b.addEventListener('click', () => {
      vstate.archive = b.dataset.arch === '1';
      router();
    }),
  );
  $$('[data-metric]').forEach((b) =>
    b.addEventListener('click', () => {
      prefs.metric = b.dataset.metric;
      savePrefs();
      $$('[data-metric]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      drawCharts();
    }),
  );
  $$('[data-range]').forEach((b) =>
    b.addEventListener('click', () => {
      prefs.range = b.dataset.range;
      savePrefs();
      $$('[data-range]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      drawCharts();
    }),
  );
  $$('[data-vf]').forEach((b) =>
    b.addEventListener('click', () => {
      vstate.filter = b.dataset.vf;
      $$('[data-vf]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      drawVideos();
    }),
  );

  $('#acc-refresh').addEventListener('click', (e) => refreshOne(a.id, e.currentTarget));
  $('#acc-group').addEventListener('change', async (e) => {
    try {
      await api('PUT', `/api/accounts/${encodeURIComponent(a.id)}/group`, { group: e.target.value || null });
      toast(e.target.value ? `${a.name} est dans « ${GROUPS[e.target.value]} ».` : `${a.name} n’a plus de groupe.`);
      loadSidebar(a.id);
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  $('#acc-delete').addEventListener('click', async () => {
    if (!confirm(`Supprimer « ${a.name} » et tout son historique (${plural(s.snapshotCount, 'relevé', 'relevés')}) ?\nCette action est définitive. Exporte une sauvegarde avant si besoin.`)) return;
    try {
      await api('DELETE', `/api/accounts/${encodeURIComponent(a.id)}`);
      toast(`${a.name} supprimé.`);
      location.hash = '#/';
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  $$('[data-del-snap]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm(`Supprimer le relevé du ${F.dateTime(b.dataset.delSnap)} ?`)) return;
      try {
        await api('DELETE', `/api/accounts/${encodeURIComponent(a.id)}/snapshots?t=${encodeURIComponent(b.dataset.delSnap)}`);
        toast('Relevé supprimé.');
        await router();
        const h = $('#history');
        if (h) h.open = true;
      } catch (err) {
        toast(err.message, 'error');
      }
    }),
  );

  const dlg = $('#manual');
  $('#acc-manual').addEventListener('click', () => {
    $('#manual-error').textContent = '';
    dlg.showModal();
    $('input[name="followers"]', dlg).focus();
  });
  $('#manual-cancel').addEventListener('click', () => dlg.close());
  $('#manual-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const when = fd.get('t') ? new Date(String(fd.get('t'))) : null;
    if (!when || Number.isNaN(when.getTime())) {
      $('#manual-error').textContent = 'Indique une date valide.';
      return;
    }
    const body = { t: when.toISOString() };
    for (const k of ['followers', reach, 'videos']) {
      const v = String(fd.get(k) ?? '').trim();
      if (v !== '') body[k] = v;
    }
    try {
      await api('POST', `/api/accounts/${encodeURIComponent(a.id)}/snapshots`, body);
      dlg.close();
      toast('Relevé ajouté.');
      await router();
    } catch (err) {
      $('#manual-error').textContent = err.message;
    }
  });
}

// ---------- compare ----------
function assignSlots(all, selected) {
  // Color follows the account (its position in the full list), never its rank in the chart.
  const map = new Map();
  const used = new Set();
  for (const a of all) {
    if (!selected.has(a.id)) continue;
    let slot = (all.indexOf(a) % 8) + 1;
    while (used.has(slot)) slot = (slot % 8) + 1;
    used.add(slot);
    map.set(a.id, slot);
  }
  return map;
}

async function renderCompare(token) {
  const accounts = await api('GET', '/api/accounts');
  if (token !== renderToken) return;
  document.title = 'Comparer · Statistique Réseaux';
  const head = (lede) => `<header class="page-head"><div><h1>Comparer</h1><p class="lede">${lede}</p></div></header>`;
  if (accounts.length < 2) {
    view.innerHTML = `${head('Compare la croissance de plusieurs comptes sur la même période.')}
    <section class="panel empty"><h2>Il faut au moins deux comptes</h2><p>Suis un deuxième compte depuis la vue d’ensemble pour comparer leurs rythmes de croissance.</p><a class="btn primary" href="#/">${icon('plus', 15)}Suivre un compte</a></section>`;
    return;
  }
  const ids = new Set(accounts.map((a) => a.id));
  let sel = Array.isArray(prefs.cmpSel) ? prefs.cmpSel.filter((x) => ids.has(x)) : [];
  if (sel.length < 1) sel = accounts.slice(0, 8).map((a) => a.id);
  const selected = new Set(sel.slice(0, 8));
  const slots = assignSlots(accounts, selected);
  const pctMode = prefs.cmpMode === 'pct';

  view.innerHTML = `${head('Jusqu’à huit comptes sur la même période, en rythme de croissance ou en valeurs.')}
  <section class="panel">
    <div class="panel-head">
      <div class="chart-controls">
        <div class="seg" role="radiogroup" aria-label="Mesure">${[['followers', 'Abonnés'], ['reach', 'Audience totale']].map(([k, l]) => `<button type="button" role="radio" data-cm="${k}" aria-checked="${prefs.cmpMetric === k}">${l}</button>`).join('')}</div>
        <div class="seg" role="radiogroup" aria-label="Période">${RANGES.slice(1).map(([k, l]) => `<button type="button" role="radio" data-cr="${k}" aria-checked="${prefs.cmpRange === k}">${l}</button>`).join('')}</div>
        <div class="seg" role="radiogroup" aria-label="Affichage">${[['pct', 'Évolution en %'], ['abs', 'Valeurs']].map(([k, l]) => `<button type="button" role="radio" data-cmode="${k}" aria-checked="${prefs.cmpMode === k}">${l}</button>`).join('')}</div>
      </div>
    </div>
    <p class="panel-note">${prefs.cmpMetric === 'reach' ? 'L’audience totale correspond aux vues totales sur YouTube et aux likes totaux sur TikTok. ' : ''}${pctMode ? 'Chaque courbe part de 0 % au premier relevé de la période : on compare des rythmes, pas des tailles.' : 'Valeurs brutes, sur un seul axe.'}</p>
    ${
      accounts.some((a) => a.group)
        ? `<div class="row group-pick"><span class="muted small">Sélection rapide :</span>${Object.entries(GROUPS)
            .filter(([k]) => accounts.some((a) => a.group === k))
            .map(([k, l]) => `<button type="button" class="btn small" data-cmp-group="${k}">${l}</button>`)
            .join('')}<button type="button" class="btn small ghost" data-cmp-group="mine+rival">Mes comptes contre concurrents</button></div>`
        : ''
    }
    <ul class="pick-list" aria-label="Comptes comparés">
      ${accounts
        .map(
          (a) => `<li><label class="pick"><input type="checkbox" data-pick="${F.esc(a.id)}" ${selected.has(a.id) ? 'checked' : ''} ${!selected.has(a.id) && selected.size >= 8 ? 'disabled' : ''}>${selected.has(a.id) ? `<span class="key s${slots.get(a.id)}"></span>` : ''}${F.esc(a.name)}<span class="plat p-${a.platform}">${icon(a.platform, 13)}</span></label></li>`,
        )
        .join('')}
    </ul>
    <div id="cmp-body"><div class="skel skel-board"></div></div>
  </section>`;

  const save = () => {
    savePrefs();
    router();
  };
  $$('[data-cm]').forEach((b) => b.addEventListener('click', () => ((prefs.cmpMetric = b.dataset.cm), save())));
  $$('[data-cr]').forEach((b) => b.addEventListener('click', () => ((prefs.cmpRange = b.dataset.cr), save())));
  $$('[data-cmode]').forEach((b) => b.addEventListener('click', () => ((prefs.cmpMode = b.dataset.cmode), save())));
  $$('[data-cmp-group]').forEach((b) =>
    b.addEventListener('click', () => {
      const wanted = b.dataset.cmpGroup.split('+');
      const ids = accounts.filter((a) => wanted.includes(a.group)).map((a) => a.id).slice(0, 8);
      if (!ids.length) return;
      prefs.cmpSel = ids;
      save();
    }),
  );
  $$('[data-pick]').forEach((c) =>
    c.addEventListener('change', () => {
      const picked = $$('[data-pick]')
        .filter((x) => x.checked)
        .map((x) => x.dataset.pick);
      if (!picked.length) {
        // Unchecking the last one used to silently re-select everything.
        c.checked = true;
        toast('Garde au moins un compte dans la comparaison.');
        return;
      }
      prefs.cmpSel = picked;
      save();
    }),
  );

  const chosen = accounts.filter((a) => selected.has(a.id));
  const details = await Promise.all(chosen.map((a) => api('GET', `/api/accounts/${encodeURIComponent(a.id)}`)));
  if (token !== renderToken) return;
  const from = prefs.cmpRange === 'all' ? -Infinity : Date.now() - Number(prefs.cmpRange) * DAY;
  const rows = [];
  const series = details.map(({ account: a, snapshots }) => {
    const field = prefs.cmpMetric === 'reach' ? M.reachField(a.platform) : 'followers';
    const pts = snapshots.filter((x) => x[field] != null && Date.parse(x.t) >= from).map((x) => ({ t: Date.parse(x.t), v: x[field] }));
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (first && last) {
      const days = (last.t - first.t) / DAY;
      rows.push({ a, first: first.v, last: last.v, gain: last.v - first.v, pct: first.v ? (last.v - first.v) / first.v : null, perDay: days >= 0.5 ? (last.v - first.v) / days : null });
    }
    const shownPts = pctMode ? (first?.v ? pts.map((p) => ({ t: p.t, v: (p.v - first.v) / first.v, raw: p.v })) : []) : pts;
    return { name: a.name, slot: slots.get(a.id), points: shownPts };
  });
  rows.sort((x, y) => numOr(y.pct, -1e15) - numOr(x.pct, -1e15));
  $('#cmp-body').innerHTML = `
    <ul class="legend" aria-label="Légende">${series.map((s) => `<li><span class="key s${s.slot}"></span>${F.esc(s.name)}</li>`).join('')}</ul>
    <div id="cmp-chart"></div>
    <h3 class="chart-sub">Classement sur la période</h3>
    <div class="table-wrap"><table>
      <thead><tr><th scope="col"><span class="sr-only">Rang</span></th><th scope="col">Compte</th><th scope="col" class="num">Début</th><th scope="col" class="num">Fin</th><th scope="col" class="num">Gain</th><th scope="col" class="num">Gain en %</th><th scope="col" class="num">Par jour</th></tr></thead>
      <tbody>${rows
        .map(
          (r, i) => `<tr><td class="rank">${i + 1}</td><td><div class="acc-cell"><span class="key s${slots.get(r.a.id)}"></span><a href="#/compte/${encodeURIComponent(r.a.id)}">${F.esc(r.a.name)}</a></div></td>
          <td class="num">${F.compact(r.first)}</td><td class="num">${F.compact(r.last)}</td>
          <td class="num ${r.gain > 0 ? 'txt-up' : r.gain < 0 ? 'txt-down' : ''}">${F.signed(r.gain)}</td><td class="num">${F.signedPct(r.pct, 2)}</td><td class="num">${F.signed(r.perDay)}</td></tr>`,
        )
        .join('')}</tbody>
    </table></div>`;
  lineChart($('#cmp-chart'), {
    series,
    integer: !pctMode,
    yFormat: pctMode ? (v, step) => F.signedPct(v, step < 0.001 ? 2 : step < 0.01 ? 1 : 0) : F.compact,
    tipFormat: pctMode ? (v, p) => `${F.signedPct(v, 2)}, soit ${F.compact(p.raw)}` : (v) => F.full(v),
    ariaLabel: `Comparaison de ${series.length} comptes, ${pctMode ? 'en pourcentage d’évolution' : 'en valeurs'}`,
    endLabels: series.length <= 4,
    area: false,
    height: 330,
  });
}

// ---------- followed videos ----------
/** Views gained per hour, from the last reading of each hour. */
function hourlyGains(history) {
  const byHour = new Map();
  for (const h of history) if (h.views != null) byHour.set(Math.floor(Date.parse(h.t) / M.HOUR), { t: Date.parse(h.t), v: h.views });
  const pts = [...byHour.entries()].sort((a, b) => a[0] - b[0]);
  const out = [];
  for (let i = 1; i < pts.length; i++) {
    const hours = Math.max(1, pts[i][0] - pts[i - 1][0]);
    out.push({ t: pts[i][0] * M.HOUR, v: Math.round((pts[i][1].v - pts[i - 1][1].v) / hours) });
  }
  return out;
}

function videoThumb(w, cls = '') {
  const portrait = w.platform === 'tiktok' ? ' portrait' : '';
  return w.thumb
    ? `<img class="thumb${portrait} ${cls}" src="/media/${encodeURIComponent(w.thumb)}?v=${Date.parse(w.lastRefresh) || 0}" alt="" loading="lazy">`
    : `<span class="thumb${portrait} ${cls}" aria-hidden="true"></span>`;
}

function watchRowHtml(w) {
  const rate = w.rate ? `${F.compact(Math.round(w.rate.perHour))} / h` : F.DASH;
  const err = w.lastError && (!w.lastRefresh || Date.parse(w.lastError.at) > Date.parse(w.lastRefresh));
  return `<tr>
    <td><div class="vid">${videoThumb(w)}<div><a class="vid-title" href="#/video/${encodeURIComponent(w.id)}">${F.esc(w.title)}</a>
      <div class="vid-meta">${platHtml(w.platform)}<span>${F.esc(w.author)}</span><span>${w.published ? `publiée ${F.relTime(w.published)}` : ''}</span>${err ? `<span class="txt-down">${icon('alert', 12)} ${F.esc(w.lastError.message)}</span>` : ''}</div></div></div></td>
    <td class="num"><span class="fig">${F.compact(w.stats.views)}</span></td>
    <td class="num">${deltaText(w.gain1h)}</td>
    <td class="num">${deltaText(w.gain24h)}</td>
    <td class="num">${rate}</td>
    <td>${sparkline(w.spark, 96, 28)}</td>
  </tr>`;
}

async function renderVideos(token) {
  const list = await api('GET', '/api/videos');
  if (token !== renderToken) return;
  document.title = 'Vidéos suivies · Statistique Réseaux';
  view.innerHTML = `
  <header class="page-head">
    <div><h1>Vidéos suivies</h1><p class="lede">Une vidéo précise, relevée toutes les 15 minutes pendant ses 48 premières heures, puis toutes les heures.</p></div>
    <form id="watch-form" class="add-form" autocomplete="off" novalidate aria-label="Suivre une vidéo">
      <div class="with-ico">${icon('link', 15)}<label class="sr-only" for="watch-input">Lien de la vidéo</label><input id="watch-input" class="input" placeholder="Lien d’une vidéo YouTube ou TikTok" spellcheck="false" autocapitalize="off"></div>
      <button class="btn primary" type="submit" id="watch-btn">${icon('plus', 15)}Suivre la vidéo</button>
      <p class="add-hint">Exemples : <code>youtube.com/watch?v=…</code>, <code>youtube.com/shorts/…</code>, <code>tiktok.com/@pseudo/video/…</code></p>
    </form>
  </header>
  ${
    list.length
      ? `<div class="panel"><div class="table-wrap"><table>
          <thead><tr><th scope="col">Vidéo</th><th scope="col" class="num">Vues</th><th scope="col" class="num">1 h</th><th scope="col" class="num">24 h</th><th scope="col" class="num" title="Rythme sur le dernier relevé">Rythme</th><th scope="col">48 dernières heures</th></tr></thead>
          <tbody>${list.map(watchRowHtml).join('')}</tbody></table></div></div>`
      : `<section class="panel empty"><h2>Aucune vidéo suivie</h2><p>Colle le lien d’une vidéo ci-dessus, ou clique sur « Suivre » dans le tableau des vidéos d’un compte. Idéal juste après une publication, pour voir comment elle démarre heure par heure.</p></section>`
  }`;
  $('#watch-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#watch-input');
    if (!input.value.trim()) return toast('Colle le lien d’une vidéo.', 'error');
    const btn = $('#watch-btn');
    setBusy(btn, true, 'Lecture…');
    try {
      const w = await api('POST', '/api/videos', { input: input.value.trim() });
      toast('Vidéo suivie.');
      location.hash = `#/video/${encodeURIComponent(w.id)}`;
    } catch (err) {
      toast(err.message, 'error');
      setBusy(btn, false);
    }
  });
}

async function renderVideo(id, token) {
  const w = await api('GET', `/api/videos/${encodeURIComponent(id)}`);
  if (token !== renderToken) return;
  document.title = `${w.title} · Statistique Réseaux`;
  const s = w.stats;
  const range = ['2', '7', 'all'].includes(prefs.vrange) ? prefs.vrange : 'all';
  const err = w.lastError && (!w.lastRefresh || Date.parse(w.lastError.at) > Date.parse(w.lastRefresh));
  view.innerHTML = `
  <a class="back" href="#/videos">${icon('back', 16)}Vidéos suivies</a>
  <header class="acc-head">
    ${videoThumb(w, 'thumb-lg')}
    <div class="who">
      <h1 class="video-h1">${F.esc(w.title)}</h1>
      <div class="acc-meta">${platHtml(w.platform)}${w.accountId ? `<a href="#/compte/${encodeURIComponent(w.accountId)}">${F.esc(w.author)}</a>` : `<span>${F.esc(w.author)}</span>`}
        ${w.published ? `<span>Publiée le ${F.dateTime(w.published)}</span>` : ''}${w.duration ? `<span>${F.duration(w.duration)}</span>` : ''}
        <a href="${F.esc(F.safeUrl(w.url))}" target="_blank" rel="noopener noreferrer">Ouvrir la vidéo${icon('external', 13)}</a></div>
    </div>
    <div class="acc-actions">
      <button class="btn primary" type="button" id="v-refresh">${icon('refresh', 15)}Actualiser</button>
      <a class="btn" href="/api/videos/${encodeURIComponent(w.id)}/history.csv" download>${icon('download', 15)}Exporter</a>
      <button class="btn ghost danger" type="button" id="v-remove">${icon('trash', 15)}Ne plus suivre</button>
    </div>
  </header>
  ${err ? `<div class="alert err" role="alert">${icon('alert', 16)}<span>Le dernier relevé a échoué (${F.relTime(w.lastError.at)}) : ${F.esc(w.lastError.message)}</span></div>` : ''}
  <p class="status-line"><span>${icon('clock', 14)}Dernier relevé ${F.relTime(w.lastRefresh)}</span><span>${icon('list', 14)}${plural(w.points, 'relevé', 'relevés')}</span><span>${icon('plus', 14)}Suivie depuis le ${F.date(w.addedAt)}</span></p>
  <section class="board account" aria-label="Chiffres de la vidéo">
    <div class="board-main">
      <div class="board-label">${icon('eye', 16)}Vues</div>
      <div class="board-figure">${F.full(s.views)}</div>
      <div class="board-sub chips">${chip(w.gain1h, '1 h')}${chip(w.gain24h, '24 h')}${w.rate ? `<span class="chg">${F.compact(Math.round(w.rate.perHour))} vues / h</span>` : ''}</div>
    </div>
    <dl class="board-side">
      <div><dt>${icon('heart', 16)}Likes</dt><dd>${F.compact(s.likes)}</dd></div>
      <div><dt>${icon('list', 16)}Commentaires</dt><dd>${w.commentsApprox && s.comments != null ? '≈' : ''}${F.compact(s.comments)}</dd></div>
      ${w.platform === 'tiktok' ? `<div><dt>${icon('external', 16)}Partages</dt><dd>${F.compact(s.shares)}</dd></div><div><dt>${icon('flag', 16)}Favoris</dt><dd>${F.compact(s.saves)}</dd></div>` : ''}
      <div><dt>${icon('trend', 16)}Engagement</dt><dd>${F.pct(M.engagementRate(s), 2)}</dd></div>
    </dl>
  </section>
  <section class="panel" aria-labelledby="vevo">
    <div class="panel-head"><h2 id="vevo">Vues</h2><span class="spacer"></span>
      <div class="seg" role="radiogroup" aria-label="Période">${[['2', '48 h'], ['7', '7 j'], ['all', 'Tout']].map(([k, l]) => `<button type="button" role="radio" data-vr="${k}" aria-checked="${range === k}">${l}</button>`).join('')}</div>
    </div>
    <div id="v-chart"></div>
    <h3 class="chart-sub">Vues par heure</h3>
    <div id="v-gains"></div>
    ${w.points < 2 ? '<p class="hint">Les courbes se remplissent à chaque relevé : toutes les 15 minutes pendant les 48 premières heures, puis toutes les heures.</p>' : ''}
  </section>`;
  const draw = () => {
    const cut = range === 'all' ? -Infinity : Date.now() - Number(range) * M.DAY;
    const pts = w.history.filter((h) => h.views != null && Date.parse(h.t) >= cut).map((h) => ({ t: Date.parse(h.t), v: h.views }));
    lineChart($('#v-chart'), { series: [{ name: 'Vues', slot: 1, points: pts }], yFormat: F.compact, tipFormat: (v) => F.full(v), ariaLabel: 'Vues cumulées de la vidéo', height: 280 });
    columnChart($('#v-gains'), {
      points: hourlyGains(w.history).filter((g) => g.t >= cut),
      yFormat: (v) => (v === 0 ? '0' : F.compact(v)),
      tipFormat: (v) => `${F.signed(v, F.full)} vues dans l’heure`,
      labelFormat: (t) => new Date(t).toLocaleString('fr-FR', { day: 'numeric', hour: '2-digit' }).replace(' ', ' à '),
      ariaLabel: 'Vues gagnées par heure',
      emptyText: 'Les vues par heure apparaissent après deux heures de suivi.',
    });
  };
  draw();
  $$('[data-vr]').forEach((b) =>
    b.addEventListener('click', () => {
      prefs.vrange = b.dataset.vr;
      savePrefs();
      router({ quiet: true });
    }),
  );
  $('#v-refresh').addEventListener('click', async (e) => {
    setBusy(e.currentTarget, true);
    try {
      await api('POST', `/api/videos/${encodeURIComponent(w.id)}/refresh`);
      toast('Vidéo actualisée.');
    } catch (err2) {
      toast(err2.message, 'error');
    }
    router({ quiet: true });
  });
  $('#v-remove').addEventListener('click', async () => {
    if (!confirm('Ne plus suivre cette vidéo ? Son historique sera supprimé.')) return;
    await api('DELETE', `/api/videos/${encodeURIComponent(w.id)}`);
    toast('Vidéo retirée du suivi.');
    location.hash = '#/videos';
  });
}

// ---------- weekly report ----------
const periodText = (r) =>
  `du ${F.date(r.from, { day: 'numeric', month: 'long' })} au ${F.date(r.to, { day: 'numeric', month: 'long', year: 'numeric' })}`;

async function renderReport(token) {
  const r = await api('GET', '/api/report');
  if (token !== renderToken) return;
  document.title = 'Bilan de la semaine · Statistique Réseaux';
  const t = r.totals;
  const evo = t.gain != null && t.prevGain ? (t.gain - t.prevGain) / Math.abs(t.prevGain) : null;
  const gainCls = (g) => (!g ? 'muted' : g.abs > 0 ? 'txt-up' : g.abs < 0 ? 'txt-down' : 'muted');
  const gainTxt = (g) => (g ? `${F.signed(g.abs)}${g.partial ? '*' : ''}` : F.DASH);
  view.innerHTML = `
  <header class="page-head">
    <div><h1>Bilan de la semaine</h1><p class="lede">Les 7 derniers jours, ${periodText(r)}, comparés aux 7 jours d’avant.</p></div>
    ${r.rows.length ? `<button class="btn primary" type="button" id="report-png">${icon('download', 15)}Télécharger en image</button>` : ''}
  </header>
  ${
    !r.rows.length
      ? `<section class="panel empty"><h2>Rien à résumer pour l’instant</h2><p>Suis au moins un compte : le bilan se remplit au fil des relevés.</p><a class="btn primary" href="#/">${icon('plus', 15)}Suivre un compte</a></section>`
      : `<section class="board" aria-label="Résumé de la semaine">
      <div class="board-main">
        <div class="board-label">${icon('users', 16)}Abonnés gagnés en 7 jours</div>
        <div class="board-figure ${t.gain > 0 ? 'txt-up' : ''}">${t.gain != null ? F.signed(t.gain, F.full) : F.DASH}</div>
        <p class="board-sub">${
          t.prevGain != null
            ? `Semaine d’avant : ${F.signed(t.prevGain, F.full)}${evo != null ? `, soit ${F.signedPct(evo, 0)} cette semaine` : ''}.`
            : 'Pas encore assez d’historique pour comparer avec la semaine d’avant.'
        }</p>
      </div>
      <dl class="board-side">
        <div><dt>${icon('trend', 16)}Comptes en progression</dt><dd>${t.growing} / ${r.rows.length}</dd></div>
        <div><dt>${icon('film', 16)}Vidéos publiées</dt><dd>${F.full(t.posted)}</dd></div>
        <div><dt>${icon('eye', 16)}Meilleure vidéo</dt><dd>${t.best ? `${F.compact(t.best.views)}<small>vues</small>` : F.DASH}</dd></div>
      </dl>
    </section>
    ${t.best ? `<p class="status-line"><span>${icon('rocket', 14)}Meilleure vidéo de la semaine : <a href="${F.esc(F.safeUrl(t.best.url))}" target="_blank" rel="noopener noreferrer">${F.esc(t.best.title || 'Sans titre')}</a>, ${F.esc(t.best.account)}</span></p>` : ''}
    <section class="panel">
      <div class="table-wrap"><table>
        <thead><tr><th scope="col">Compte</th><th scope="col" class="num">Cette semaine</th><th scope="col" class="num">Semaine d’avant</th><th scope="col" class="num">Audience gagnée</th><th scope="col" class="num">Vidéos</th><th scope="col">Meilleure vidéo</th></tr></thead>
        <tbody>${r.rows
          .map(
            (x) => `<tr>
          <td><div class="acc-cell">${avatarWrap(x, 'sm')}<div><a href="#/compte/${encodeURIComponent(x.id)}">${F.esc(x.name)}</a><div class="sub">${platHtml(x.platform)}<span class="handle">${F.compact(x.followers)} abonnés</span></div></div></div></td>
          <td class="num"><span class="${gainCls(x.gain)}">${gainTxt(x.gain)}</span></td>
          <td class="num"><span class="${gainCls(x.prevGain)}">${gainTxt(x.prevGain)}</span></td>
          <td class="num">${x.reachGain ? `${F.signed(x.reachGain.abs)} <span class="muted">${PLATFORM[x.platform].reachUnit}</span>` : F.DASH}</td>
          <td class="num">${x.posted}</td>
          <td>${x.best ? `<a class="vid-title" href="${F.esc(F.safeUrl(x.best.url))}" target="_blank" rel="noopener noreferrer">${F.esc(x.best.title || 'Sans titre')}</a><div class="vid-meta"><span>${F.compact(x.best.views)} vues</span></div>` : '<span class="muted">Aucune vidéo cette semaine</span>'}</td>
        </tr>`,
          )
          .join('')}</tbody>
      </table></div>
      <p class="hint">* Historique plus court que la semaine : gain mesuré depuis le premier relevé.</p>
    </section>`
  }`;
  $('#report-png')?.addEventListener('click', () => downloadReportImage(r));
}

/** Draws the report on a canvas and saves it as a PNG (nothing leaves the computer). */
function downloadReportImage(r) {
  const W = 1200;
  const rows = r.rows.slice(0, 10);
  const H = 420 + rows.length * 74 + 70;
  const c = document.createElement('canvas');
  c.width = W * 2;
  c.height = H * 2;
  const g = c.getContext('2d');
  g.scale(2, 2);
  const FIG = "Bahnschrift, 'DIN Alternate', 'Segoe UI', sans-serif";
  const TXT = "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif";
  const css = getComputedStyle(document.documentElement);
  const tone = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const ink = tone('--ink', '#172033');
  const ink2 = tone('--ink-2', '#4a5468');
  const ink3 = tone('--ink-3', '#667085');
  const up = tone('--up', '#0a7a2a');
  const down = tone('--down', '#c0352f');
  g.fillStyle = tone('--paper', '#f2f4f7');
  g.fillRect(0, 0, W, H);
  g.fillStyle = tone('--panel', '#ffffff');
  g.beginPath();
  g.roundRect(40, 40, W - 80, H - 80, 18);
  g.fill();
  g.fillStyle = '#e0352b';
  g.beginPath();
  g.arc(92, 96, 8, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = ink;
  g.font = `700 30px ${TXT}`;
  g.fillText('Bilan de la semaine', 112, 106);
  g.fillStyle = ink3;
  g.font = `400 18px ${TXT}`;
  g.fillText(periodText(r), 84, 142);
  const t = r.totals;
  g.fillStyle = t.gain > 0 ? up : ink;
  g.font = `600 84px ${FIG}`;
  g.fillText(t.gain != null ? `${F.signed(t.gain, F.full)}` : '—', 80, 250);
  g.fillStyle = ink2;
  g.font = `400 20px ${TXT}`;
  g.fillText(
    `abonnés gagnés en 7 jours${t.prevGain != null ? `   ·   semaine d’avant : ${F.signed(t.prevGain, F.full)}` : ''}   ·   ${t.posted} vidéo${t.posted > 1 ? 's' : ''} publiée${t.posted > 1 ? 's' : ''}`,
    84,
    290,
  );
  if (t.best) {
    const name = t.best.title || 'Sans titre';
    g.fillText(`Meilleure vidéo : « ${name.length > 60 ? `${name.slice(0, 59)}…` : name} », ${F.compact(t.best.views)} vues`, 84, 318);
  }
  g.strokeStyle = tone('--rule', '#dfe3ea');
  g.beginPath();
  g.moveTo(80, 330);
  g.lineTo(W - 80, 330);
  g.stroke();
  rows.forEach((x, i) => {
    const y = 380 + i * 74;
    g.fillStyle = ink;
    g.font = `600 22px ${TXT}`;
    g.fillText(x.name.length > 34 ? `${x.name.slice(0, 33)}…` : x.name, 84, y);
    g.fillStyle = ink3;
    g.font = `400 16px ${TXT}`;
    g.fillText(`${PLATFORM[x.platform].label}  ·  ${F.compact(x.followers)} abonnés  ·  ${x.posted} vidéo${x.posted > 1 ? 's' : ''}`, 84, y + 26);
    g.textAlign = 'right';
    g.fillStyle = !x.gain ? ink3 : x.gain.abs > 0 ? up : x.gain.abs < 0 ? down : ink3;
    g.font = `600 34px ${FIG}`;
    g.fillText(x.gain ? F.signed(x.gain.abs, F.full) : '—', W - 84, y + 10);
    g.textAlign = 'left';
  });
  g.fillStyle = ink3;
  g.font = `400 14px ${TXT}`;
  g.fillText('Statistique Réseaux', 84, H - 60);
  c.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `bilan-${r.to.slice(0, 10)}.png`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1000);
    toast('Image du bilan téléchargée.');
  }, 'image/png');
}

// ---------- video ideas ----------
async function renderIdeas(token) {
  const ideas = await api('GET', '/api/ideas');
  if (token !== renderToken) return;
  document.title = 'Carnet d’idées · Statistique Réseaux';
  view.innerHTML = `
  <header class="page-head"><div><h1>Carnet d’idées</h1><p class="lede">Tes prochaines vidéos. Une idée datée déclenche un rappel le jour prévu.</p></div></header>
  ${ideasHtml(ideas, todayLocal())}`;
  const send = async (method, path, body) => {
    try {
      await api(method, path, body);
      router({ quiet: true });
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  $('#idea-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('#idea-text').value.trim();
    if (!text) return $('#idea-text').focus();
    send('POST', '/api/ideas', { text, date: $('#idea-date').value || null });
  });
  $$('[data-idea-done]').forEach((c) => c.addEventListener('change', () => send('PUT', `/api/ideas/${encodeURIComponent(c.dataset.ideaDone)}`, { done: c.checked })));
  $$('[data-idea-del]').forEach((b) =>
    b.addEventListener('click', () => {
      if (confirm('Supprimer cette idée ?')) send('DELETE', `/api/ideas/${encodeURIComponent(b.dataset.ideaDel)}`);
    }),
  );
}

// ---------- alerts page ----------
function notifButtonHtml() {
  if (!('Notification' in window)) return '';
  if (Notification.permission === 'granted') return `<p class="hint">${icon('check', 14)} Notifications du navigateur activées.</p>`;
  if (Notification.permission === 'denied') return '<p class="hint">Notifications du navigateur bloquées : autorise-les dans les réglages du site du navigateur.</p>';
  return `<button class="btn" type="button" id="notif-perm">${icon('bell', 15)}Activer les notifications du navigateur</button>`;
}
function bindNotifButton() {
  $('#notif-perm')?.addEventListener('click', async () => {
    const p = await Notification.requestPermission();
    toast(p === 'granted' ? 'Notifications activées.' : 'Notifications non autorisées.', p === 'granted' ? 'info' : 'error');
    router();
  });
}

function alertItemHtml(a) {
  const link = a.key.startsWith('vmilestone:') && a.videoId
    ? `<a href="#/video/${encodeURIComponent(a.videoId)}">Voir la vidéo</a>`
    : a.accountId && a.accountName
      ? `<a href="#/compte/${encodeURIComponent(a.accountId)}">Voir ${F.esc(a.accountName)}</a>`
      : '';
  return `<li class="al${a.read ? '' : ' unread'} t-${a.type}">
    <span class="al-ico">${icon(ALERT_ICON[a.type] ?? 'bell', 16)}</span>
    <div class="al-main">
      <p class="al-title">${F.esc(a.title)}</p>
      <p class="al-body">${F.esc(a.body)}</p>
      <p class="al-meta"><time datetime="${F.esc(a.at)}" title="${F.esc(F.dateTime(a.at))}">${F.relTime(a.at)}</time>${link}</p>
    </div>
  </li>`;
}

async function renderAlerts(token) {
  const data = await api('GET', '/api/alerts');
  if (token !== renderToken) return;
  document.title = 'Alertes · Statistique Réseaux';
  const lede = data.unread ? `${plural(data.unread, 'alerte non lue', 'alertes non lues')}.` : 'Tout est lu.';
  view.innerHTML = `
  <header class="page-head">
    <div><h1>Alertes</h1><p class="lede">${lede} Paliers d’abonnés, vidéos qui décollent et chutes inhabituelles.</p></div>
    <div class="acc-actions">
      ${data.unread ? `<button class="btn" type="button" id="mark-read">${icon('check', 15)}Tout marquer comme lu</button>` : ''}
      <a class="btn ghost" href="#/reglages">${icon('settings', 15)}Choisir les alertes</a>
    </div>
  </header>
  ${
    data.items.length
      ? `<section class="panel"><ul class="alert-list">${data.items.map(alertItemHtml).join('')}</ul></section>`
      : `<section class="panel empty"><h2>Aucune alerte pour l’instant</h2>
          <p>Une alerte apparaît quand un compte passe un palier (500, 1 000, 10 000 abonnés…), quand une vidéo prend au moins trois fois plus de vues par heure que d’habitude, ou quand un compte perd des abonnés de façon inhabituelle en 24 heures.</p>
          ${notifButtonHtml()}</section>`
  }`;
  $('#mark-read')?.addEventListener('click', async () => {
    await api('POST', '/api/alerts/read', {});
    pollStatus();
    router({ quiet: true });
  });
  bindNotifButton();
}

// ---------- reader health ----------
const READER_STATE = {
  unknown: ['Pas encore vérifié', 'idle'],
  ok: ['Fonctionne', 'ok'],
  reader: ['Ne lit plus la page', 'bad'],
  blocked: ['Bloqué pour l’instant', 'warn'],
  offline: ['Pas de réponse', 'warn'],
  site: ['Le site renvoie une erreur', 'warn'],
};
const READER_ADVICE = {
  reader: (name, p) =>
    `Que faire : attends quelques heures, ${name} bloque parfois un moment. Si ça dure plus d’un jour, ${name} a changé sa page : l’app doit être mise à jour (lecteur <code>src/${p}.js</code>). La commande <code>npm run test:live</code> montre le détail.`,
  blocked: (name) => `${name} limite les requêtes : ça repart en général tout seul. Si ça revient souvent, espace les relevés automatiques.`,
  offline: () => 'Vérifie la connexion internet de l’ordinateur.',
  site: (name) => `${name} a un souci de son côté : ça repart en général tout seul.`,
};

/** Réglages › État des lecteurs: one row per followed platform. */
function readersPanelHtml(h, used) {
  const rows = ['youtube', 'tiktok']
    .filter((p) => used.has(p))
    .map((p) => {
      const r = h[p];
      const name = PLATFORM[p].label;
      const [label, tone] = READER_STATE[r.status] ?? READER_STATE.unknown;
      const meta = [
        `Dernière lecture réussie : ${r.lastOkAt ? F.relTime(r.lastOkAt) : 'aucune'}`,
        `Lecture de test du compte ${F.esc(h.reference[p])} : ${r.checkedAt ? `${F.relTime(r.checkedAt)}, ${r.checkOk ? 'réussie' : 'échouée'}` : 'pas encore faite'}`,
      ];
      const problem = r.status !== 'ok' && r.status !== 'unknown';
      return `<li class="reader">
        <div class="reader-head">${platHtml(p)}<span class="pill ${tone}">${label}</span></div>
        <p class="reader-meta">${meta.join('<br>')}</p>
        ${problem && r.message ? `<p class="reader-msg">Dernier message : « ${F.esc(r.message)} »${r.brokenSince ? ` · depuis le ${F.dateTime(r.brokenSince)}` : ''}</p>` : ''}
        ${problem && READER_ADVICE[r.status] ? `<p class="hint">${READER_ADVICE[r.status](name, p)}</p>` : ''}
      </li>`;
    })
    .join('');
  return `<section class="panel" id="readers">
    <h2>État des lecteurs</h2>
    <p class="prose">L’app lit les pages publiques de YouTube et TikTok. Si un site change sa page, tu reçois une alerte au lieu de chiffres qui s’arrêtent sans prévenir.</p>
    ${rows ? `<ul class="readers">${rows}</ul>` : '<p class="hint">Ajoute un compte pour activer la surveillance.</p>'}
    ${rows ? `<div class="row"><button class="btn" type="button" id="readers-check">${icon('refresh', 15)}Vérifier maintenant</button></div>` : ''}
    <p class="hint">Chaque relevé sert de test. En plus, une fois par jour, l’app lit un grand compte public (${F.esc(h.reference.youtube)}, ${F.esc(h.reference.tiktok)}). Après ${h.brokenAfter} lectures ratées de suite, une alerte part.</p>
  </section>`;
}

/** Banner on the overview when a reader is broken (only for followed platforms). */
function readersBannerHtml(h, accounts) {
  if (!h) return '';
  const used = new Set(accounts.map((x) => x.platform));
  return ['youtube', 'tiktok']
    .filter((p) => used.has(p) && h[p].status === 'reader')
    .map((p) => {
      const name = PLATFORM[p].label;
      return `<div class="alert err" role="alert">${icon('alert', 16)}<span>Les chiffres ${name} ne s’actualisent plus${h[p].brokenSince ? ` depuis le ${F.dateTime(h[p].brokenSince)}` : ''} : ${name} renvoie une page que l’app ne sait plus lire. <a href="#/reglages">Voir l’état des lecteurs</a></span></div>`;
    })
    .join('');
}

// ---------- settings ----------
// ---------- personnaliser ----------
const ACCENTS = [['#2b47d9', 'Bleu'], ['#0e8a9c', 'Turquoise'], ['#14804a', 'Vert'], ['#b7791f', 'Ambre'], ['#d9530f', 'Orange'], ['#d22f27', 'Rouge'], ['#c4146b', 'Rose'], ['#7c3aed', 'Violet']];
const ZOOMS = [['0.9', 'Petit'], ['1', 'Normal'], ['1.1', 'Grand'], ['1.2', 'Très grand']];
const CORNERS = { theme: ['Ceux du style'], square: ['Droits', '2px', '2px'], round: ['Très arrondis', '24px', '999px'] };
const FIGURES = {
  theme: ['Ceux du style'],
  din: ['Étroits', "Bahnschrift, 'DIN Alternate', 'Roboto Condensed', sans-serif"],
  sans: ['Simples', "'Segoe UI Variable Display', 'Segoe UI', Roboto, sans-serif"],
  mono: ['Machine à écrire', "Consolas, 'Roboto Mono', monospace"],
  serif: ['Avec empattements', "Georgia, 'Noto Serif', serif"],
};
const ACCENT_KEYS = ['accent', 'accent-hover', 'accent-ink', 'accent-wash', 'btn-fill', 'btn-fill-hover', 'series-1', 'accent-on-dark'];

/** Apply the choices of the "Personnaliser" page on top of the current style. */
function applyCustom() {
  const root = document.documentElement;
  for (const k of ACCENT_KEYS) root.style.removeProperty(`--${k}`);
  delete root.dataset.accent;
  if (prefs.accent) {
    const css = getComputedStyle(root);
    const paper = css.getPropertyValue('--paper').trim();
    const [r, g, b, a] = parseColor(css.getPropertyValue('--panel').trim()) || [255, 255, 255, 1];
    const panel = mix(`rgb(${r}, ${g}, ${b})`, paper, a);
    const vars = accentVars(prefs.accent, { paper, panel });
    // Studio keeps its rail and counter dark in light mode too: they need their own shade.
    vars['accent-on-dark'] = readable(prefs.accent, ['#12151c', '#1d222d'], 4.5);
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(`--${k}`, v);
    root.dataset.accent = '';
  }
  const [, panelRadius, controlRadius] = CORNERS[prefs.corners];
  const figure = FIGURES[prefs.figures][1];
  for (const [name, value] of [['--r-panel', panelRadius], ['--r-ctl', controlRadius], ['--font-figure', figure]]) {
    if (value) root.style.setProperty(name, value);
    else root.style.removeProperty(name);
  }
  root.style.setProperty('--ui-zoom', prefs.zoom);
  root.toggleAttribute('data-compact', prefs.compact);
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyCustom);

async function renderCustom(token) {
  if (token !== renderToken) return;
  const select = (id, label, options, current) =>
    `<div class="row"><label for="${id}" class="small">${label}</label><select id="${id}" class="select">${options.map(([v, l]) => `<option value="${v}" ${v === current ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`;
  view.innerHTML = `
  <header class="page-head"><div><h1>Personnaliser</h1><p class="lede">L’apparence de l’app sur cet appareil. Chaque choix s’applique tout de suite.</p></div></header>
  <div class="settings-grid">
    <section class="panel">
      <h2>Couleur principale</h2>
      <p class="prose">Boutons, liens et courbes. L’app l’éclaircit ou la fonce si besoin pour qu’elle reste lisible.</p>
      <div class="swatches" role="group" aria-label="Couleur principale">
        <button type="button" class="swatch swatch-none" data-accent-pick="" title="Couleur du style">Style</button>
        ${ACCENTS.map(([c, l]) => `<button type="button" class="swatch" data-accent-pick="${c}" title="${l}" aria-label="${l}"></button>`).join('')}
      </div>
      <div class="row"><label for="hue" class="small">Autre teinte</label><input type="range" id="hue" class="hue" min="0" max="359" value="220"></div>
      <div class="row"><label for="hex" class="small">Code couleur</label><input id="hex" class="input hex" type="text" maxlength="7" placeholder="#2b47d9" autocomplete="off" spellcheck="false" value="${prefs.accent || ''}"></div>
      <div class="preview" aria-hidden="true">
        <span class="fig preview-figure">12 480</span>
        <span class="btn primary">Bouton</span>
        <span class="preview-link">Lien</span>
      </div>
    </section>
    <section class="panel">
      <h2>Style</h2>
      <div class="skins" role="group" aria-label="Style">${SKINS.map(([k, l]) => `<button type="button" class="skin skin-${k}" data-skin-pick="${k}" aria-pressed="${prefs.skin === k}"><i aria-hidden="true"></i><span>${l}</span></button>`).join('')}</div>
    </section>
    <section class="panel">
      <h2>Clair ou sombre</h2>
      <div class="seg" role="group" aria-label="Clair ou sombre">${THEMES.map((t) => `<button type="button" data-mode-pick="${t}" aria-pressed="${prefs.theme === t}">${icon(THEME_ICON[t], 15)}${{ auto: 'Automatique', light: 'Clair', dark: 'Sombre' }[t]}</button>`).join('')}</div>
      <p class="hint">« Automatique » suit le réglage de l’appareil. Le style Néon est toujours sombre.</p>
    </section>
    <section class="panel">
      <h2>Affichage</h2>
      ${select('zoom', 'Taille du contenu', ZOOMS, prefs.zoom)}
      ${select('corners', 'Coins', Object.entries(CORNERS).map(([v, [l]]) => [v, l]), prefs.corners)}
      ${select('figures', 'Chiffres', Object.entries(FIGURES).map(([v, [l]]) => [v, l]), prefs.figures)}
      <p class="hint">« Coins » change les blocs, les boutons et les champs ; certains petits éléments gardent leur forme.</p>
      <label class="check"><input type="checkbox" id="compact" ${prefs.compact ? 'checked' : ''}><span><strong>Affichage compact</strong><br><span class="muted small">Moins d’espace entre les blocs, pour en voir plus à l’écran.</span></span></label>
      <div class="row"><button type="button" id="reset-look" class="btn">Tout remettre par défaut</button></div>
    </section>
  </div>`;

  const choose = (patch) => {
    Object.assign(prefs, patch);
    savePrefs();
    applyTheme();
  };
  const markAccent = () => $$('[data-accent-pick]').forEach((x) => x.setAttribute('aria-pressed', String((x.dataset.accentPick || null) === prefs.accent)));
  const setAccent = (accent) => {
    choose({ accent });
    $('#hex').value = accent || '';
    $('#hex').removeAttribute('aria-invalid');
    markAccent();
  };
  markAccent();
  // the app's security policy blocks style="…" in markup: colour the swatches from here
  $$('[data-accent-pick]').forEach((x) => x.dataset.accentPick && x.style.setProperty('--sw', x.dataset.accentPick));
  $$('[data-accent-pick]').forEach((b) => b.addEventListener('click', () => setAccent(b.dataset.accentPick || null)));
  $('#hue').addEventListener('input', (e) => setAccent(hueColor(Number(e.target.value))));
  $('#hex').addEventListener('change', (e) => {
    const value = e.target.value.trim();
    const hex = normalizeHex(value);
    if (hex || !value) return setAccent(hex);
    e.target.setAttribute('aria-invalid', 'true');
    toast('Code couleur non reconnu. Exemple : #2b47d9', 'error');
  });
  $$('[data-skin-pick]').forEach((b) =>
    b.addEventListener('click', () => {
      choose({ skin: b.dataset.skinPick });
      $$('[data-skin-pick]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    }),
  );
  $$('[data-mode-pick]').forEach((b) => b.addEventListener('click', () => choose({ theme: b.dataset.modePick })));
  for (const id of ['zoom', 'corners', 'figures']) $(`#${id}`).addEventListener('change', (e) => choose({ [id]: e.target.value }));
  $('#compact').addEventListener('change', (e) => choose({ compact: e.target.checked }));
  $('#reset-look').addEventListener('click', () => {
    choose({ skin: 'classic', theme: 'auto', accent: null, zoom: '1', corners: 'theme', figures: 'theme', compact: false });
    renderCustom(renderToken);
    toast('Apparence remise par défaut.');
  });
}

/** Automatic backup: not offered to a phone browsing the PC over Wi-Fi (the server refuses it). */
async function autoBackupBlock() {
  const box = $('#auto-backup');
  if (!box) return;
  let b;
  try {
    b = await api('GET', '/api/backup');
  } catch {
    return;
  }
  const android = b.kind === 'android';
  if (android && !window.Native?.backupChoose) return;
  box.innerHTML = `
    <h3 class="chart-sub">Sauvegarde automatique</h3>
    <p class="prose">L’app écrit la sauvegarde dans un dossier choisi, et garde aussi la précédente. ${android ? 'Elle se fait quand l’app est ouverte.' : 'Avec un dossier partagé, tu peux la reprendre sur le téléphone avec « Importer ».'}</p>
    <div class="row"><label for="backup-mode" class="small">Fréquence</label><select id="backup-mode" class="select">${[['off', 'Désactivée'], ['daily', 'Une fois par jour'], ['weekly', 'Une fois par semaine']].map(([v, l]) => `<option value="${v}" ${v === b.mode ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    ${
      android
        ? `<div class="row"><button type="button" class="btn" id="backup-choose">Choisir le dossier</button><span class="small muted">${b.folder ? F.esc(b.folder) : 'Aucun dossier choisi'}</span></div>`
        : `<form class="row" id="backup-form"><label class="sr-only" for="backup-dir">Dossier de sauvegarde</label><input id="backup-dir" class="input backup-dir" list="backup-suggestions" placeholder="C:\\Users\\…\\Documents\\Sauvegardes" value="${F.esc(b.folder)}" autocomplete="off" spellcheck="false"><datalist id="backup-suggestions">${b.suggestions.map((s) => `<option value="${F.esc(s)}"></option>`).join('')}</datalist><button class="btn" type="submit">Enregistrer le dossier</button></form>
    ${!b.folder && b.suggestions.length ? `<p class="hint">Proposition : <code>${F.esc(b.suggestions[0])}</code></p>` : ''}`
    }
    <p class="hint">Un dossier synchronisé (OneDrive, Google Drive…) envoie une copie de tes données sur internet.</p>
    ${b.error ? `<p class="alert err" role="alert">${icon('alert', 16)}<span>${F.esc(b.error)}</span></p>` : ''}
    <div class="row"><button type="button" class="btn" id="backup-now">Sauvegarder maintenant</button><span class="small muted">${b.at ? `Dernière sauvegarde le ${F.dateTime(new Date(b.at).toISOString())}` : 'Aucune sauvegarde pour l’instant'}</span></div>`;
  const send = async (method, path, body, done) => {
    try {
      const next = await api(method, path, body);
      if (next.error && done) toast(next.error, 'error');
      else if (done) toast(done);
    } catch (err) {
      toast(err.message, 'error');
    }
    autoBackupBlock();
  };
  $('#backup-mode').addEventListener('change', (e) => send('PUT', '/api/backup', { mode: e.target.value }));
  $('#backup-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    send('PUT', '/api/backup', { dir: $('#backup-dir').value }, 'Dossier enregistré.');
  });
  $('#backup-now').addEventListener('click', () => send('POST', '/api/backup', {}, 'Sauvegarde écrite.'));
  $('#backup-choose')?.addEventListener('click', () => window.Native.backupChoose());
}
// the Android app calls this once the folder is picked
window.__backupChosen = () => api('PUT', '/api/backup', { reset: true }).finally(autoBackupBlock);

async function renderSettings(token) {
  const [settings, status, sys, lan, health, accountsList, apkInfo] = await Promise.all([
    api('GET', '/api/settings'),
    api('GET', '/api/status'),
    api('GET', '/api/system').catch(() => null),
    // refused from a phone on the Wi-Fi, and meaningless in the Android app: the panel is hidden there
    PHONE ? Promise.resolve(null) : api('GET', '/api/lan').catch(() => null),
    api('GET', '/api/health').catch(() => null),
    api('GET', '/api/accounts').catch(() => []),
    fetch('/apk/version.json')
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
  ]);
  const readersPanel = health ? readersPanelHtml(health, new Set(accountsList.map((x) => x.platform))) : '';
  // A home network classed "Public" by Windows: its firewall blocks the phone even when
  // Node.js was allowed on private networks.
  const publicNet = (lan?.networks ?? []).find((n) => n.category === 'Public' && n.ips.some((ip) => lan.addresses.includes(ip)));
  const netWarning = publicNet
    ? `<div class="alert warn" id="lan-public">${icon('alert', 16)}<span>Windows classe ton réseau <strong>${F.esc(publicNet.alias)}</strong> comme <strong>Public</strong> : son pare-feu bloquera le téléphone. Si c’est ton réseau à la maison, passe-le en <strong>Privé</strong> : Paramètres Windows › Réseau et Internet › ${F.esc(publicNet.alias)} › Type de profil réseau › <strong>Réseau privé</strong>. Recharge ensuite cette page.</span></div>`
    : '';
  const lanPanel = lan
    ? `<section class="panel" id="lan-panel">
      <h2>Accès depuis le téléphone</h2>
      <p class="prose">Ouvre Statistique Réseaux sur ton téléphone, connecté au <strong>même Wi-Fi</strong>, avec un mot de passe. Désactivé par défaut.</p>
      ${netWarning}
      ${
        lan.enabled
          ? `<p class="hint">${icon('check', 14)} Accès actif. Sur le téléphone, ouvre :</p><ul class="lan-urls">${(lan.urls.length ? lan.urls : ['(aucune adresse Wi-Fi trouvée)']).map((u) => `<li><code>${F.esc(u)}</code></li>`).join('')}</ul>`
          : ''
      }
      <form class="row lan-form" id="lan-form" novalidate>
        <label class="sr-only" for="lan-pass">Mot de passe</label>
        <input id="lan-pass" class="input" type="password" autocomplete="new-password" placeholder="${lan.enabled ? 'Nouveau mot de passe' : lan.hasPassword ? 'Mot de passe (vide = garder l’actuel)' : 'Mot de passe, 8 caractères minimum'}">
        <button class="btn ${lan.enabled ? '' : 'primary'}" type="submit">${lan.enabled ? 'Changer le mot de passe' : 'Activer l’accès'}</button>
        ${lan.enabled ? '<button class="btn ghost danger" type="button" id="lan-off">Désactiver</button>' : ''}
      </form>
      <p class="hint">La connexion sur le Wi-Fi n’est pas chiffrée : à utiliser chez toi, pas sur un Wi-Fi public. Au premier lancement, Windows demande d’autoriser l’app : choisis « Réseaux privés ». Changer le mot de passe déconnecte les téléphones.</p>
      <h3 class="chart-sub">App Android</h3>
      ${
        apkInfo
          ? `<p class="prose">Version ${F.esc(apkInfo.versionName)} (${Math.round(apkInfo.size / 1024)} Ko). L’app est <strong>autonome</strong> : elle lit YouTube et TikTok elle-même et garde ses données sur le téléphone, sans ce PC. Pour l’installer, ouvre l’adresse ci-dessus dans le navigateur du téléphone : la page de connexion propose « Installer l’app Android »${lan.urls[0] ? ` (ou directement <code>${F.esc(lan.urls[0])}/apk/StatsPrivees.apk</code>)` : ''}. Pour y reprendre tes comptes : Sauvegarde › Télécharger ici, puis Importer dans l’app.</p>`
          : '<p class="prose">Pas encore construite : lance <code>npm run build:apk</code> sur cet ordinateur.</p>'
      }
    </section>`
    : PHONE || ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
      ? ''
      : `<section class="panel">
      <h2>Ce téléphone</h2>
      <p class="prose">Connecté à Statistique Réseaux sur l’ordinateur. Le mot de passe et l’accès se gèrent depuis l’ordinateur.${androidAppVersion !== null ? ` App Android, version ${androidAppVersion}.` : ''}</p>
      <div class="row"><button class="btn" type="button" id="phone-logout">${icon('logout', 15)}Se déconnecter</button>${
        androidAppVersion !== null && window.StatsApp ? `<button class="btn ghost" type="button" id="phone-change">Changer d’ordinateur</button>` : ''
      }</div>
    </section>`;
  if (token !== renderToken) return;
  document.title = 'Réglages · Statistique Réseaux';
  const windowsPanel = sys?.windows
    ? `<section class="panel">
      <h2>Application Windows</h2>
      <p class="prose">Lance <code>StatsPrivees.exe</code> (dans le dossier de l’app) à la place de <code>start.bat</code> : pas de fenêtre noire, une icône près de l’horloge, et les alertes en notifications Windows.</p>
      <p class="hint">${
        sys.tray
          ? `${icon('check', 14)} Icône près de l’horloge active.`
          : sys.exe
            ? 'Icône près de l’horloge inactive : l’app tourne depuis start.bat.'
            : 'StatsPrivees.exe est absent : lance <code>npm run build:exe</code> pour le créer.'
      }</p>
      <label class="check"><input type="checkbox" id="autostart" ${sys.autostart ? 'checked' : ''} ${sys.exe ? '' : 'disabled'}>
        <span><strong>Démarrer avec Windows</strong><br><span class="muted small">Statistique Réseaux se lance discrètement à l’ouverture de ta session, sans ouvrir le navigateur.</span></span></label>
    </section>`
    : '';
  const options = [
    [0, 'Désactivé'],
    [30 / 3600, 'Toutes les 30 secondes (en direct)'],
    [1, 'Toutes les heures'],
    [3, 'Toutes les 3 heures'],
    [6, 'Toutes les 6 heures'],
    [12, 'Toutes les 12 heures'],
    [24, 'Une fois par jour'],
  ];
  if (!options.some(([v]) => v === settings.autoRefreshHours)) options.push([settings.autoRefreshHours, `Toutes les ${settings.autoRefreshHours} h`]);
  const nextText = (st) =>
    isLive(st)
      ? 'En direct : les compteurs sont relus toutes les 30 secondes et les vidéos toutes les 30 minutes. Avec beaucoup de comptes TikTok, un captcha peut apparaître : l’app attend alors 5 minutes avant de réessayer.'
      : st.nextRunAt
        ? `Prochain relevé le ${F.dateTime(st.nextRunAt)}.${st.lastAutoRun ? ` Dernier relevé complet le ${F.dateTime(st.lastAutoRun)}.` : ''}`
        : 'Aucun relevé automatique prévu.';
  view.innerHTML = `
  <header class="page-head"><div><h1>Réglages</h1><p class="lede">Fréquence des relevés, sauvegardes, et ce que l’app peut lire sans API.</p></div></header>
  <div class="settings-grid">
    <section class="panel">
      <h2>Relevés automatiques</h2>
      <p class="prose">Tant que l’app tourne, chaque compte est relevé à intervalle régulier. Chaque relevé ajoute un point aux courbes.</p>
      <div class="row">
        <label for="auto" class="small">Fréquence</label>
        <select id="auto" class="select">${options.map(([v, l]) => `<option value="${v}" ${v === settings.autoRefreshHours ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </div>
      <p class="hint" id="next-run">${nextText(status)}</p>
      ${PHONE ? '<p class="hint">Sur le téléphone, les relevés ont lieu pendant que l’app est ouverte : Android met en pause les apps fermées. À l’ouverture, les comptes en retard sont relevés.</p>' : ''}
      <div class="row">
        <label for="keep" class="small">Conserver l’historique</label>
        <select id="keep" class="select">${[[0, 'Tout (ne rien effacer)'], [7, '1 semaine'], [30, '30 jours'], [365, '1 an']]
          .map(([v, l]) => `<option value="${v}" ${v === settings.keepDays ? 'selected' : ''}>${l}</option>`)
          .join('')}</select>
      </div>
      <p class="hint">Les relevés plus anciens sont effacés pour de bon. Avec « 1 semaine », les courbes et comparaisons sur un mois ou un an ne sont plus possibles.</p>
      <label class="check"><input type="checkbox" id="tt-detail" ${settings.tiktokDetailed ? 'checked' : ''}>
        <span><strong>Détail de chaque vidéo TikTok</strong><br><span class="muted small">Likes, commentaires, partages et favoris des 10 dernières vidéos. Compte environ une seconde par vidéo.</span></span></label>
    </section>
    <section class="panel">
      <h2>Alertes</h2>
      <p class="prose">Elles s’affichent dans la page Alertes, et en notification quand elles arrivent.</p>
      ${[
        ['milestone', 'Palier d’abonnés franchi', '500, 1 000, 2 500, 10 000…'],
        ['viral', 'Vidéo qui décolle', 'Au moins trois fois plus de vues par heure que le rythme habituel du compte.'],
        ['drop', 'Chute d’abonnés', 'Au moins 2 % (et 10 personnes) ou 1 000 abonnés perdus en 24 heures.'],
        ['record', 'Record battu', 'Meilleure journée, meilleure semaine ou démarrage de vidéo le plus rapide.'],
      ]
        .map(
          ([k, t, d]) => `<label class="check"><input type="checkbox" data-alert="${k}" ${settings.alerts?.[k] !== false ? 'checked' : ''}>
        <span><strong>${t}</strong><br><span class="muted small">${d}</span></span></label>`,
        )
        .join('')}
      <div class="row">
        <label for="recap" class="small">Récap du jour</label>
        <select id="recap" class="select">${[0, 18, 19, 20, 21, 22].map((h) => `<option value="${h}" ${h === settings.recapHour ? 'selected' : ''}>${h ? `à ${h} h` : 'Désactivé'}</option>`).join('')}</select>
      </div>
      <p class="hint">${PHONE ? 'Sur le téléphone, le récap et les rappels apparaissent quand l’app est ouverte.' : 'Le récap et les rappels d’idées arrivent tant que l’app tourne.'}</p>
      <div class="row">${notifButtonHtml()}</div>
    </section>
    ${readersPanel}
    ${windowsPanel}
    ${lanPanel}
    <section class="panel">
      <h2>Sauvegarde</h2>
      <p class="prose">Toutes les données sont dans le dossier <code>data</code> de l’app. Une sauvegarde les regroupe dans un seul fichier.</p>
      <div class="row"><a class="btn" href="/api/export" download>${icon('download', 15)}Télécharger une sauvegarde</a></div>
      <form id="import-form">
        <div class="row">
          <label class="sr-only" for="import-file">Fichier de sauvegarde</label>
          <input id="import-file" type="file" accept="application/json,.json" required>
        </div>
        <div class="row small" role="radiogroup" aria-label="Mode d’import">
          <label><input type="radio" name="mode" value="merge" checked> Fusionner avec les données actuelles</label>
          <label><input type="radio" name="mode" value="replace"> Tout remplacer</label>
        </div>
        <div class="row"><button class="btn" type="submit">${icon('upload', 15)}Importer la sauvegarde</button></div>
      </form>
      <div id="auto-backup"></div>
    </section>
    <section class="panel">
      <h2>À propos</h2>
      <p class="prose">Version <strong id="app-version">…</strong></p>
      <label class="check"><input type="checkbox" id="check-updates" ${settings.checkUpdates !== false ? 'checked' : ''}>
        <span><strong>Signaler les mises à jour</strong><br><span class="muted small">L’app demande à GitHub s’il existe une version plus récente. Aucune donnée n’est envoyée.</span></span></label>
      ${lan || PHONE ? `<div class="row"><a class="btn" href="/api/diagnostic" download>${icon('download', 15)}Créer un diagnostic</a></div>
      <p class="hint">Un fichier texte à envoyer en cas de problème. Il ne contient ni tes comptes, ni tes chiffres, ni ton nom Windows ; relis-le avant de l’envoyer.</p>` : ''}
    </section>
    <section class="panel">
      <h2>Confidentialité</h2>
      <div class="prose"><ul>
        <li><strong>Aucune clé API, aucun compte.</strong> L’app lit seulement les pages publiques de YouTube et TikTok, comme un navigateur.</li>
        ${
          PHONE
            ? '<li><strong>Tout reste sur ce téléphone.</strong> L’app lit elle-même YouTube et TikTok et garde tes données dans son espace privé, sans compte ni serveur.</li>'
            : '<li><strong>Tout reste sur cet ordinateur.</strong> Par défaut, le serveur n’écoute que sur 127.0.0.1 : il est invisible depuis le réseau. Si tu actives l’accès depuis le téléphone, il devient joignable sur ton Wi-Fi, avec mot de passe.</li>'
        }
        <li>Avatars et miniatures sont gardés en local : la page ne contacte jamais YouTube ou TikTok.</li>
        <li>Aucun traceur, aucune statistique d’usage, rien n’est envoyé ailleurs.</li>
      </ul></div>
    </section>
    <section class="panel">
      <h2>Ce que l’app peut lire</h2>
      <div class="prose"><ul>
        <li><strong>YouTube :</strong> abonnés (arrondis par YouTube), vues totales exactes, nombre de vidéos, vues et likes des 15 dernières vidéos.</li>
        <li><strong>TikTok :</strong> abonnés, likes totaux et vidéos exacts ; vues, likes, commentaires, partages et favoris des 10 dernières vidéos.</li>
        <li><strong>Hors de portée sans connexion au compte :</strong> durée de visionnage, revenus, démographie, sources de trafic. Saisis-les avec « Ajouter un relevé » si besoin.</li>
        <li>Si TikTok demande un captcha après trop de requêtes, le relevé échoue proprement et reprend une heure plus tard.</li>
      </ul></div>
    </section>
  </div>`;

  const putSettings = async (patch, msg) => {
    try {
      await api('PUT', '/api/settings', patch);
      toast(msg);
      pollStatus();
      $('#next-run').textContent = nextText(await api('GET', '/api/status'));
      return true;
    } catch (err) {
      toast(err.message, 'error');
      return false;
    }
  };
  $('#auto').addEventListener('change', (e) => putSettings({ autoRefreshHours: Number(e.target.value) }, 'Fréquence enregistrée.'));
  autoBackupBlock();
  api('GET', '/api/version')
    .then((v) => ($('#app-version').textContent = v.version))
    .catch(() => {});
  $('#tt-detail').addEventListener('change', (e) => putSettings({ tiktokDetailed: e.target.checked }, 'Réglage TikTok enregistré.'));
  let keepDays = settings.keepDays ?? 0;
  $('#keep').addEventListener('change', async (e) => {
    const next = Number(e.target.value);
    const shorter = next && (!keepDays || next < keepDays);
    if (shorter && !confirm('Les relevés plus anciens vont être effacés définitivement. Continuer ? (Tu peux d’abord télécharger une sauvegarde plus bas.)')) {
      e.target.value = String(keepDays);
      return;
    }
    if (await putSettings({ keepDays: next }, 'Durée de l’historique enregistrée.')) keepDays = next;
    else e.target.value = String(keepDays);
  });
  $('#lan-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = $('#lan-pass').value;
    if (password && password.length < 8) return toast('Le mot de passe doit faire au moins 8 caractères.', 'error');
    if (!password && lan.enabled) return toast('Tape le nouveau mot de passe.', 'error');
    if (!password && !lan.hasPassword) return toast('Choisis un mot de passe d’au moins 8 caractères.', 'error');
    try {
      const r = await api('POST', '/api/lan', { password, enabled: true });
      toast(r.urls.length ? `Accès actif : ${r.urls[0]}` : 'Accès actif, mais aucune adresse Wi-Fi trouvée.');
      router({ quiet: true });
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  $('#phone-change')?.addEventListener('click', () => {
    if (confirm('Changer l’adresse de l’ordinateur ? Tu pourras la saisir à nouveau.')) window.StatsApp.resetServer();
  });
  $('#phone-logout')?.addEventListener('click', async () => {
    await api('POST', '/api/logout', {}).catch(() => null);
    location.replace('/login.html');
  });
  $('#lan-off')?.addEventListener('click', async () => {
    try {
      await api('POST', '/api/lan', { enabled: false });
      toast('Accès depuis le téléphone désactivé.');
      router({ quiet: true });
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  $('#readers-check')?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    setBusy(b, true);
    try {
      const h = await api('POST', '/api/health/check');
      const bad = ['youtube', 'tiktok'].filter((p) => h[p].checkedAt && h[p].checkOk === false);
      toast(bad.length ? `La lecture de test a échoué pour ${bad.map((p) => PLATFORM[p].label).join(' et ')}.` : 'Lecture de test réussie.', bad.length ? 'error' : 'info');
      router({ quiet: true });
    } catch (err) {
      toast(err.message, 'error');
      setBusy(b, false);
    }
  });
  $('#autostart')?.addEventListener('change', async (e) => {
    try {
      const r = await api('POST', '/api/autostart', { enabled: e.target.checked });
      e.target.checked = r.autostart;
      toast(r.autostart ? 'Statistique Réseaux démarrera avec Windows.' : 'Démarrage avec Windows désactivé.');
    } catch (err) {
      e.target.checked = !e.target.checked;
      toast(err.message, 'error');
    }
  });
  $('#check-updates').addEventListener('change', (e) => putSettings({ checkUpdates: e.target.checked }, e.target.checked ? 'Mises à jour signalées.' : 'Mises à jour ignorées.'));
  $('#recap').addEventListener('change', (e) => putSettings({ recapHour: Number(e.target.value) }, Number(e.target.value) ? 'Récap du jour activé.' : 'Récap du jour désactivé.'));
  $$('[data-alert]').forEach((c) =>
    c.addEventListener('change', () => putSettings({ alerts: { [c.dataset.alert]: c.checked } }, c.checked ? 'Alerte activée.' : 'Alerte désactivée.')),
  );
  bindNotifButton();
  $('#import-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = $('#import-file').files[0];
    if (!file) return toast('Choisis un fichier .json.', 'error');
    const mode = new FormData(e.currentTarget).get('mode');
    if (mode === 'replace' && !confirm('Remplacer toutes les données actuelles par celles du fichier ? Cette action est définitive.')) return;
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      return toast('Ce fichier n’est pas une sauvegarde valide (JSON illisible).', 'error');
    }
    try {
      const r = await api('POST', '/api/import', { mode, data });
      toast(`Sauvegarde importée : ${plural(r.total, 'compte suivi', 'comptes suivis')}.`);
      location.hash = '#/';
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

// ---------- Android app (npm run build:apk) ----------
/** Version of the Android app this page runs in (from its user agent), or null in a browser. */
const androidAppVersion = (() => {
  const m = navigator.userAgent.match(/StatsPriveesApp\/(\d+)/);
  return m ? Number(m[1]) : null;
})();
/** Inside the Android app: offer the newer APK the PC has (once per version, closable). */
async function checkAppUpdate() {
  if (androidAppVersion === null || PHONE) return; // the standalone app has no PC to update from
  const v = await fetch('/apk/version.json')
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  if (!v || !(v.versionCode > androidAppVersion)) return;
  const bar = document.createElement('div');
  bar.className = 'app-update';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `${icon('download', 16)}<span>Nouvelle version de l’app Android (${F.esc(v.versionName)}).</span><a class="btn small primary" href="/apk/StatsPrivees.apk">Télécharger</a><button type="button" class="btn ghost icon small" aria-label="Plus tard">${icon('close', 14)}</button>`;
  bar.querySelector('button').addEventListener('click', () => bar.remove());
  bar.querySelector('a').addEventListener('click', () => toast('Ouvre le fichier téléchargé pour installer la mise à jour.'));
  document.body.appendChild(bar);
}

// ---------- Android app: downloads ----------
// In the app there is no browser download: backups, CSV exports and the report image are
// handed to Android (window.Native.saveFile), which asks where to save them.
function bytesToBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
async function phoneDownload(a) {
  const href = a.getAttribute('href') || '';
  try {
    let bytes;
    let type;
    let name = a.getAttribute('download') || '';
    if (href.startsWith('blob:')) {
      const blob = await (await fetch(href)).blob();
      bytes = new Uint8Array(await blob.arrayBuffer());
      type = blob.type || 'application/octet-stream';
    } else {
      const local = await window.__localReady;
      const r = await local.request('GET', href);
      if (r.status >= 400) throw new Error(`Erreur ${r.status}`);
      bytes = r.body;
      type = r.headers['content-type'] || 'application/octet-stream';
      name = r.headers['content-disposition']?.match(/filename="([^"]+)"/)?.[1] || name || href.split('/').pop();
    }
    window.Native.saveFile(name || 'stats-privees', type.split(';')[0], bytesToBase64(bytes));
  } catch (err) {
    toast(`Téléchargement impossible : ${err.message}`, 'error');
  }
}
if (PHONE) {
  document.addEventListener(
    'click',
    (e) => {
      const a = e.target.closest?.('a[download]');
      const href = a?.getAttribute('href') || '';
      if (!a || !(href.startsWith('/api/') || href.startsWith('blob:'))) return;
      e.preventDefault();
      phoneDownload(a);
    },
    true,
  );
  const sub = document.querySelector('.brand-sub');
  if (sub) sub.textContent = 'Sur ce téléphone';
}

// ---------- start ----------
applyTheme();
router();
pollStatus();
/** Banner when a newer version is published on GitHub (PC, Android app and phone browser). */
let dismissedUpdate = null;
async function checkUpdate() {
  const r = await api('GET', '/api/update').catch(() => null);
  const u = r?.update;
  if (!u || u.version === dismissedUpdate || document.querySelector('.app-update')) return;
  const android = PHONE || /Android/i.test(navigator.userAgent);
  const link = (android ? u.apk : u.exe) ?? u.page;
  const bar = document.createElement('div');
  bar.className = 'app-update';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `${icon('download', 16)}<span>Mise à jour ${F.esc(u.version)} disponible.</span><a class="btn small primary" href="${F.esc(F.safeUrl(link))}" rel="noopener noreferrer">Télécharger</a><button type="button" class="btn ghost icon small" aria-label="Plus tard">${icon('close', 14)}</button>`;
  bar.querySelector('button').addEventListener('click', () => {
    dismissedUpdate = u.version;
    bar.remove();
  });
  bar.querySelector('a').addEventListener('click', () => toast(android ? 'Ouvre le fichier téléchargé pour installer la mise à jour.' : 'Une fois téléchargé, ouvre le fichier : il remplace l’ancienne version.'));
  document.body.appendChild(bar);
}

checkAppUpdate();
checkUpdate();
setInterval(checkUpdate, 6 * 3600000);
