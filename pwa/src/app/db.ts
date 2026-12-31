import type { SpeechResult } from "../../shared/api.ts";
import type { Exposure } from "../../shared/learner/exposure.ts";
import type { Snapshot } from "../../shared/learner/familiarity.ts";
import type { Evidence, Lexeme, Rating } from "../../shared/learner/model.ts";
import { lexemeFromV1, type VocabularyItemV1 } from "../../shared/learner/transfer.ts";
import type { Lesson } from "../../shared/lesson/model.ts";
import type { NewsEntry } from "../../shared/news/model.ts";
import type { StoryProposal } from "../../shared/stories/model.ts";
import type { VisualAsset } from "../../shared/visual/model.ts";

// Local persistence in IndexedDB: lessons, generated audio with its metadata, the request-to-audio index, the
// learner model (lexemes with their senses and review cards, and the evidence events) and small records such as
// lesson positions and evaluation ratings. Everything the learner needs
// offline is here. When IndexedDB is unavailable the app keeps working for the session with memory storage and says
// so. Browser storage can still be cleared by the system or the learner, and nothing here syncs between devices.

export type StoredAudio = { readonly meta: SpeechResult; readonly bytes: ArrayBuffer; readonly storedAt: number };

/**
 * A review outcome as a training and evaluation example: the estimator's inputs as they were just before the outcome,
 * the outcome, and what each predictor said at that moment. Keyed by the review event's id.
 */
export type StoredExample = {
  readonly id: string;
  readonly at: string;
  readonly lexemeId: string;
  readonly senseId: string;
  readonly activity: string;
  readonly snapshot: Snapshot;
  readonly rating: Rating;
  readonly assisted: boolean;
  readonly y: 0 | 1;
  readonly selectedAs?: string;
  readonly predictions: { readonly baseline: number; readonly model: number | null; readonly used: "model" | "baseline" };
};

type Stores = {
  lessons: Lesson & { savedAt: number };
  audio: StoredAudio;
  audioIndex: string;
  kv: unknown;
  lexemes: Lexeme;
  evidence: Evidence;
  visuals: { readonly asset: VisualAsset; readonly bytes: ArrayBuffer };
  exposures: Exposure;
  examples: StoredExample;
  news: NewsEntry;
  stories: StoryProposal;
};

export type StoreName = keyof Stores;

const name = "japanese-listening";
// 1: lessons, audio, audioIndex, kv. 2: adds vocabulary. 3: replaces vocabulary with lexemes and evidence, converting
// every version 2 record (shared/learner/transfer.ts lexemeFromV1) inside the upgrade transaction: if the conversion
// fails, the whole upgrade is rolled back and the old data stays as it was. Other stores are untouched. 4: adds
// visuals (illustrations kept on the device; the server stores none). 5: adds exposures (one compact record per
// lexeme: words heard and read without asking for help) and examples (review outcomes with the estimator's inputs).
// Both start empty: no encounters are invented for the time before they were tracked. 6: adds news (the news
// catalogue: one record per event, with its spoiler-free titles and signed reports) and an index of lessons by the
// catalogue entry they were made from. Existing lessons have no origin and are not indexed; nothing else changes.
// 7: adds stories (mini-story proposals: specification, titles, internal premise and plan). Nothing else changes.
const version = 7;
const storeNames: readonly StoreName[] = ["lessons", "audio", "audioIndex", "kv", "lexemes", "evidence", "visuals", "exposures", "examples", "news", "stories"];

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
      const db = request.result;
      for (const store of storeNames) if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
      const upgrade = request.transaction;
      // Evidence about one word, without reading every event (version 5).
      const evidence = upgrade?.objectStore("evidence");
      if (evidence && !evidence.indexNames.contains("lexemeId")) evidence.createIndex("lexemeId", "lexemeId");
      // Lessons made from a catalogue entry, without reading every lesson (version 6).
      const lessons = upgrade?.objectStore("lessons");
      if (lessons && !lessons.indexNames.contains("entryId")) lessons.createIndex("entryId", "origin.entryId");
      if (upgrade && db.objectStoreNames.contains("vocabulary")) {
        const lexemes = upgrade.objectStore("lexemes");
        const cursor = upgrade.objectStore("vocabulary").openCursor();
        cursor.onsuccess = () => {
          const current = cursor.result;
          if (current) {
            const lexeme = lexemeFromV1(current.value as VocabularyItemV1);
            lexemes.put(lexeme, lexeme.id);
            current.continue();
          } else {
            db.deleteObjectStore("vocabulary");
          }
        };
      }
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

type Write = { [S in StoreName]: { store: S; key: string; value: Stores[S] } }[StoreName];

/**
 * Reads, changes and writes one record in a single transaction, so that concurrent updates of the same record
 * cannot overwrite each other. `also` adds writes to other records that commit or fail together with it, such as an
 * evidence event with the lexeme it belongs to.
 */
