// Sign-in page used from a phone on the home Wi-Fi.
import { t } from './lib/i18n.js';
import { translateServer } from './lib/i18n-server.js';

// Static texts of login.html.
const text = (selector, value) => (document.querySelector(selector).textContent = value);
document.title = t('Connexion · Statistique Réseaux');
text('.login-card .muted', t('Entre le mot de passe choisi sur l’ordinateur.'));
text('.field span', t('Mot de passe'));
text('#login-btn', t('Se connecter'));
text('#apk-link', t('Installer l’app Android'));

const form = document.getElementById('login-form');

// Offer the Android app (built with npm run build:apk) in the phone's browser, not inside the app.
if (/Android/i.test(navigator.userAgent) && !/StatsPriveesApp\//.test(navigator.userAgent)) {
  fetch('/apk/version.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((v) => {
      if (!v) return;
      document.getElementById('apk-link').hidden = false;
      const hint = document.getElementById('apk-hint');
      hint.textContent = t('Version {version}, {size} Ko. Android demandera d’autoriser l’installation depuis ton navigateur.', { version: v.versionName, size: Math.round(v.size / 1024) });
      hint.hidden = false;
    })
    .catch(() => {});
}
const error = document.getElementById('login-error');
const btn = document.getElementById('login-btn');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  error.textContent = '';
  btn.disabled = true;
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: document.getElementById('password').value }),
    });
    if (res.ok) {
      location.replace('/');
      return;
    }
    const data = await res.json().catch(() => null);
    error.textContent = translateServer(data?.error) || t('Connexion impossible.');
  } catch {
    error.textContent = t('L’ordinateur ne répond pas : vérifie que Statistique Réseaux tourne et que tu es sur le même Wi-Fi.');
  }
  btn.disabled = false;
});
