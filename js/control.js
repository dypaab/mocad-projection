// Fenêtre de contrôle : bibliothèque, import, pilotage de l'écran de projection.
import { db, uid, blobUrl, forgetUrl, CHANNEL } from './db.js';
import { parseYouTube, parseTime, formatTime, splitTextSlides } from './utils.js';
import { createRemoteHost } from './remote-host.js';

const $ = (s) => document.querySelector(s);
const channel = new BroadcastChannel(CHANNEL);
const send = (m) => channel.postMessage(m);

const state = {
  items: [],
  slides: [],          // liste à plat de toutes les diapos, dans l'ordre
  liveKey: null,
  black: false,
  logo: false,
  volume: 80,
  autoplay: false,
  projWin: null,
  lastSeen: 0,
  proj: null,          // dernier statut reçu
  seeking: false,
};

// ======================= Télécommande (tablette / téléphone) =======================
const remote = createRemoteHost({
  library: () => state.items.map(item => ({
    itemId: item.id, name: item.name, kind: item.kind,
    slides: slidesOf(item).map(s => ({ key: s.key, label: s.label, num: s.num || null, kind: s.kind,
      title: s.title, body: s.body, videoId: s.videoId, thumbId: s.thumbId || null })),
  })),
  state: () => ({ theme: currentTheme(), liveKey: state.liveKey, black: state.black, logo: state.logo, volume: state.volume,
    projOpen: projectionAlive(), fullscreen: !!state.proj?.fullscreen }),
  onCommand: handleRemoteCommand,
  onChange: () => updateRemoteUi(),
});

function handleRemoteCommand(d) {
  switch (d.cmd) {
    case 'show': { const s = state.slides.find(x => x.key === d.key); if (s) showSlide(s); break; }
    case 'next': go(1); break;
    case 'prev': go(-1); break;
    case 'black': setBlack(typeof d.on === 'boolean' ? d.on : !state.black); break;
    case 'logo': setLogo(typeof d.on === 'boolean' ? d.on : !state.logo); break;
    case 'media':
      if (['play', 'pause', 'toggle', 'restart', 'seek'].includes(d.action)) send({ type: 'media', action: d.action, value: d.value });
      break;
    case 'volume': setVolume(d.value); break;
  }
}

function currentTheme() { return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'; }
function applyTheme(t) {
  if (t === 'dark') document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  try { localStorage.setItem('mocad-theme', t); } catch (e) {}
  document.querySelectorAll('[data-theme-btn]').forEach(b => b.classList.toggle('on', b.dataset.themeBtn === t));
}

function setVolume(v) {
  state.volume = Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
  $('#volume').value = state.volume;
  $('#vol-val').textContent = state.volume;
  send({ type: 'media', action: 'volume', value: state.volume });
  clearTimeout(setVolume.t);
  setVolume.t = setTimeout(() => db.setSetting('volume', state.volume), 500);
  remote.stateChanged();
}

function updateRemoteUi() {
  const info = remote.info();
  const btn = $('#btn-remote');
  btn.textContent = info.enabled && info.connected ? 'Télécommande reliée' : 'Télécommande';
  btn.classList.toggle('on', info.enabled && info.connected > 0);
  $('#opt-remote').checked = info.enabled;
  $('#remote-body').classList.toggle('hidden', !info.enabled);
  $('#remote-code').textContent = info.code ? info.code.replace(/(.{4})/, '$1 ') : '';
  const link = $('#remote-link'); link.textContent = info.url || ''; link.href = info.url || '#';
  const st = $('#remote-status');
  const labels = { off: 'Désactivée', connecting: 'Connexion…', ready: 'Prête', error: info.lastError || 'Problème de connexion' };
  st.textContent = info.connected ? `Reliée (${info.connected} appareil${info.connected > 1 ? 's' : ''})` : labels[info.status];
  st.className = 'remote-status ' + info.status;
  const qrBox = $('#remote-qr');
  if (info.url && qrBox.dataset.url !== info.url && window.qrcode) {
    const qr = window.qrcode(0, 'M'); qr.addData(info.url); qr.make();
    qrBox.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    qrBox.dataset.url = info.url;
  }
}

// ======================= Utilitaires d'interface =======================
function toast(text, { error = false, ms = 3500 } = {}) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.toggle('error', error);
  t.classList.remove('hidden');
  clearTimeout(toast.timer);
  if (ms) toast.timer = setTimeout(() => t.classList.add('hidden'), ms);
}
function hideToast() { $('#toast').classList.add('hidden'); }
function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) e.append(c);
  return e;
}
const ICONS = { pdf: 'PDF', image: 'Image', video: 'Vidéo', youtube: 'YouTube', text: 'Texte' };
const KIND_LABEL = { pdf: 'PDF', image: 'Image', video: 'Vidéo', youtube: 'YouTube', text: 'Texte' };