export async function update<S extends StoreName>(store: S, key: string, change: (value: Stores[S] | undefined) => Stores[S], also: (next: Stores[S]) => readonly Write[] = () => []): Promise<Stores[S]> {
  const db = await open();
  if (!db) {
    const map = memoryStore(store);
    const next = change(map.get(key) as Stores[S] | undefined);
    map.set(key, next);
    for (const write of also(next)) memoryStore(write.store).set(write.key, write.value);
    return next;
  }
  return new Promise((resolve, reject) => {
    const writes = new Set<StoreName>([store]);
    // The stores the extra writes need are not known before the change runs; lexemes go with evidence and examples.
    if (store === "lexemes") {
      writes.add("evidence");
      writes.add("examples");
    }
    const transaction = db.transaction([...writes], "readwrite");
    const objectStore = transaction.objectStore(store);
    let next: Stores[S];
    const read = objectStore.get(key);
    read.onsuccess = () => {
      next = change(read.result as Stores[S] | undefined);
      objectStore.put(next, key);
      for (const write of also(next)) transaction.objectStore(write.store).put(write.value, write.key);
    };
    transaction.oncomplete = () => resolve(next);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

/**
 * Reads, changes and writes several records of one store in a single transaction: all or none. `change` returns the
 * same object to leave a record unchanged.
 */
export async function updateMany<S extends StoreName>(store: S, keys: readonly string[], change: (key: string, value: Stores[S] | undefined) => Stores[S]) {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return;
  const db = await open();
  if (!db) {
    const map = memoryStore(store);
    for (const key of unique) map.set(key, change(key, map.get(key) as Stores[S] | undefined));
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(store, "readwrite");
    const objectStore = transaction.objectStore(store);
    for (const key of unique) {
      const read = objectStore.get(key);
      read.onsuccess = () => {
        const previous = read.result as Stores[S] | undefined;
        const next = change(key, previous);
        if (next !== previous) objectStore.put(next, key);
      };
    }
    transaction.oncomplete = () => resolve();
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

/** Several records of one store by key, in one transaction; missing records are absent from the map. */
export async function getMany<S extends StoreName>(store: S, keys: readonly string[]): Promise<Map<string, Stores[S]>> {
  const unique = [...new Set(keys)];
  const result = new Map<string, Stores[S]>();
  if (unique.length === 0) return result;
  try {
    const db = await open();
    if (!db) throw new Error("no-indexeddb");
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(store, "readonly");
      const objectStore = transaction.objectStore(store);
      for (const key of unique) {
        const request = objectStore.get(key);
        request.onsuccess = () => {
          if (request.result !== undefined) result.set(key, request.result as Stores[S]);
        };
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  } catch {
    for (const key of unique) {
      const value = memoryStore(store).get(key);
      if (value !== undefined) result.set(key, value as Stores[S]);
    }
  }
  return result;
}

/** Every evidence event about one lexeme, through the lexemeId index. */
export async function evidenceFor(lexemeId: string): Promise<Evidence[]> {
  try {
    const db = await open();
    if (!db) throw new Error("no-indexeddb");
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction("evidence", "readonly");
      const request = transaction.objectStore("evidence").index("lexemeId").getAll(lexemeId);
      transaction.oncomplete = () => resolve(request.result as Evidence[]);
      transaction.onerror = () => reject(transaction.error);
    });
  } catch {
    return [...memoryStore("evidence").values()].filter(event => (event as { lexemeId?: string }).lexemeId === lexemeId) as Evidence[];
  }
}

/** Every lesson made from a catalogue entry, through the entryId index. */
export async function catalogLessons(): Promise<Stores["lessons"][]> {
  try {
    const db = await open();
    if (!db) throw new Error("no-indexeddb");
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction("lessons", "readonly");
      const request = transaction.objectStore("lessons").index("entryId").getAll();
      transaction.oncomplete = () => resolve(request.result as Stores["lessons"][]);
      transaction.onerror = () => reject(transaction.error);
    });
  } catch {
    return [...memoryStore("lessons").values()].filter(lesson => !!(lesson as Lesson).origin) as Stores["lessons"][];
  }
}

/** Writes several records in one transaction: all or none. */
export async function putAll(writes: readonly Write[]) {
  if (writes.length === 0) return;
  const db = await open();
  if (!db) {
    for (const write of writes) memoryStore(write.store).set(write.key, write.value);
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction([...new Set(writes.map(write => write.store))], "readwrite");
    for (const write of writes) transaction.objectStore(write.store).put(write.value, write.key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

/** Deletes several records in one transaction. */
export async function removeAll(keys: readonly { store: StoreName; key: string }[]) {
  if (keys.length === 0) return;
  const db = await open();
  if (!db) {
    for (const item of keys) memoryStore(item.store).delete(item.key);
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction([...new Set(keys.map(item => item.store))], "readwrite");
    for (const item of keys) transaction.objectStore(item.store).delete(item.key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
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

/** Read both kanji records and commit the cursor, FSRS card and evidence together.
 * An old tab cannot grade a step that another tab already advanced. */
export async function changeKanji<T>(change: (progress: unknown, cards: unknown) => { result: T; writes: readonly Write[] }): Promise<T> {
  const db = await open();
  if (!db) {
    const kv = memoryStore("kv");
    const { result, writes } = change(kv.get("kanji-study"), kv.get("kanji-cards"));
    for (const write of writes) memoryStore(write.store).set(write.key, write.value);
    return result;
  }
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(["kv", "evidence"], "readwrite");
    const kv = tx.objectStore("kv");
    const progress = kv.get("kanji-study");
    const cards = kv.get("kanji-cards");
    let result: T;
    cards.onsuccess = () => {
      try {
        const update = change(progress.result, cards.result);
        for (const write of update.writes) tx.objectStore(write.store).put(write.value, write.key);
        result = update.result;
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
  });
}
