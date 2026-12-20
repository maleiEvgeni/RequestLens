import {errorCounts, selectLoad} from './core.js';

let database;
function open() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open('request-lens', 2);
    request.onupgradeneeded = event => {
      if (event.oldVersion < 1) {
        const store = request.result.createObjectStore('loads', {keyPath: 'id'});
        store.createIndex('start', 'start');
      }
      if (event.oldVersion < 2) request.result.createObjectStore('keys');
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        database = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function transaction(mode, run, name = 'loads') {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const result = run(tx.objectStore(name));
    tx.oncomplete = () => resolve(result?.result);
    tx.onabort = () => reject(tx.error || Error('storageError'));
  });
}

// Only the worker creates the key, in its serialized event queue.
// The history page can use it for an explicit copy without exporting it.
let urlKey;
export async function getUrlKey(create = false) {
  if (urlKey) return urlKey;
  const stored = await transaction('readonly', store => store.get('url'), 'keys');
  if (stored) {
    urlKey = stored;
    return stored;
  }
  if (!create) throw Error('Missing local URL key');
  const key = await crypto.subtle.generateKey({name:'AES-GCM',length:256}, false, ['encrypt','decrypt']);
  await transaction('readwrite', store => store.add(key, 'url'), 'keys');
  urlKey = key;
  return key;
}

export const save = row => transaction('readwrite', store => store.put(row));
export const get = id => transaction('readonly', store => store.get(id));
export const clear = () => transaction('readwrite', store => store.clear());
export const remove = id => transaction('readwrite', store => store.delete(id));

export function prune(cutoff) {
  return transaction('readwrite', store => {
    const cursor = store.index('start').openKeyCursor(IDBKeyRange.upperBound(cutoff));
    cursor.onsuccess = () => {
      if (!cursor.result) return;
      store.delete(cursor.result.primaryKey);
      cursor.result.continue();
    };
  });
}

function startRange(from, until) {
  if (from != null && until != null) return IDBKeyRange.bound(from, until, false, true);
  if (from != null) return IDBKeyRange.lowerBound(from);
  if (until != null) return IDBKeyRange.upperBound(until, true);
  return null;
}

// Use the same index, search and status rules for both paging and a full export.
// The visitor is synchronous so the entire read uses one IndexedDB transaction.
export async function scanLoads(filters, visit) {
  await transaction('readonly', store => {
    const cursor = store.index('start').openCursor(startRange(filters.from, filters.until), 'prev');
    cursor.onsuccess = () => {
      if (!cursor.result) return;
      const page = selectLoad(cursor.result.value, filters);
      if (page && visit(page) === false) return;
      cursor.result.continue();
    };
  });
}

export async function list(filters = {}) {
  const rows = [];
  let detail;
  let offset = filters.offset || 0;
  let more = false;
  await scanLoads(filters, page => {
    if (offset > 0) { offset--; return; }
    if (rows.length === 50) { more = true; return false; }
    const {row, errors} = page;
    rows.push({...row, ...errorCounts(errors)});
    if ('selected' in filters && (!detail || row.id === filters.selected)) detail = page;
  });
  return {rows, more, detail};
}
