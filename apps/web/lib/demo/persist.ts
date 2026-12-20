import type { Snapshot } from './snapshot';

/**
 * Browser storage for the demo snapshot. IndexedDB is used because the state is a few megabytes (about 10,000 sample
 * bookings), which is too much for localStorage. Every call fails quietly: private windows and sandboxed previews may
 * refuse storage, and the demo then simply starts fresh on each load.
 */
const DB = 'courtpulse-demo';
const STORE = 'kv';
const KEY = 'state';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadSnapshot(): Promise<Snapshot | null> {
  try {
    const db = await open();
    return await new Promise((resolve) => {
      const r = db.transaction(STORE).objectStore(STORE).get(KEY);
      r.onsuccess = () => resolve((r.result as Snapshot | undefined) ?? null);
      r.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function saveSnapshot(s: Snapshot): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(s, KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    /* storage refused: carry on without saving */
  }
}
