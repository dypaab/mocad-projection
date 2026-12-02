// Télécommande — côté PC : publie la bibliothèque et l'état, reçoit les commandes de la tablette.
// Liaison pair-à-pair (WebRTC) via PeerJS ; le service gratuit 0.peerjs.com sert seulement à mettre les appareils en contact.
import { db } from './db.js';

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export function newCode(len = 8) {
  const a = new Uint32Array(len);
  crypto.getRandomValues(a);
  return [...a].map(n => ALPHABET[n % ALPHABET.length]).join('');
}
export const peerIdFor = (code) => 'mocad-proj-' + code;
export function remoteUrl(code) {
  return new URL('remote.html', location.href).href.split('#')[0] + '#' + code;
}

export function createRemoteHost(api) {
  // api: { library(), state(), onCommand(cmd), onChange() }
  let peer = null;
  let enabled = false;
  let code = null;
  let status = 'off';      // off | connecting | ready | error
  let lastError = null;
  let retryTimer = null;
  const conns = new Set();
  const thumbCache = new Map(); // thumbId -> dataURL

  const changed = () => api.onChange?.();

  function peerOptions() { return window.MOCAD_PEER_OPTIONS || { debug: 0 }; }

  function connect() {
    clearTimeout(retryTimer);
    if (peer) { try { peer.destroy(); } catch (e) {} }
    if (!window.Peer) { status = 'error'; lastError = 'Bibliothèque de liaison introuvable'; changed(); return; }
    status = 'connecting'; lastError = null; changed();
    const p = new window.Peer(peerIdFor(code), peerOptions());
    peer = p;
    p.on('open', () => { if (peer !== p) return; status = 'ready'; lastError = null; changed(); });
    p.on('connection', (conn) => {
      conn.on('open', () => { conns.add(conn); changed(); sendFull(conn); });
      conn.on('data', (d) => { if (d && typeof d === 'object') api.onCommand(d); });
      const drop = () => { conns.delete(conn); changed(); };
      conn.on('close', drop);
      conn.on('error', drop);
    });
    p.on('disconnected', () => {
      if (peer !== p || !enabled) return;
      status = 'connecting'; changed();
      retryTimer = setTimeout(() => { try { if (!p.destroyed) p.reconnect(); } catch (e) { connect(); } }, 3000);
    });
    p.on('error', (err) => {
      if (peer !== p) return;
      const t = err?.type;
      if (t === 'peer-unavailable') return; // sans objet côté PC
      status = 'error';
      lastError = t === 'unavailable-id'
        ? 'Ce code est déjà utilisé (la page est peut-être ouverte deux fois). Nouvelle tentative…'
        : t === 'browser-incompatible' ? 'Navigateur non compatible.'
        : 'Pas de connexion au service de télécommande. Nouvelle tentative…';
      changed();
      if (enabled && t !== 'browser-incompatible') retryTimer = setTimeout(connect, 5000);
    });
  }

  async function thumbData(thumbId) {
    if (!thumbId) return null;
    if (thumbCache.has(thumbId)) return thumbCache.get(thumbId);
    const blob = await db.getBlob(thumbId);
    if (!blob) return null;
    const url = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(null); r.readAsDataURL(blob); });
    if (url) thumbCache.set(thumbId, url);
    return url;
  }

  function safeSend(conn, msg) { try { if (conn.open) conn.send(msg); } catch (e) {} }
  function broadcast(msg) { conns.forEach(c => safeSend(c, msg)); }

  async function sendThumbs(targets) {
    const lib = api.library();
    for (const group of lib) for (const s of group.slides) {
      if (!s.thumbId) continue;
      const url = await thumbData(s.thumbId);
      if (url) targets.forEach(c => safeSend(c, { type: 'thumb', key: s.key, url }));
    }
  }
  function publicLibrary() {
    // on retire les identifiants internes avant l'envoi
    return api.library().map(g => ({ ...g, slides: g.slides.map(({ thumbId, ...s }) => ({ ...s, hasThumb: !!thumbId })) }));
  }
  function sendFull(conn) {
    safeSend(conn, { type: 'library', groups: publicLibrary() });
    safeSend(conn, { type: 'state', ...api.state() });
    sendThumbs([conn]);
  }

  return {
    async init() {
      enabled = await db.getSetting('remoteEnabled', false);
      code = await db.getSetting('remoteCode', null);
      if (!code) { code = newCode(); await db.setSetting('remoteCode', code); }
      if (enabled) connect();
      changed();
    },
    async enable(on) {
      enabled = on;
      await db.setSetting('remoteEnabled', on);
      if (on) connect();
      else {
        clearTimeout(retryTimer);
        conns.forEach(c => { try { c.close(); } catch (e) {} }); conns.clear();
        if (peer) { try { peer.destroy(); } catch (e) {} } peer = null;
        status = 'off'; lastError = null;
      }
      changed();
    },
    async newCode() {
      code = newCode();
      await db.setSetting('remoteCode', code);
      conns.forEach(c => { try { c.close(); } catch (e) {} }); conns.clear();
      if (enabled) connect();
      changed();
    },
    info() { return { enabled, code, status, lastError, connected: conns.size, url: code ? remoteUrl(code) : null }; },
    libraryChanged() { if (!conns.size) return; broadcast({ type: 'library', groups: publicLibrary() }); sendThumbs([...conns]); },
    stateChanged() { if (conns.size) broadcast({ type: 'state', ...api.state() }); },
    forwardStatus(m) { if (conns.size) broadcast({ ...m, type: 'status' }); },
  };
}
