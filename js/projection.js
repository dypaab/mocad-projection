// Fenêtre de projection : affiche ce que la fenêtre de contrôle lui demande.
import { db, blobUrl, CHANNEL } from './db.js';

const channel = new BroadcastChannel(CHANNEL);
const stage = document.getElementById('stage');
const blackLayer = document.getElementById('black-layer');
const logoLayer = document.getElementById('logo-layer');
const banner = document.getElementById('fs-banner');
const msgBox = document.getElementById('msg');

let current = null;      // { slide, layer, video?, yt?, state }
let volume = 80;         // 0-100
let showToken = 0;       // ignore les affichages devenus obsolètes
let ytApiPromise = null;
let activated = false;   // l'utilisateur a cliqué dans cette fenêtre (nécessaire pour le son)

const send = (m) => channel.postMessage(m);

// ---------- Plein écran & curseur ----------
function isFullscreen() { return !!document.fullscreenElement; }
function updateBanner() { banner.classList.toggle('hidden', isFullscreen() || activated); }

document.addEventListener('click', async () => {
  activated = true;
  if (!isFullscreen()) {
    try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch (e) { /* ignoré */ }
  }
  // si une vidéo a dû démarrer sans le son, on le rétablit
  if (current?.video && current.video.muted) { current.video.muted = false; current.video.volume = volume / 100; current.warning = null; }
  if (current?.yt && current.yt.isMuted?.()) { current.yt.unMute(); current.yt.setVolume(volume); }
  updateBanner();
  sendStatus();
});
document.addEventListener('fullscreenchange', () => { updateBanner(); sendStatus(); });

let cursorTimer = null;
document.addEventListener('mousemove', () => {
  document.body.classList.remove('hide-cursor');
  clearTimeout(cursorTimer);
  cursorTimer = setTimeout(() => document.body.classList.add('hide-cursor'), 2000);
});

// Les touches tapées ici (après le clic plein écran, le clavier est sur cette fenêtre)
// sont renvoyées à la fenêtre de contrôle.
document.addEventListener('keydown', (e) => {
  const keys = ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', ' ', 'b', 'B', 'l', 'L'];
  if (keys.includes(e.key)) {
    e.preventDefault();
    send({ type: 'key', key: e.key });
  }
});

function flash(text, ms = 5000) {
  msgBox.textContent = text;
  msgBox.classList.remove('hidden');
  clearTimeout(flash.t);
  flash.t = setTimeout(() => msgBox.classList.add('hidden'), ms);
}

// ---------- Logo ----------
async function renderLogo() {
  const logoId = await db.getSetting('logoBlobId');
  logoLayer.innerHTML = '';
  const url = logoId ? await blobUrl(logoId) : null;
  if (url) {
    const img = document.createElement('img');
    img.src = url; img.alt = 'Logo';
    logoLayer.appendChild(img);
  } else {
    logoLayer.innerHTML = '<div class="default-logo"><div class="big">MOCAD</div><div class="small">Bienvenue</div></div>';
  }
}

// ---------- Médias ----------
function stopCurrent() {
  if (!current) return;
  const c = current;
  try { if (c.video) { c.video.pause(); c.video.removeAttribute('src'); c.video.load(); } } catch (e) {}
  try { if (c.yt) c.yt.destroy(); } catch (e) {}
  const layer = c.layer;
  layer.classList.remove('visible');
  setTimeout(() => layer.remove(), 400);
  current = null;
}

function newLayer() {
  const layer = document.createElement('div');
  layer.className = 'layer';
  stage.appendChild(layer);
  return layer;
}
function reveal(layer) { requestAnimationFrame(() => requestAnimationFrame(() => layer.classList.add('visible'))); }

function fitText(container) {
  // Réduit la taille du texte jusqu'à ce qu'il tienne dans l'écran.
  const inner = container.querySelector('.t-inner');
  const title = container.querySelector('.t-title');
  const body = container.querySelector('.t-body');
  const H = container.clientHeight * 0.88, W = container.clientWidth * 0.86;
  let size = Math.min(window.innerHeight * 0.11, 120);
  for (let i = 0; i < 60; i++) {
    body.style.fontSize = size + 'px';
    if (title) title.style.fontSize = (size * 1.15) + 'px';
    if (inner.scrollHeight <= H && body.scrollWidth <= body.clientWidth + 2 && inner.scrollWidth <= W + 2) break;
    size *= 0.93;
  }
}

