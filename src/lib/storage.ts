import type { LocalMessage, OutboxItem } from '../shared/types.ts';
import type { StoredDeviceKeypair } from './crypto.ts';

const DB_NAME = 'nova_messenger_client_v1';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const database = req.result;
      if (!database.objectStoreNames.contains('keys')) {
        database.createObjectStore('keys');
      }
      if (!database.objectStoreNames.contains('messages')) {
        database.createObjectStore('messages', { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains('outbox')) {
        database.createObjectStore('outbox', { keyPath: 'clientId' });
      }
      if (!database.objectStoreNames.contains('cursors')) {
        database.createObjectStore('cursors');
      }
      if (!database.objectStoreNames.contains('prefs')) {
        database.createObjectStore('prefs');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function idbGet<T>(storeName: string, key: string): Promise<T | undefined> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return undefined;
  }
}

async function idbPut<T>(storeName: string, value: T, key?: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      if (key !== undefined) store.put(value, key);
      else store.put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful fallback when IndexedDB is unavailable
  }
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve((req.result as T[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function getDeviceKeypairForIdentifier(
  identifier: string
): Promise<StoredDeviceKeypair | undefined> {
  return idbGet<StoredDeviceKeypair>('keys', `device:${identifier.toLowerCase()}`);
}

export async function saveDeviceKeypairForIdentifier(
  identifier: string,
  kp: StoredDeviceKeypair
): Promise<void> {
  await idbPut('keys', kp, `device:${identifier.toLowerCase()}`);
}

export async function saveCachedMessages(messages: LocalMessage[]): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('messages', 'readwrite');
      const store = tx.objectStore('messages');
      for (const m of messages) {
        store.put(m);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function loadCachedMessages(): Promise<LocalMessage[]> {
  return idbGetAll<LocalMessage>('messages');
}

export async function deleteCachedMessage(id: string): Promise<void> {
  await idbDelete('messages', id);
}

export async function saveOutboxItem(item: OutboxItem): Promise<void> {
  await idbPut('outbox', item);
}

export async function removeOutboxItem(clientId: string): Promise<void> {
  await idbDelete('outbox', clientId);
}

export async function loadOutboxItems(): Promise<OutboxItem[]> {
  return idbGetAll<OutboxItem>('outbox');
}

export async function saveSyncCursor(conversationId: string, seq: number): Promise<void> {
  await idbPut('cursors', seq, conversationId);
}

export async function loadSyncCursor(conversationId: string): Promise<number> {
  return (await idbGet<number>('cursors', conversationId)) ?? 0;
}

export async function savePref<T>(key: string, value: T): Promise<void> {
  await idbPut('prefs', value, key);
}

export async function loadPref<T>(key: string): Promise<T | undefined> {
  return idbGet<T>('prefs', key);
}
