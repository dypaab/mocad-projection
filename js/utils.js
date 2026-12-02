// Fonctions utilitaires sans dépendance (testables seules).

// Reconnaît les liens YouTube courants et renvoie { id, t } (t = début en secondes, si présent dans le lien).
export function parseYouTube(input) {
  if (!input) return null;
  const s = String(input).trim();
  if (/^[\w-]{11}$/.test(s)) return { id: s, t: 0 };
  let url;
  try { url = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch (e) { return null; }
  const host = url.hostname.replace(/^www\.|^m\.|^music\./, '');
  let id = null;
  if (host === 'youtu.be') id = url.pathname.split('/')[1];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else {
      const m = url.pathname.match(/^\/(embed|shorts|live|v)\/([\w-]{11})/);
      if (m) id = m[2];
    }
  }
  if (!id || !/^[\w-]{11}$/.test(id)) return null;
  const tRaw = url.searchParams.get('t') || url.searchParams.get('start');
  const t = tRaw ? parseTime(tRaw) : 0;
  return { id, t: Number.isNaN(t) ? 0 : t };
}

// "90", "1:30", "1:02:03", "1m30s", "1h2m3s" -> secondes. Renvoie NaN si illisible.
export function parseTime(v) {
  const s = String(v ?? '').trim().toLowerCase().replace(',', '.');
  if (!s) return 0;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.floor(parseFloat(s));
  if (/^\d+(:\d{1,2}){1,2}$/.test(s)) {
    return s.split(':').map(Number).reduce((acc, n) => acc * 60 + n, 0);
  }
  const m = s.match(/^(?:(\d+)h)?\s*(?:(\d+)m(?:in)?)?\s*(?:(\d+)s?)?$/);
  if (m && (m[1] || m[2] || m[3])) return (+(m[1] || 0)) * 3600 + (+(m[2] || 0)) * 60 + (+(m[3] || 0));
  return NaN;
}

export function formatTime(sec) {
  sec = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

// Découpe un texte en plusieurs diapos sur les lignes "---".
export function splitTextSlides(body) {
  const parts = String(body ?? '').split(/^\s*-{3,}\s*$/m).map(p => p.replace(/^\n+|\s+$/g, ''));
  const kept = parts.filter(p => p.trim());
  return kept.length ? kept : [''];
}