// ======================= Diapos =======================
function slidesOf(item) {
  switch (item.kind) {
    case 'pdf':
      return item.pages.map((p, i) => ({ key: `${item.id}:${i}`, itemId: item.id, kind: 'image', blobId: p.blobId,
        thumbId: p.thumbId, label: `${item.name} — page ${i + 1}`, num: i + 1 }));
    case 'image':
      return [{ key: `${item.id}:0`, itemId: item.id, kind: 'image', blobId: item.blobId, thumbId: item.thumbId, label: item.name }];
    case 'video':
      return [{ key: `${item.id}:0`, itemId: item.id, kind: 'video', blobId: item.blobId, thumbId: item.thumbId, label: item.name }];
    case 'youtube':
      return [{ key: `${item.id}:0`, itemId: item.id, kind: 'youtube', videoId: item.videoId, start: item.start || 0,
        end: item.end || 0, label: item.name }];
    case 'text': {
      const parts = splitTextSlides(item.body);
      return parts.map((body, i) => ({ key: `${item.id}:${i}`, itemId: item.id, kind: 'text', title: item.title || '',
        body, label: (item.title || 'Texte') + (parts.length > 1 ? ` (${i + 1}/${parts.length})` : ''), num: parts.length > 1 ? i + 1 : null }));
    }
  }
  return [];
}
function rebuildSlides() { state.slides = state.items.flatMap(slidesOf); }
function liveIndex() { return state.slides.findIndex(s => s.key === state.liveKey); }

function slideMessage(s) {
  const { key, kind, blobId, videoId, start, end, title, body } = s;
  return { key, kind, blobId, videoId, start, end, title, body };
}

function showSlide(s, { autoplay = state.autoplay } = {}) {
  if (!s) return;
  state.liveKey = s.key;
  state.proj = null;
  send({ type: 'show', slide: slideMessage(s), autoplay: autoplay && (s.kind === 'video' || s.kind === 'youtube'), volume: state.volume });
  // Afficher une diapo enlève l'écran noir et le logo.
  if (state.black) setBlack(false);
  if (state.logo) setLogo(false);
  if (!projectionAlive()) toast("La projection n'est pas ouverte.", { ms: 4000 });
  updateLive();
}
function go(delta) {
  if (!state.slides.length) return;
  const i = liveIndex();
  let n = i < 0 ? (delta > 0 ? 0 : state.slides.length - 1) : i + delta;
  n = Math.max(0, Math.min(state.slides.length - 1, n));
  if (n === i) return;
  showSlide(state.slides[n]);
  document.querySelector(`.slide[data-key="${CSS.escape(state.slides[n].key)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function setBlack(on) {
  state.black = on;
  send({ type: 'black', on });
  $('#btn-black').classList.toggle('on', on);
  $('#preview-black').classList.toggle('hidden', !on);
  remote.stateChanged();
}
function setLogo(on) {
  state.logo = on;
  send({ type: 'logo', on });
  $('#btn-logo').classList.toggle('on', on);
  $('#preview-logo').classList.toggle('hidden', !on);
  remote.stateChanged();
}

// ======================= Rendu de la bibliothèque =======================
async function thumbFor(s) {
  if (s.kind === 'text') {
    return el('div', { class: 'mini-text' }, s.title ? el('b', {}, s.title) : null, el('span', {}, s.body));
  }
  if (s.kind === 'youtube') {
    return el('img', { src: `https://i.ytimg.com/vi/${s.videoId}/mqdefault.jpg`, alt: '', loading: 'lazy' });
  }
  const url = await blobUrl(s.thumbId || (s.kind === 'image' ? s.blobId : null));
  if (url) return el('img', { src: url, alt: '', loading: 'lazy' });
  return el('div', { class: 'video-ph' }, s.kind === 'video' ? 'Vidéo' : 'Image');
}