async function show(slide, opts = {}) {
  const token = ++showToken;
  stopCurrent();
  const layer = newLayer();
  const cur = { slide, layer, state: 'static' };
  current = cur;

  if (slide.kind === 'image') {
    const url = await blobUrl(slide.blobId);
    if (token !== showToken) return;
    const img = document.createElement('img');
    img.src = url || '';
    layer.appendChild(img);
    await img.decode().catch(() => {});
    if (token !== showToken) return;
    reveal(layer);
  } else if (slide.kind === 'text') {
    const box = document.createElement('div');
    box.className = 'text-slide';
    const inner = document.createElement('div');
    inner.className = 't-inner';
    if (slide.title) { const t = document.createElement('div'); t.className = 't-title'; t.textContent = slide.title; inner.appendChild(t); }
    const b = document.createElement('div'); b.className = 't-body'; b.textContent = slide.body || ''; inner.appendChild(b);
    box.appendChild(inner); layer.appendChild(box);
    reveal(layer);
    requestAnimationFrame(() => fitText(box));
  } else if (slide.kind === 'video') {
    const url = await blobUrl(slide.blobId);
    if (token !== showToken) return;
    const v = document.createElement('video');
    v.src = url || ''; v.preload = 'auto'; v.playsInline = true;
    v.volume = volume / 100;
    cur.video = v; cur.state = 'paused';
    v.addEventListener('play', () => { cur.state = 'playing'; layer.classList.remove('media-ended'); sendStatus(); });
    v.addEventListener('pause', () => { if (!v.ended) { cur.state = 'paused'; sendStatus(); } });
    v.addEventListener('ended', () => { cur.state = 'ended'; layer.classList.add('media-ended'); sendStatus(); });
    v.addEventListener('error', () => { cur.state = 'error'; cur.warning = 'Impossible de lire cette vidéo (format non pris en charge ?)'; sendStatus(); });
    layer.appendChild(v);
    reveal(layer);
    if (opts.autoplay) playVideo(v);
  } else if (slide.kind === 'youtube') {
    cur.state = 'loading';
    const holder = document.createElement('div');
    holder.className = 'yt';
    const target = document.createElement('div');
    holder.appendChild(target); layer.appendChild(holder);
    reveal(layer);
    try {
      await loadYouTubeApi();
    } catch (e) {
      cur.state = 'error';
      cur.warning = "YouTube inaccessible : vérifiez la connexion Internet.";
      sendStatus();
      flash("YouTube inaccessible : vérifiez la connexion Internet.");
      return;
    }
    if (token !== showToken) return;
    const playerVars = { controls: 0, rel: 0, modestbranding: 1, playsinline: 1, disablekb: 1, iv_load_policy: 3, fs: 0,
      autoplay: opts.autoplay ? 1 : 0, origin: location.origin };
    if (slide.start) playerVars.start = Math.floor(slide.start);
    if (slide.end) playerVars.end = Math.floor(slide.end);
    cur.yt = new YT.Player(target, {
      width: '100%', height: '100%', videoId: slide.videoId, playerVars,
      events: {
        onReady: (ev) => {
          ev.target.setVolume(volume);
          cur.state = 'paused';
          if (opts.autoplay) ev.target.playVideo();
          sendStatus();
        },
        onStateChange: (ev) => {
          const S = YT.PlayerState;
          if (ev.data === S.PLAYING) { cur.state = 'playing'; layer.classList.remove('media-ended'); }
          else if (ev.data === S.PAUSED) cur.state = 'paused';
          else if (ev.data === S.ENDED) { cur.state = 'ended'; layer.classList.add('media-ended'); }
          else if (ev.data === S.BUFFERING) cur.state = cur.state === 'playing' ? 'playing' : 'loading';
          sendStatus();
        },
        onError: (ev) => {
          cur.state = 'error';
          const codes = { 2: 'lien invalide', 5: 'erreur du lecteur', 100: 'vidéo introuvable ou privée', 101: "l'auteur interdit sa lecture hors de YouTube", 150: "l'auteur interdit sa lecture hors de YouTube" };
          const m = 'YouTube : ' + (codes[ev.data] || ('erreur ' + ev.data));
          flash(m);
          cur.warning = m;
          sendStatus();
        }
      }
    });
  }
  sendStatus();
}

