// Text of the "diagnostic" file (Réglages): what is needed to understand a problem, without
// account names, ids, addresses or the Windows user name.

/** Removes what identifies the person or the accounts followed from a log line. */
export function redact(line) {
  return String(line)
    .replace(/([A-Za-z]:\\Users\\|\/Users\/|\/home\/)[^\\/\s]+/g, '$1***')
    .replace(/\b(youtube|tiktok|twitch|bluesky|mastodon|telegram)-[\w-]{3,}/gi, '$1-***')
    .replace(/@[\w.-]{2,}/g, '@***')
    .replace(/https?:\/\/(?!127\.0\.0\.1|localhost)\S+/gi, 'http://***')
    .replace(/\b(?!127\.)\d{1,3}(\.\d{1,3}){3}\b/g, '*.*.*.*');
}

export function diagnosticText({ version, platform, node, accounts, watched, health, settings, log, now = new Date() }) {
  const count = (p) => accounts.filter((a) => a.platform === p).length;
  const reader = (p) => {
    const h = health?.[p] ?? {};
    return `${p} : ${h.status ?? 'unknown'}${h.message ? ` — ${redact(h.message)}` : ''}`;
  };
  const errors = accounts.filter((a) => a.lastError).map((a) => `  ${a.platform} (${a.lastError.at}) : ${redact(a.lastError.message)}`);
  return [
    `Statistique Réseaux — diagnostic du ${now.toISOString()}`,
    `Version ${version} · ${platform} · Node ${node}`,
    '',
    `Comptes : ${count('youtube')} YouTube, ${count('tiktok')} TikTok${['twitch', 'bluesky', 'mastodon', 'telegram'].map((p) => (count(p) ? `, ${count(p)} ${p}` : '')).join('')} · vidéos suivies : ${watched}`,
    `Relevés toutes les ${settings.autoRefreshHours} h · historique conservé : ${settings.keepDays ? `${settings.keepDays} j` : 'tout'}`,
    `Lecteur ${reader('youtube')}`,
    `Lecteur ${reader('tiktok')}`,
    errors.length ? `Dernières erreurs :\n${errors.join('\n')}` : 'Aucune erreur sur les comptes.',
    '',
    '--- Fin du journal (100 lignes) ---',
    ...log.split(/\r?\n/).filter(Boolean).slice(-100).map(redact),
    '',
  ].join('\r\n');
}