async function render() {
  rebuildSlides();
  const box = $('#items');
  box.innerHTML = '';
  $('#empty').classList.toggle('hidden', state.items.length > 0);
  for (const [idx, item] of state.items.entries()) {
    const meta = item.kind === 'pdf' ? `${item.pages.length} page${item.pages.length > 1 ? 's' : ''}`
      : item.kind === 'youtube' ? youtubeMeta(item) : '';
    const actions = el('div', { class: 'actions' },
      el('button', { class: 'btn small ghost', title: 'Monter', disabled: idx === 0 ? '' : null, onclick: () => move(item, -1) }, '↑'),
      el('button', { class: 'btn small ghost', title: 'Descendre', disabled: idx === state.items.length - 1 ? '' : null, onclick: () => move(item, 1) }, '↓'),
      el('button', { class: 'btn small ghost', title: 'Modifier', onclick: () => edit(item) }, 'Modifier'),
      el('button', { class: 'btn small ghost', title: 'Supprimer', onclick: () => remove(item) }, 'Supprimer'));
    const head = el('div', { class: 'item-head' }, el('span', { class: 'ico' }, ICONS[item.kind]),
      el('span', { class: 'name', title: item.name }, item.name), el('span', { class: 'meta' }, meta), actions);
    const grid = el('div', { class: 'slides' });
    for (const s of slidesOf(item)) {
      const badge = s.kind === 'video' ? 'Vidéo' : s.kind === 'youtube' ? 'YouTube' : null;
      const btn = el('button', { class: 'slide', 'data-key': s.key, title: s.label, onclick: () => showSlide(s) },
        await thumbFor(s), s.num ? el('span', { class: 'num' }, String(s.num)) : null,
        badge ? el('span', { class: 'badge' }, badge) : null, el('span', { class: 'live-tag' }, 'À L\'ÉCRAN'));
      grid.append(btn);
    }
    box.append(el('div', { class: 'item' }, head, grid));
  }
  updateLive();
  remote.libraryChanged();
}
function youtubeMeta(item) {
  const a = item.start ? formatTime(item.start) : '0:00';
  return item.end ? `de ${a} à ${formatTime(item.end)}` : item.start ? `à partir de ${a}` : '';
}

async function updateLive() {
  const i = liveIndex();
  const s = state.slides[i];
  const nextS = state.slides[i + 1] || (i < 0 ? state.slides[0] : null);
  document.querySelectorAll('.slide').forEach(b => {
    b.classList.toggle('live', b.dataset.key === state.liveKey);
    b.classList.toggle('next', !!nextS && b.dataset.key === nextS.key);
  });
  $('#live-name').textContent = s ? s.label : '—';
  $('#next-name').textContent = nextS ? nextS.label : (state.slides.length ? 'Fin de la liste' : '—');
  $('#btn-prev').disabled = i <= 0;
  $('#btn-next').disabled = !state.slides.length || i >= state.slides.length - 1;

  const pv = $('#preview');
  pv.innerHTML = '';
  if (!s) pv.append(el('div', { class: 'preview-empty' }, "Rien n'est affiché"));
  else if (s.kind === 'image') pv.append(el('img', { src: await blobUrl(s.blobId), alt: '' }));
  else pv.append(await thumbFor(s));

  const isMedia = s && (s.kind === 'video' || s.kind === 'youtube');
  $('#media-panel').classList.toggle('hidden', !isMedia);
  if (isMedia) updateMediaPanel();
  remote.stateChanged();
}

