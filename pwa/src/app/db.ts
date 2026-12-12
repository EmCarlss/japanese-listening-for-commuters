import type { SpeechResult } from "../../shared/api.ts";
import type { Lesson } from "../../shared/lesson/model.ts";
import type { VocabularyItem } from "../../shared/vocabulary.ts";

// Local persistence in IndexedDB: lessons, generated audio with its metadata, the request-to-audio index, the
// learner's vocabulary and small records such as lesson positions and evaluation ratings. Everything the learner needs
// offline is here. When IndexedDB is unavailable the app keeps working for the session with memory storage and says
// so. Browser storage can still be cleared by the system or the learner, and nothing here syncs between devices.

export type StoredAudio = { readonly meta: SpeechResult; readonly bytes: ArrayBuffer; readonly storedAt: number };

type Stores = {
  lessons: Lesson & { savedAt: number };
  audio: StoredAudio;
  audioIndex: string;
  kv: unknown;
  vocabulary: VocabularyItem;
};

export type StoreName = keyof Stores;

const name = "japanese-listening";
// 1: lessons, audio, audioIndex, kv. 2: adds vocabulary. Upgrades only add stores; existing data is untouched.
const version = 2;
const storeNames: readonly StoreName[] = ["lessons", "audio", "audioIndex", "kv", "vocabulary"];

let opening: Promise<IDBDatabase | undefined> | undefined;
const memory = new Map<string, Map<string, unknown>>();
export let persistentStorage = true;

function open() {
  opening ??= new Promise(resolve => {
    if (typeof indexedDB === "undefined") {
      persistentStorage = false;
      resolve(undefined);
      return;
    }
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = () => {
      for (const store of storeNames) if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store);
    };
    request.onsuccess = () => {
      const db = request.result;
      // A newer version of the app in another tab needs to upgrade: let it, and reopen on the next access.
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      resolve(db);
    };
    request.onerror = () => {
      persistentStorage = false;
      resolve(undefined);
    };
    request.onblocked = () => undefined;
  });
  return opening;
}

function memoryStore(store: StoreName) {
  let map = memory.get(store);
  if (!map) {
    map = new Map();
    memory.set(store, map);
  }
  return map;
}

async function run<T>(store: StoreName, mode: IDBTransactionMode, work: (objectStore: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  if (!db) throw new Error("no-indexeddb");
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = work(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function get<S extends StoreName>(store: S, key: string): Promise<Stores[S] | undefined> {
  try {
    return await run(store, "readonly", objectStore => objectStore.get(key)) as Stores[S] | undefined;
  } catch {
    return memoryStore(store).get(key) as Stores[S] | undefined;
  }
}

export async function put<S extends StoreName>(store: S, key: string, value: Stores[S]) {
  try {
    await run(store, "readwrite", objectStore => objectStore.put(value, key));
  } catch {
    memoryStore(store).set(key, value);
  }
}

export async function remove(store: StoreName, key: string) {
  try {
    await run(store, "readwrite", objectStore => objectStore.delete(key));
  } catch {
    memoryStore(store).delete(key);
  }
}

/**
 * Reads, changes and writes one record in a single transaction, so that concurrent updates of the same record
 * cannot overwrite each other.
 */
export async function update<S extends StoreName>(store: S, key: string, change: (value: Stores[S] | undefined) => Stores[S]): Promise<Stores[S]> {
  const db = await open();
  if (!db) {
    const map = memoryStore(store);
    const next = change(map.get(key) as Stores[S] | undefined);
    map.set(key, next);
    return next;
  }
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, "readwrite");
    const objectStore = transaction.objectStore(store);
    let next: Stores[S];
    const read = objectStore.get(key);
    read.onsuccess = () => {
      next = change(read.result as Stores[S] | undefined);
      objectStore.put(next, key);
    };
    transaction.oncomplete = () => resolve(next);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function all<S extends StoreName>(store: S): Promise<Stores[S][]> {
  try {
    return await run(store, "readonly", objectStore => objectStore.getAll()) as Stores[S][];
  } catch {
    return [...memoryStore(store).values()] as Stores[S][];
  }
}

export async function count(store: StoreName): Promise<number> {
  try {
    return await run(store, "readonly", objectStore => objectStore.count());
  } catch {
    return memoryStore(store).size;
  }
}

/** Asks the browser to keep this site's storage under storage pressure. iOS may still evict it; see the docs. */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

export async function storageEstimate() {
  try {
    const estimate = await navigator.storage?.estimate?.();
    const persisted = (await navigator.storage?.persisted?.()) ?? false;
    return { usage: estimate?.usage, quota: estimate?.quota, persisted };
  } catch {
    return { usage: undefined, quota: undefined, persisted: false };
  }
}
