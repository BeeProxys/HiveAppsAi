// ============================================================
// db.js — thin IndexedDB wrapper used for persistence
// (projects, files, conversations, settings, model cache meta)
// ============================================================
const DB_NAME = 'hiveapps-db';
const DB_VERSION = 1;
const STORES = ['projects', 'files', 'conversations', 'settings'];

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      STORES.forEach(name => {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id' });
        }
      });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(storeName, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    const store = t.objectStore(storeName);
    const result = fn(store);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
  });
}

export const db = {
  async put(store, obj) {
    return tx(store, 'readwrite', s => s.put(obj));
  },
  async get(store, id) {
    const db_ = await openDB();
    return new Promise((resolve, reject) => {
      const t = db_.transaction(store, 'readonly');
      const req = t.objectStore(store).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  },
  async getAll(store) {
    const db_ = await openDB();
    return new Promise((resolve, reject) => {
      const t = db_.transaction(store, 'readonly');
      const req = t.objectStore(store).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  },
  async delete(store, id) {
    return tx(store, 'readwrite', s => s.delete(id));
  },
  async clearAll() {
    const db_ = await openDB();
    return Promise.all(STORES.map(name => new Promise((resolve, reject) => {
      const t = db_.transaction(name, 'readwrite');
      t.objectStore(name).clear();
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error);
    })));
  }
};

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