function updateMediaPanel() {
  const p = state.proj;
  const s = state.slides[liveIndex()];
  const fresh = p && s && p.key === s.key;
  const playing = fresh && p.state === 'playing';
  $('#btn-play').textContent = playing ? 'Pause' : 'Lecture';
  $('#t-cur').textContent = formatTime(fresh ? p.time : 0);
  $('#t-dur').textContent = formatTime(fresh ? p.duration : 0);
  if (!state.seeking) $('#seek').value = fresh && p.duration ? Math.round((p.time / p.duration) * 1000) : 0;
  const w = $('#media-warning');
  let warn = fresh ? p.warning : null;
  if (fresh && p.state === 'loading') warn = warn || 'Chargement…';
  if (fresh && p.state === 'ended') warn = 'Vidéo terminée.';
  if (!warn && fresh && p.muted && playing) warn = 'Son coupé : cliquez une fois dans la projection.';
  w.textContent = warn || '';
  w.classList.toggle('hidden', !warn);
}

// ======================= Modifications de la bibliothèque =======================
async function reload() { state.items = await db.allItems(); await render(); }
function nextOrder() { return state.items.length ? Math.max(...state.items.map(i => i.order ?? 0)) + 1 : 1; }

async function move(item, delta) {
  const i = state.items.indexOf(item);
  const j = i + delta;
  if (j < 0 || j >= state.items.length) return;
  const other = state.items[j];
  [item.order, other.order] = [other.order, item.order];
  if (item.order === other.order) { item.order = j; other.order = i; }
  await db.putItems([item, other]);
  await reload();
}
async function remove(item) {
  if (!confirm(`Supprimer « ${item.name} » ?`)) return;
  if (state.liveKey && state.liveKey.startsWith(item.id + ':')) { state.liveKey = null; send({ type: 'clear' }); }
  [item.blobId, item.thumbId, ...(item.pages || []).flatMap(p => [p.blobId, p.thumbId])].forEach(id => id && forgetUrl(id));
  await db.deleteItem(item);
  await reload();
}
async function edit(item) {
  if (item.kind === 'text') return openTextDialog(item);
  if (item.kind === 'youtube') return openYouTubeDialog(item);
  const name = prompt('Nouveau nom :', item.name);
  if (name && name.trim()) { item.name = name.trim(); await db.putItem(item); await reload(); }
}

// ======================= Import de fichiers =======================
let pdfjsPromise = null;
function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('../lib/pdfjs/pdf.min.mjs').then(m => {
      m.GlobalWorkerOptions.workerSrc = new URL('../lib/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
      return m;
    });
  }
  return pdfjsPromise;
}
function canvasToBlob(canvas, type = 'image/jpeg', q = 0.9) {
  return new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('toBlob')), type, q));
}
function makeThumbCanvas(source, sw, sh, width = 320) {
  const scale = width / sw;
  const c = document.createElement('canvas');
  c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
  const ctx = c.getContext('2d');
  ctx.drawImage(source, 0, 0, c.width, c.height);
  return c;
}
const stripExt = (n) => n.replace(/\.[^.]+$/, '');

