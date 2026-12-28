// On-device storage. The database is opened for each operation because iOS can
// drop a long-lived connection while the app is in the background.
const STORES = ['cards', 'entries', 'categories', 'meta'];

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('card-tracker', 1);
    req.onupgradeneeded = () => {
      for (const s of STORES) req.result.createObjectStore(s, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(mode, work) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORES, mode);
      const result = work(tx);
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('Storage failed'));
    });
  } finally {
    db.close();
  }
}

export async function loadAll() {
  const reqs = await run('readonly', (tx) => STORES.map((s) => tx.objectStore(s).getAll()));
  const [cards, entries, categories, meta] = reqs.map((r) => r.result);
  return { cards, entries, categories, meta: Object.fromEntries(meta.map((m) => [m.id, m.value])) };
}

// All changes in one call succeed together or not at all.
export function write({ put = {}, del = {}, clear = [] }) {
  return run('readwrite', (tx) => {
    for (const s of clear) tx.objectStore(s).clear();
    for (const [s, ids] of Object.entries(del)) for (const id of ids) tx.objectStore(s).delete(id);
    for (const [s, items] of Object.entries(put)) for (const item of items) tx.objectStore(s).put(item);
  });
}
