// Télécommande — côté tablette / téléphone.
import { formatTime } from './utils.js';

const $ = (s) => document.querySelector(s);
const PEER_PREFIX = 'mocad-proj-';

let code = (location.hash.slice(1) || localStorage.getItem('mocad-remote-code') || '').trim().toLowerCase();
let peer = null, conn = null, retryTimer = null, connected = false;
const st = { groups: [], liveKey: null, black: false, logo: false, volume: 80, projOpen: false, fullscreen: false, media: null };
const thumbs = new Map();
let seeking = false, volDragging = false;

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v != null && v !== false) e.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) e.append(c);
  return e;
}

function setConn(text, cls = '') { const p = $('#conn'); p.textContent = text; p.className = 'pill ' + cls; }

// ---------------- Connexion ----------------
function start() {
  if (!code) { showJoin(); return; }
  localStorage.setItem('mocad-remote-code', code);
  if (location.hash.slice(1) !== code) history.replaceState(null, '', '#' + code);
  $('#join').classList.add('hidden');
  $('#app').classList.remove('hidden');
  if (!window.Peer) { setConn('Erreur de chargement', 'err'); return; }
  setConn('Connexion…');
  peer = new window.Peer(undefined, window.MOCAD_PEER_OPTIONS || { debug: 0 });
  peer.on('open', () => openConn());
  peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => { try { peer.reconnect(); } catch (e) {} }, 2000); });
  peer.on('error', (err) => {
    if (err.type === 'peer-unavailable') {
      setConn('PC introuvable', 'err');
      showWarn("Le PC ne répond pas. Vérifiez que la page est ouverte sur le PC et que la télécommande est activée.");
      scheduleRetry(4000);
    } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error' || err.type === 'socket-closed') {
      setConn('Pas de réseau', 'err');
      scheduleRetry(4000);
    } else if (err.type === 'browser-incompatible') {
      setConn('Navigateur non compatible', 'err');
    }
  });
}
function scheduleRetry(ms) {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    if (connected) return;
    if (!peer || peer.destroyed) { start(); return; }
    if (peer.disconnected) { try { peer.reconnect(); } catch (e) {} return; }
    openConn();
  }, ms);
}
function openConn() {
  if (conn) { try { conn.close(); } catch (e) {} }
  const c = peer.connect(PEER_PREFIX + code, { reliable: true });
  conn = c;
  c.on('open', () => { if (conn !== c) return; connected = true; setConn('Connecté', 'ok'); showWarn(null); });
  c.on('data', onData);
  const lost = () => {
    if (conn !== c) return;
    connected = false;
    setConn('Reconnexion…', 'err');
    scheduleRetry(2500);
  };
  c.on('close', lost);
  c.on('error', lost);
}
function cmd(m) { if (conn && conn.open) conn.send(m); else flashConn(); }
function flashConn() { setConn(connected ? 'Connecté' : 'Non connecté', connected ? 'ok' : 'err'); }

function showJoin() {
  $('#app').classList.add('hidden');
  $('#join').classList.remove('hidden');
  setConn('Non connecté');
}
$('#join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('#join-code').value.replace(/\s+/g, '').toLowerCase();
  if (v.length < 6) return;
  code = v; start();
});

// ---------------- Données reçues ----------------
function onData(d) {
  if (!d || typeof d !== 'object') return;
  if (d.type === 'library') { st.groups = d.groups || []; renderGroups(); updateLive(); }
  else if (d.type === 'state') {
    Object.assign(st, d);
    if (d.theme) {
      if (d.theme === 'dark') document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme;
      try { localStorage.setItem('mocad-theme', d.theme); } catch (e) {}
    }
    updateLive();
  }
  else if (d.type === 'thumb') {
    thumbs.set(d.key, d.url);
    const b = document.querySelector(`.slide[data-key="${CSS.escape(d.key)}"]`);
    if (b) { const ph = b.querySelector('.ph, img'); const img = el('img', { src: d.url, alt: '' }); if (ph) ph.replaceWith(img); else b.prepend(img); }
  }
  else if (d.type === 'status') { st.media = d; updateMedia(); }
}