async function importPdf(file) {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const base = new URL('../lib/pdfjs/', import.meta.url).href;
  const doc = await pdfjs.getDocument({ data, standardFontDataUrl: base + 'standard_fonts/' }).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    toast(`PDF « ${file.name} » : page ${n} / ${doc.numPages}…`, { ms: 0 });
    const page = await doc.getPage(n);
    const v1 = page.getViewport({ scale: 1 });
    const scale = Math.min(1920 / v1.width, 1080 / v1.height) * 1.0;
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const blobId = await db.putBlob(await canvasToBlob(canvas, 'image/jpeg', 0.9));
    const thumbId = await db.putBlob(await canvasToBlob(makeThumbCanvas(canvas, canvas.width, canvas.height), 'image/jpeg', 0.8));
    pages.push({ blobId, thumbId });
    page.cleanup();
  }
  await doc.destroy();
  return { id: uid(), kind: 'pdf', name: stripExt(file.name), pages };
}

async function importImage(file) {
  const blobId = await db.putBlob(file);
  let thumbId = null;
  try {
    const bmp = await createImageBitmap(file);
    thumbId = await db.putBlob(await canvasToBlob(makeThumbCanvas(bmp, bmp.width, bmp.height), 'image/jpeg', 0.8));
    bmp.close?.();
  } catch (e) { /* miniature facultative */ }
  return { id: uid(), kind: 'image', name: stripExt(file.name), blobId, thumbId };
}

function videoThumb(file) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    let done = false;
    const finish = (r) => { if (done) return; done = true; URL.revokeObjectURL(url); resolve(r); };
    v.muted = true; v.preload = 'metadata'; v.src = url;
    v.onloadedmetadata = () => { v.currentTime = Math.min(1, (v.duration || 2) / 2); };
    v.onseeked = async () => {
      try { finish(await canvasToBlob(makeThumbCanvas(v, v.videoWidth, v.videoHeight), 'image/jpeg', 0.8)); }
      catch (e) { finish(null); }
    };
    v.onerror = () => finish(null);
    setTimeout(() => finish(null), 8000);
  });
}
async function importVideo(file) {
  const blobId = await db.putBlob(file);
  const tb = await videoThumb(file);
  const thumbId = tb ? await db.putBlob(tb) : null;
  return { id: uid(), kind: 'video', name: stripExt(file.name), blobId, thumbId };
}

async function importFiles(files) {
  files = [...files];
  if (!files.length) return;
  navigator.storage?.persist?.().catch(() => {});
  let order = nextOrder(), added = 0;
  for (const f of files) {
    try {
      let item;
      const type = f.type || '';
      if (type === 'application/pdf' || /\.pdf$/i.test(f.name)) item = await importPdf(f);
      else if (type.startsWith('image/')) { toast(`Import de « ${f.name} »…`, { ms: 0 }); item = await importImage(f); }
      else if (type.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/i.test(f.name)) { toast(`Import de « ${f.name} »…`, { ms: 0 }); item = await importVideo(f); }
      else { toast(`« ${f.name} » : format non pris en charge.`, { error: true, ms: 5000 }); continue; }
      item.order = order++;
      item.createdAt = Date.now();
      await db.putItem(item);
      added++;
    } catch (e) {
      console.error(e);
      const quota = e && (e.name === 'QuotaExceededError');
      toast(quota ? 'Plus de place sur ce PC.' : `Impossible d'importer « ${f.name} ».`, { error: true, ms: 6000 });
    }
  }
  await reload();
  if (added) toast(`${added} élément${added > 1 ? 's' : ''} ajouté${added > 1 ? 's' : ''}.`);
}

