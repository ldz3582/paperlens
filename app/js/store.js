// 本地持久化：IndexedDB（文献 / 文件 / 笔记 / 生词 / 翻译缓存）
import { uid } from './util.js';

const DB_NAME = 'paperlens';
const DB_VER = 1;
let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('docs')) db.createObjectStore('docs', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('notes')) {
        const s = db.createObjectStore('notes', { keyPath: 'id' });
        s.createIndex('docId', 'docId');
      }
      if (!db.objectStoreNames.contains('vocab')) {
        const s = db.createObjectStore('vocab', { keyPath: 'id' });
        s.createIndex('word', 'word');
      }
      if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache', { keyPath: 'k' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    try { result = fn(s); } catch (e) { reject(e); return; }
    t.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const Docs = {
  async list() {
    const db = await openDB();
    const items = await reqPromise(db.transaction('docs', 'readonly').objectStore('docs').getAll());
    return items.sort((a, b) => (b.lastReadAt || b.addedAt) - (a.lastReadAt || a.addedAt));
  },
  get: (id) => tx('docs', 'readonly', (s) => s.get(id)),
  async add(file, meta = {}) {
    const id = uid('doc_');
    const buf = await file.arrayBuffer();
    const doc = {
      id,
      title: meta.title || file.name.replace(/\.pdf$/i, ''),
      author: meta.author || '',
      fileName: file.name,
      size: file.size,
      pages: meta.pages || 0,
      addedAt: Date.now(),
      lastReadAt: 0,
      page: 1,
      scrollTop: 0,
      tags: [],
      ...meta,
    };
    await tx('files', 'readwrite', (s) => s.put({ id, blob: file }));
    await tx('docs', 'readwrite', (s) => s.put(doc));
    return doc;
  },
  save: (doc) => tx('docs', 'readwrite', (s) => s.put(doc)),
  async remove(id) {
    await tx('docs', 'readwrite', (s) => s.delete(id));
    await tx('files', 'readwrite', (s) => s.delete(id));
    const db = await openDB();
    const notes = await reqPromise(db.transaction('notes', 'readonly').objectStore('notes').index('docId').getAll(id));
    const t = db.transaction('notes', 'readwrite');
    notes.forEach((n) => t.objectStore('notes').delete(n.id));
    return new Promise((res) => { t.oncomplete = res; });
  },
  async file(id) {
    const rec = await tx('files', 'readonly', (s) => s.get(id));
    return rec ? rec.blob : null;
  },
};

export const Notes = {
  async forDoc(docId) {
    const db = await openDB();
    const items = await reqPromise(db.transaction('notes', 'readonly').objectStore('notes').index('docId').getAll(docId));
    return items.sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
  },
  save: (note) => tx('notes', 'readwrite', (s) => s.put(note)),
  remove: (id) => tx('notes', 'readwrite', (s) => s.delete(id)),
};

export const Vocab = {
  async list() {
    const db = await openDB();
    const items = await reqPromise(db.transaction('vocab', 'readonly').objectStore('vocab').getAll());
    return items.sort((a, b) => b.createdAt - a.createdAt);
  },
  save: (item) => tx('vocab', 'readwrite', (s) => s.put(item)),
  remove: (id) => tx('vocab', 'readwrite', (s) => s.delete(id)),
  async hasWord(word) {
    const db = await openDB();
    const items = await reqPromise(db.transaction('vocab', 'readonly').objectStore('vocab').index('word').getAll(word.toLowerCase()));
    return items.length > 0;
  },
};

export const Cache = {
  async get(key) {
    const rec = await tx('cache', 'readonly', (s) => s.get(key));
    return rec ? rec.v : null;
  },
  async set(key, value) {
    await tx('cache', 'readwrite', (s) => s.put({ k: key, v: value, at: Date.now() }));
  },
  async clear() {
    await tx('cache', 'readwrite', (s) => s.clear());
  },
};

// ——— 设置 ———
const SETTINGS_KEY = 'paperlens.settings.v1';
export const DEFAULT_SETTINGS = {
  provider: 'auto',
  targetLang: 'zh',
  autoTranslatePage: false,
  theme: 'light',
  overlayFontScale: 0.96,
  mymemoryEmail: '',
  deeplKey: '',
  libreUrl: '',
  libreKey: '',
  googleProxy: '',
  ai: {
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    temperature: 0.3,
  },
  glossary: [],
};

export function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return {
      ...DEFAULT_SETTINGS,
      ...raw,
      ai: { ...DEFAULT_SETTINGS.ai, ...(raw.ai || {}) },
      glossary: Array.isArray(raw.glossary) ? raw.glossary : [],
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(s) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

export const settings = loadSettings();
export function persistSettings() { saveSettings(settings); }
