import { useEffect, useState } from "react";
import type { Lesson, Sentence, Word } from "../../shared/lesson/model.ts";
import {
  contextFor,
  exportVocabulary,
  mergeItems,
  parseVocabularyExport,
  recordInteraction,
  unmark,
  type VocabularyEvent,
  vocabularyIdentity,
  type VocabularyItem,
} from "../../shared/vocabulary.ts";
import { all, get, put, remove, update } from "./db.ts";

// The learner's vocabulary on this device (IndexedDB), the authoritative store: nothing about it lives only in memory.
// Writes are atomic per item and never block the interaction that caused them.

const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

/** How long each stored interaction took, for diagnostics: milliseconds, no content. */
export const vocabularyTimings: number[] = [];

/** Records an interaction with a word. The returned promise settles when the record is stored. */
export async function recordWord(lesson: Lesson, sentence: Sentence, word: Word, event: VocabularyEvent, now = new Date()) {
  const started = performance.now();
  const { id } = vocabularyIdentity(word);
  const item = await update("vocabulary", id, existing => recordInteraction(existing, word, event, contextFor(lesson, sentence, word, now)));
  vocabularyTimings.push(performance.now() - started);
  if (vocabularyTimings.length > 100) vocabularyTimings.shift();
  notify();
  return item;
}

export async function vocabularyItems() {
  return all("vocabulary");
}

export async function difficultWords() {
  return (await all("vocabulary")).filter(item => item.difficult).sort((a, b) => (a.markedAt ?? a.lastSeenAt) < (b.markedAt ?? b.lastSeenAt) ? 1 : -1);
}

export async function vocabularyItem(id: string) {
  return get("vocabulary", id);
}

/** Takes a word out of the difficult-word collection. Its interaction history stays as signals. */
export async function removeDifficult(id: string) {
  await update("vocabulary", id, existing => {
    if (!existing) throw new Error("No such word.");
    return unmark(existing);
  });
  notify();
}

/** Puts a removed word back into the collection, as it was. */
export async function restoreDifficult(item: VocabularyItem) {
  await update("vocabulary", item.id, existing => ({ ...(existing ?? item), difficult: true, markedAt: item.markedAt }));
  notify();
}

/** Deletes a word's record entirely, signals included. */
export async function forgetWord(id: string) {
  await remove("vocabulary", id);
  notify();
}

export async function exportFile(now = new Date()) {
  const data = exportVocabulary(await all("vocabulary"), now);
  return new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
}

/** Imports an export, merging with what is already here. Returns how many items were added or updated. */
export async function importFile(text: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false as const, reason: "The file is not valid JSON." };
  }
  const result = parseVocabularyExport(parsed);
  if (!result.ok) return result;
  for (const item of result.items) {
    const existing = await get("vocabulary", item.id);
    await put("vocabulary", item.id, existing ? mergeItems(existing, item) : item);
  }
  notify();
  return { ok: true as const, count: result.items.length };
}

/** The difficult-word collection, kept current as words are added or removed. */
export function useDifficultWords(): VocabularyItem[] | null {
  const [items, setItems] = useState<VocabularyItem[] | null>(null);
  useEffect(() => {
    let active = true;
    const load = () => void difficultWords().then(list => active && setItems(list));
    load();
    listeners.add(load);
    return () => {
      active = false;
      listeners.delete(load);
    };
  }, []);
  return items;
}