// ======================= Dialogues =======================
function dialogResult(dlg) {
  return new Promise(res => { dlg.addEventListener('close', () => res(dlg.returnValue), { once: true }); dlg.showModal(); });
}
async function openYouTubeDialog(item = null) {
  const dlg = $('#dlg-yt'); const f = dlg.querySelector('form'); const err = f.querySelector('.err');
  f.reset(); err.classList.add('hidden');
  if (item) {
    f.url.value = `https://www.youtube.com/watch?v=${item.videoId}`; f.title.value = item.name;
    f.start.value = item.start ? formatTime(item.start) : ''; f.end.value = item.end ? formatTime(item.end) : '';
  }
  while (true) {
    const r = await dialogResult(dlg);
    if (r !== 'ok') return;
    const yt = parseYouTube(f.url.value);
    const start = f.start.value.trim() ? parseTime(f.start.value) : (yt?.t || 0);
    const end = f.end.value.trim() ? parseTime(f.end.value) : 0;
    let problem = null;
    if (!yt) problem = "Ce lien YouTube n'est pas reconnu.";
    else if (Number.isNaN(start) || Number.isNaN(end)) problem = 'Écrivez les temps comme 1:30.';
    else if (end && end <= start) problem = 'La fin doit être après le début.';
    if (problem) { err.textContent = problem; err.classList.remove('hidden'); continue; }
    const data = { kind: 'youtube', videoId: yt.id, start, end, name: f.title.value.trim() || 'Vidéo YouTube' };
    if (item) Object.assign(item, data); else item = { id: uid(), ...data, order: nextOrder(), createdAt: Date.now() };
    await db.putItem(item);
    await reload();
    return;
  }
}
async function openTextDialog(item = null) {
  const dlg = $('#dlg-text'); const f = dlg.querySelector('form'); const err = f.querySelector('.err');
  f.reset(); err.classList.add('hidden');
  if (item) { f.title.value = item.title || ''; f.body.value = item.body || ''; }
  while (true) {
    const r = await dialogResult(dlg);
    if (r !== 'ok') return;
    const title = f.title.value.trim(), body = f.body.value.replace(/\s+$/, '');
    if (!title && !body.trim()) { err.textContent = 'Le texte est vide.'; err.classList.remove('hidden'); continue; }
    const name = title || body.trim().split('\n')[0].slice(0, 50);
    const data = { kind: 'text', title, body, name };
    if (item) Object.assign(item, data); else item = { id: uid(), ...data, order: nextOrder(), createdAt: Date.now() };
    await db.putItem(item);
    await reload();
    if (state.liveKey?.startsWith(item.id + ':')) {
      const s = state.slides.find(x => x.key === state.liveKey) || state.slides.find(x => x.itemId === item.id);
      if (s) showSlide(s);
    }
    return;
  }
}

async function renderLogoPreview() {
  const box = $('#logo-preview');
  const id = await db.getSetting('logoBlobId');
  box.innerHTML = '';
  const url = id ? await blobUrl(id) : null;
  box.append(url ? el('img', { src: url, alt: 'Logo' }) : 'MOCAD');
}
async function openSettings() {
  $('#opt-autoplay').checked = state.autoplay;
  await renderLogoPreview();
  const info = $('#storage-info');
  try {
    const est = await navigator.storage.estimate();
    const persisted = await navigator.storage.persisted?.();
    const mo = (n) => (n / 1024 / 1024).toFixed(0) + ' Mo';
    info.textContent = `Utilisé : ${mo(est.usage || 0)} sur ${mo(est.quota || 0)} disponibles.` + (persisted ? ' (protégé)' : '');
  } catch (e) { info.textContent = 'Information indisponible.'; }
  $('#dlg-settings').showModal();
}

// ======================= Écran de projection =======================
function projectionAlive() { return Date.now() - state.lastSeen < 5000; }
let lastProjSig = '';
function updateProjPill() {
  const sig = projectionAlive() + '/' + !!state.proj?.fullscreen;
  if (sig !== lastProjSig) { lastProjSig = sig; remote.stateChanged(); }
  const pill = $('#proj-status');
  pill.className = 'pill';
  if (!projectionAlive()) { pill.classList.add('off'); pill.textContent = 'Projection fermée'; }
  else if (state.proj?.fullscreen) { pill.classList.add('ok'); pill.textContent = 'Plein écran'; }
  else { pill.classList.add('warn'); pill.textContent = 'Cliquez sur la projection pour le plein écran'; }
  $('#btn-open').textContent = projectionAlive() ? 'Projection ouverte' : 'Ouvrir la projection';
}