function slides() { return st.groups.flatMap(g => g.slides); }
function thumbNode(s) {
  if (s.kind === 'text') return el('div', { class: 'mini-text' }, s.title ? el('b', {}, s.title) : null, el('span', {}, s.body || ''));
  if (s.kind === 'youtube') return el('img', { src: `https://i.ytimg.com/vi/${s.videoId}/mqdefault.jpg`, alt: '' });
  if (thumbs.has(s.key)) return el('img', { src: thumbs.get(s.key), alt: '' });
  return el('div', { class: 'ph' }, s.kind === 'video' ? 'Vidéo' : 'Image');
}
function renderGroups() {
  const box = $('#groups');
  box.innerHTML = '';
  if (!st.groups.length) { box.append(el('div', { class: 'empty' }, 'Rien pour l\'instant. Ajoutez des fichiers depuis le PC.')); return; }
  for (const g of st.groups) {
    const grid = el('div', { class: 'grid' });
    for (const s of g.slides) {
      const badge = s.kind === 'video' ? 'Vidéo' : s.kind === 'youtube' ? 'YouTube' : null;
      grid.append(el('button', { class: 'slide', 'data-key': s.key, title: s.label, onclick: () => cmd({ cmd: 'show', key: s.key }) },
        thumbNode(s), s.num ? el('span', { class: 'num' }, String(s.num)) : null, badge ? el('span', { class: 'badge' }, badge) : null));
    }
    box.append(el('div', { class: 'group' }, el('h2', {}, g.name), grid));
  }
}

function updateLive() {
  const all = slides();
  const i = all.findIndex(s => s.key === st.liveKey);
  const s = all[i];
  document.querySelectorAll('.slide').forEach(b => b.classList.toggle('live', b.dataset.key === st.liveKey));
  const ln = $('#live-name'); ln.innerHTML = '';
  if (s) ln.append(el('b', {}, 'EN COURS'), s.label); else ln.textContent = "Rien n'est affiché";
  $('#b-prev').disabled = i <= 0;
  $('#b-next').disabled = !all.length || i >= all.length - 1;
  $('#b-black').classList.toggle('on', !!st.black);
  $('#b-logo').classList.toggle('on', !!st.logo);
  if (!volDragging) { $('#volume').value = st.volume; $('#vol-val').textContent = st.volume; }
  showWarn(!st.projOpen ? "La projection n'est pas ouverte sur le PC."
    : !st.fullscreen ? "Sur le PC, cliquez dans la projection pour le plein écran." : null);
  const isMedia = s && (s.kind === 'video' || s.kind === 'youtube');
  $('#media').classList.toggle('hidden', !isMedia);
  if (isMedia) updateMedia();
}
function showWarn(t) { const w = $('#proj-warn'); w.textContent = t || ''; w.classList.toggle('hidden', !t); }

function updateMedia() {
  const p = st.media;
  const fresh = p && p.key === st.liveKey;
  const playing = fresh && p.state === 'playing';
  $('#b-play').textContent = playing ? 'Pause' : 'Lecture';
  $('#t-cur').textContent = formatTime(fresh ? p.time : 0);
  $('#t-dur').textContent = formatTime(fresh ? p.duration : 0);
  if (!seeking) $('#seek').value = fresh && p.duration ? Math.round(p.time / p.duration * 1000) : 0;
  let warn = fresh ? p.warning : null;
  if (fresh && p.state === 'ended') warn = 'Vidéo terminée.';
  if (!warn && fresh && p.muted && playing) warn = 'Son coupé : sur le PC, cliquez une fois dans la projection.';
  const w = $('#media-warn'); w.textContent = warn || ''; w.classList.toggle('hidden', !warn);
}

// ---------------- Boutons ----------------
$('#b-prev').onclick = () => cmd({ cmd: 'prev' });
$('#b-next').onclick = () => cmd({ cmd: 'next' });
$('#b-black').onclick = () => cmd({ cmd: 'black', on: !st.black });
$('#b-logo').onclick = () => cmd({ cmd: 'logo', on: !st.logo });
$('#b-play').onclick = () => cmd({ cmd: 'media', action: 'toggle' });
$('#b-restart').onclick = () => cmd({ cmd: 'media', action: 'restart' });
const seek = $('#seek');
seek.addEventListener('pointerdown', () => { seeking = true; });
seek.addEventListener('change', () => {
  seeking = false;
  const d = st.media?.duration || 0;
  if (d) cmd({ cmd: 'media', action: 'seek', value: seek.value / 1000 * d });
});
const vol = $('#volume');
let volTimer = null;
vol.addEventListener('pointerdown', () => { volDragging = true; });
vol.addEventListener('input', () => {
  $('#vol-val').textContent = vol.value;
  clearTimeout(volTimer);
  volTimer = setTimeout(() => cmd({ cmd: 'volume', value: Number(vol.value) }), 60);
});
vol.addEventListener('change', () => { volDragging = false; cmd({ cmd: 'volume', value: Number(vol.value) }); });

// Empêche la tablette de se mettre en veille pendant le culte (si le navigateur le permet).
let wakeLock = null;
async function keepAwake() { try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch (e) {} }
document.addEventListener('pointerdown', keepAwake);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { keepAwake(); if (!connected) scheduleRetry(200); }
});
window.addEventListener('hashchange', () => { const h = location.hash.slice(1).toLowerCase(); if (h && h !== code) { code = h; if (peer) peer.destroy(); connected = false; start(); } });

start();
