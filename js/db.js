// Stockage local (IndexedDB) partagé entre la fenêtre de contrôle et la projection.
// Les fichiers restent sur ce PC, dans ce navigateur, d'un culte à l'autre.

const DB_NAME = 'mocad-projection';
const DB_VERSION = 1;
let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return openDB().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaction annulée'));
  }));
}

function reqP(r) {
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export const db = {
  async allItems() {
    const items = await tx('items', 'readonly', s => reqP(s.getAll()));
    return items.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  },
  getItem(id) { return tx('items', 'readonly', s => reqP(s.get(id))); },
  putItem(item) { return tx('items', 'readwrite', s => { s.put(item); }); },
  async putItems(items) { return tx('items', 'readwrite', s => { items.forEach(i => s.put(i)); }); },
  async deleteItem(item) {
    const blobIds = [];
    if (item.blobId) blobIds.push(item.blobId);
    if (item.thumbId) blobIds.push(item.thumbId);
    (item.pages || []).forEach(p => { blobIds.push(p.blobId); if (p.thumbId) blobIds.push(p.thumbId); });
    await tx('blobs', 'readwrite', s => { blobIds.forEach(b => s.delete(b)); });
    await tx('items', 'readwrite', s => { s.delete(item.id); });
  },
  async putBlob(blob) {
    const id = uid();
    await tx('blobs', 'readwrite', s => { s.put({ id, blob }); });
    return id;
  },
  async getBlob(id) {
    if (!id) return null;
    const r = await tx('blobs', 'readonly', s => reqP(s.get(id)));
    return r ? r.blob : null;
  },
  deleteBlob(id) { return tx('blobs', 'readwrite', s => { s.delete(id); }); },
  async getSetting(key, fallback = null) {
    const r = await tx('settings', 'readonly', s => reqP(s.get(key)));
    return r ? r.value : fallback;
  },
  setSetting(key, value) { return tx('settings', 'readwrite', s => { s.put({ key, value }); }); },
  async clearAll() {
    await tx('items', 'readwrite', s => { s.clear(); });
    await tx('blobs', 'readwrite', s => { s.clear(); });
  }
};

// Petit cache d'URL d'objets pour éviter de recréer des URL à chaque affichage.
const urlCache = new Map();
export async function blobUrl(id) {
  if (!id) return null;
  if (urlCache.has(id)) return urlCache.get(id);
  const blob = await db.getBlob(id);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  urlCache.set(id, url);
  return url;
}
export function forgetUrl(id) {
  const u = urlCache.get(id);
  if (u) { URL.revokeObjectURL(u); urlCache.delete(id); }
}

export const CHANNEL = 'mocad-projection';