async function openProjection() {
  if (state.projWin && !state.projWin.closed) { state.projWin.focus(); return; }
  if (projectionAlive()) { toast('La projection est déjà ouverte.'); return; }
  // On ouvre la fenêtre TOUT DE SUITE (sinon le navigateur la bloque comme pop-up),
  // puis on essaie de la déplacer sur le projecteur.
  const w = window.open('projection.html', 'mocad-projection', 'popup,width=1280,height=720,left=80,top=80');
  if (!w) {
    toast("Le navigateur a bloqué la fenêtre. Autorisez les pop-up pour ce site, puis recliquez.", { error: true, ms: 8000 });
    return;
  }
  state.projWin = w;
  const moved = await moveToProjector(w);
  toast(moved ? 'Cliquez dans la projection pour le plein écran.'
              : 'Glissez la fenêtre sur le projecteur, puis cliquez dedans.', { ms: 6000 });
}

async function moveToProjector(w) {
  try {
    if (!('getScreenDetails' in window)) return false;
    if (window.screen.isExtended === false) return false;       // un seul écran : rien à faire
    const perm = await navigator.permissions?.query({ name: 'window-management' }).catch(() => null);
    if (perm && perm.state === 'denied') return false;
    const sd = await Promise.race([window.getScreenDetails(), new Promise((_, rej) => setTimeout(() => rej(new Error('délai')), 20000))]);
    const other = sd.screens.find(s => s !== sd.currentScreen && !s.isPrimary) || sd.screens.find(s => s !== sd.currentScreen);
    if (!other || w.closed) return false;
    w.moveTo(other.availLeft, other.availTop);
    w.resizeTo(other.availWidth, other.availHeight);
    return true;
  } catch (e) { return false; }
}

channel.onmessage = (ev) => {
  const m = ev.data || {};
  if (m.type === 'hello') {
    state.lastSeen = Date.now();
    // La projection vient de (re)démarrer : on lui renvoie l'état actuel.
    const s = state.slides[liveIndex()];
    if (s) send({ type: 'show', slide: slideMessage(s), autoplay: false, volume: state.volume });
    send({ type: 'black', on: state.black });
    send({ type: 'logo', on: state.logo });
  } else if (m.type === 'pong') {
    state.lastSeen = Date.now();
    state.proj = { ...(state.proj || {}), fullscreen: m.fullscreen };
  } else if (m.type === 'status') {
    state.lastSeen = Date.now();
    state.proj = m;
    updateMediaPanel();
    remote.forwardStatus(m);
  } else if (m.type === 'bye') {
    state.lastSeen = 0;
  } else if (m.type === 'key') {
    handleKey(m.key);
  }
  updateProjPill();
};
setInterval(() => { send({ type: 'ping' }); updateProjPill(); }, 2000);

// ======================= Clavier =======================
function handleKey(key) {
  switch (key) {
    case 'ArrowRight': case 'ArrowDown': case 'PageDown': go(1); return true;
    case 'ArrowLeft': case 'ArrowUp': case 'PageUp': go(-1); return true;
    case ' ': mediaToggle(); return true;
    case 'b': case 'B': setBlack(!state.black); return true;
    case 'l': case 'L': setLogo(!state.logo); return true;
  }
  return false;
}
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' && t.type !== 'range' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (handleKey(e.key)) e.preventDefault();
});

function mediaToggle() {
  const s = state.slides[liveIndex()];
  if (!s || (s.kind !== 'video' && s.kind !== 'youtube')) return;
  send({ type: 'media', action: 'toggle' });
}

