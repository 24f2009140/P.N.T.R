/**
 * PNTR IndexedDB Persistence Layer
 * Used inside the extension background service worker (extension origin)
 * so state is shared consistently across Gmail, Proton Mail, and Popup,
 * and survives tab reloads, website reloads, and browser restarts.
 * Never stores email body contents.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.PNTR = root.PNTR || {};
  root.PNTR.Persistence = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DB_NAME = 'pntr_db';
  const DB_VERSION = 1;

  const STORES = {
    LISTS: 'lists',
    CONTACTS: 'contacts',
    NOTES: 'notes',
    HISTORY: 'history',
    META: 'meta'
  };

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORES.LISTS)) {
          db.createObjectStore(STORES.LISTS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORES.CONTACTS)) {
          db.createObjectStore(STORES.CONTACTS, { keyPath: 'email' });
        }
        if (!db.objectStoreNames.contains(STORES.NOTES)) {
          db.createObjectStore(STORES.NOTES, { keyPath: 'email' });
        }
        if (!db.objectStoreNames.contains(STORES.HISTORY)) {
          const hist = db.createObjectStore(STORES.HISTORY, { keyPath: 'id', autoIncrement: true });
          hist.createIndex('by_email', 'email', { unique: false });
          hist.createIndex('by_list', 'listId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.META)) {
          db.createObjectStore(STORES.META, { keyPath: 'key' });
        }
      };

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
    return dbPromise;
  }

  function txPromise(storeName, mode, fn) {
    return openDb().then((db) => {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let result;
        try {
          result = fn(store);
        } catch (err) {
          reject(err);
          return;
        }
        tx.oncomplete = () => {
          if (result && typeof result.result !== 'undefined') {
            resolve(result.result);
          } else {
            resolve(result);
          }
        };
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
      });
    });
  }

  function getMeta(key) {
    return txPromise(STORES.META, 'readonly', (s) => s.get(key)).then((r) => (r ? r.value : null));
  }

  function setMeta(key, value) {
    return txPromise(STORES.META, 'readwrite', (s) => s.put({ key, value }));
  }

  function getAllLists() {
    return txPromise(STORES.LISTS, 'readonly', (s) => s.getAll());
  }

  function getList(id) {
    if (!id) return Promise.resolve(null);
    return txPromise(STORES.LISTS, 'readonly', (s) => s.get(id)).then((r) => r || null);
  }

  function putList(list) {
    return txPromise(STORES.LISTS, 'readwrite', (s) => s.put(list));
  }

  function deleteList(id) {
    return txPromise(STORES.LISTS, 'readwrite', (s) => s.delete(id));
  }

  function getContact(email) {
    if (!email) return Promise.resolve(null);
    return txPromise(STORES.CONTACTS, 'readonly', (s) => s.get(email.toLowerCase())).then((r) => r || null);
  }

  function putContactsBatch(contacts) {
    return openDb().then((db) => {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORES.CONTACTS, 'readwrite');
        const store = tx.objectStore(STORES.CONTACTS);
        for (const c of contacts) {
          if (c && c.email) store.put(c);
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    });
  }

  function getNote(email) {
    if (!email) return Promise.resolve(null);
    return txPromise(STORES.NOTES, 'readonly', (s) => s.get(email.toLowerCase())).then((r) => r || null);
  }

  function putNote(noteRecord) {
    return txPromise(STORES.NOTES, 'readwrite', (s) => s.put(noteRecord));
  }

  function addHistory(entry) {
    return txPromise(STORES.HISTORY, 'readwrite', (s) => s.add(entry));
  }

  function getAllHistory() {
    return txPromise(STORES.HISTORY, 'readonly', (s) => s.getAll());
  }

  function clearAllData() {
    return openDb().then((db) => {
      return new Promise((resolve, reject) => {
        const names = Object.values(STORES);
        const tx = db.transaction(names, 'readwrite');
        for (const name of names) {
          tx.objectStore(name).clear();
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    });
  }

  return {
    STORES,
    openDb,
    getMeta,
    setMeta,
    getAllLists,
    getList,
    putList,
    deleteList,
    getContact,
    putContactsBatch,
    getNote,
    putNote,
    addHistory,
    getAllHistory,
    clearAllData
  };
});