async function playVideo(v) {
  try {
    v.muted = false;
    await v.play();
  } catch (e) {
    // Le navigateur refuse le son tant qu'on n'a pas cliqué dans cette fenêtre.
    try {
      v.muted = true;
      await v.play();
      if (current) current.warning = "Lecture sans le son : cliquez une fois sur l'écran de projection pour activer le son.";
      sendStatus();
      flash("Cliquez une fois sur cet écran pour activer le son.", 8000);
    } catch (e2) { sendStatus('Lecture impossible.'); }
  }
}

function loadYouTubeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { if (prev) prev(); resolve(); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { ytApiPromise = null; reject(new Error('YouTube API')); };
    document.head.appendChild(s);
    setTimeout(() => { if (!(window.YT && window.YT.Player)) { ytApiPromise = null; reject(new Error('timeout')); } }, 15000);
  });
  return ytApiPromise;
}

function media(action, value) {
  const c = current;
  if (!c) return;
  if (action === 'volume') {
    volume = Math.max(0, Math.min(100, Number(value)));
    if (c.video) c.video.volume = volume / 100;
    if (c.yt?.setVolume) c.yt.setVolume(volume);
    return sendStatus();
  }
  if (c.video) {
    const v = c.video;
    if (action === 'play') { c.layer.classList.remove('media-ended'); if (v.ended) v.currentTime = 0; playVideo(v); }
    else if (action === 'pause') v.pause();
    else if (action === 'toggle') { if (v.paused || v.ended) media('play'); else v.pause(); }
    else if (action === 'restart') { c.layer.classList.remove('media-ended'); v.currentTime = 0; playVideo(v); }
    else if (action === 'seek') { v.currentTime = Number(value) || 0; }
  } else if (c.yt && c.yt.playVideo) {
    const p = c.yt;
    const start = c.slide.start || 0;
    if (action === 'play') { if (c.state === 'ended') p.seekTo(start, true); p.playVideo(); }
    else if (action === 'pause') p.pauseVideo();
    else if (action === 'toggle') { if (c.state === 'playing') p.pauseVideo(); else media('play'); }
    else if (action === 'restart') { c.layer.classList.remove('media-ended'); p.seekTo(start, true); p.playVideo(); }
    else if (action === 'seek') { p.seekTo((Number(value) || 0) + start, true); }
  }
}

// ---------- Statut renvoyé au contrôle ----------
function sendStatus(warning) {
  const c = current;
  const st = { type: 'status', fullscreen: isFullscreen(), activated, volume, key: c?.slide?.key || null,
    kind: c?.slide?.kind || null, state: c?.state || 'none', time: 0, duration: 0 };
  if (c?.video) {
    st.time = c.video.currentTime || 0;
    st.duration = isFinite(c.video.duration) ? c.video.duration : 0;
    st.muted = c.video.muted;
  } else if (c?.yt?.getCurrentTime) {
    try {
      const start = c.slide.start || 0;
      const end = c.slide.end || c.yt.getDuration();
      st.time = Math.max(0, c.yt.getCurrentTime() - start);
      st.duration = Math.max(0, end - start);
      st.muted = c.yt.isMuted();
    } catch (e) {}
  }
  if (warning || c?.warning) st.warning = warning || c.warning;
  send(st);
}
setInterval(() => { if (current && (current.video || current.yt)) sendStatus(); }, 500);

// ---------- Messages ----------
channel.onmessage = async (ev) => {
  const m = ev.data || {};
  switch (m.type) {
    case 'show':
      if (m.volume != null) volume = m.volume;
      await show(m.slide, { autoplay: m.autoplay });
      break;
    case 'clear':
      showToken++; stopCurrent(); sendStatus(); break;
    case 'black': blackLayer.classList.toggle('hidden', !m.on); break;
    case 'logo':
      if (m.on) await renderLogo();
      logoLayer.classList.toggle('hidden', !m.on);
      break;
    case 'logo-updated': await renderLogo(); break;
    case 'media': media(m.action, m.value); break;
    case 'ping': send({ type: 'pong', fullscreen: isFullscreen(), activated }); sendStatus(); break;
    case 'close': window.close(); break;
  }
};

window.addEventListener('beforeunload', () => send({ type: 'bye' }));
window.addEventListener('resize', () => {
  const box = current?.layer?.querySelector('.text-slide');
  if (box) fitText(box);
});

renderLogo();
updateBanner();
send({ type: 'hello' });