// ======================= Branchements =======================
$('#btn-open').onclick = openProjection;
$('#btn-black').onclick = () => setBlack(!state.black);
$('#btn-logo').onclick = () => setLogo(!state.logo);
$('#btn-prev').onclick = () => go(-1);
$('#btn-next').onclick = () => go(1);
$('#btn-play').onclick = mediaToggle;
$('#btn-restart').onclick = () => send({ type: 'media', action: 'restart' });
$('#volume').oninput = (e) => setVolume(e.target.value);
$('#btn-remote').onclick = () => { updateRemoteUi(); $('#dlg-remote').showModal(); };
$('#opt-remote').onchange = (e) => remote.enable(e.target.checked);
$('#btn-remote-newcode').onclick = () => {
  if (confirm('Changer le code ? Il faudra rescanner le QR code.')) remote.newCode();
};
$('#seek').addEventListener('pointerdown', () => { state.seeking = true; });
$('#seek').addEventListener('change', (e) => {
  state.seeking = false;
  const d = state.proj?.duration || 0;
  if (d) send({ type: 'media', action: 'seek', value: (Number(e.target.value) / 1000) * d });
});
$('#btn-add-files').onclick = () => $('#file-input').click();
$('#file-input').onchange = async (e) => { await importFiles(e.target.files); e.target.value = ''; };
$('#btn-add-yt').onclick = () => openYouTubeDialog();
$('#btn-add-text').onclick = () => openTextDialog();
$('#btn-settings').onclick = openSettings;
document.querySelectorAll('[data-theme-btn]').forEach(b => b.addEventListener('click', () => {
  applyTheme(b.dataset.themeBtn);
  db.setSetting('theme', b.dataset.themeBtn);
  remote.stateChanged();
}));
$('#btn-help').onclick = () => $('#dlg-help').showModal();
$('#opt-autoplay').onchange = (e) => { state.autoplay = e.target.checked; db.setSetting('autoplay', state.autoplay); };
$('#btn-logo-pick').onclick = () => $('#logo-input').click();
$('#logo-input').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const old = await db.getSetting('logoBlobId');
  const id = await db.putBlob(f);
  await db.setSetting('logoBlobId', id);
  if (old) { forgetUrl(old); db.deleteBlob(old); }
  await renderLogoPreview();
  send({ type: 'logo-updated' });
};
$('#btn-logo-reset').onclick = async () => {
  const old = await db.getSetting('logoBlobId');
  await db.setSetting('logoBlobId', null);
  if (old) { forgetUrl(old); db.deleteBlob(old); }
  await renderLogoPreview();
  send({ type: 'logo-updated' });
};
$('#btn-clear-all').onclick = async () => {
  if (!confirm('Tout effacer ? On ne pourra pas revenir en arrière.')) return;
  state.liveKey = null; send({ type: 'clear' });
  await db.clearAll();
  await db.setSetting('logoBlobId', null);
  $('#dlg-settings').close();
  await reload();
  toast('Tout a été effacé.');
};

// Glisser-déposer
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types?.includes('Files')) { dragDepth++; $('#drop-zone').classList.remove('hidden'); } });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#drop-zone').classList.add('hidden'); });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; $('#drop-zone').classList.add('hidden');
  if (e.dataTransfer?.files?.length) importFiles(e.dataTransfer.files);
});

// Démarrage
(async () => {
  state.volume = await db.getSetting('volume', 80);
  state.autoplay = await db.getSetting('autoplay', false);
  applyTheme(await db.getSetting('theme', 'light'));
  $('#volume').value = state.volume; $('#vol-val').textContent = state.volume;
  await reload();
  await remote.init();
  send({ type: 'ping' });
  updateProjPill();
  if (!(await db.getSetting('helpSeen', false))) { $('#dlg-help').showModal(); db.setSetting('helpSeen', true); }
})();

// Pour les tests automatisés
window.__mocad = { state, importFiles, showSlide, go };
