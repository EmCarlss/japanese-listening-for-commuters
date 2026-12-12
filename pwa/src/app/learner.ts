import { useEffect, useState } from "react";
import { evidenceBySense, type Knowledge, senseKnowledge } from "../../shared/learner/evidence.ts";
import { attachOccurrence, lexemeIdentity, occurrenceFor, randomId, setMarked } from "../../shared/learner/identity.ts";
import { type Evidence, type EvidenceKind, type EvidenceStage, type KanjiEvidence, type Lexeme, type Rating, resolveSense, type ReviewCard, type Sense, type UnitEvidence, type WordEvidence } from "../../shared/learner/model.ts";
import { postponeCard, rateCard, type ReviewItem } from "../../shared/learner/review.ts";
import { applyAssessment, assessmentRequest } from "../../shared/learner/senses.ts";
import { exportLearner, mergeLexemes, parseLearnerExport } from "../../shared/learner/transfer.ts";
import type { Lesson, Sentence, Word } from "../../shared/lesson/model.ts";
import { api } from "./api.ts";
import { all, get, putAll, removeAll, update } from "./db.ts";

// The learner model on this device (IndexedDB), the authoritative store. Every observation is appended as an evidence
// event in the same transaction that records the occurrence on its lexeme, so the two never disagree. Writes never
// block the interaction that caused them. Nothing is sent anywhere except a sense assessment the learner asks for.

const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

/** How long each stored observation took, for diagnostics: milliseconds, no content. */
export const learnerTimings: number[] = [];

/**
 * Records what the learner did with a word: the occurrence on its lexeme and sense, and the evidence event. Revealing
 * the meaning in the support language also puts the sense in the difficult-word collection, as before.
 */
export async function observeWord(lesson: Lesson, sentence: Sentence, word: Word, kind: Exclude<EvidenceKind, "review">, stage: EvidenceStage, now = new Date()) {
  const started = performance.now();
  const { id } = lexemeIdentity(word);
  const occurrence = occurrenceFor(lesson, sentence, word, now);
  let senseId = "";
  const lexeme = await update("lexemes", id, existing => {
    const attached = attachOccurrence(existing, word, occurrence, randomId);
    senseId = attached.senseId;
    return kind === "translation" ? setMarked(attached.lexeme, senseId, true, occurrence.at) : attached.lexeme;
  }, () => {
    const event: WordEvidence = {
      id: crypto.randomUUID(),
      at: occurrence.at,
      subject: "sense",
      lexemeId: id,
      senseId,
      kind,
      stage,
      source: "observed",
      lessonId: lesson.id,
      sentenceId: sentence.id,
      wordId: word.id,
    };
    return [{ store: "evidence", key: event.id, value: event }];
  });
  learnerTimings.push(performance.now() - started);
  if (learnerTimings.length > 100) learnerTimings.shift();
  notify();
  return { lexeme, senseId };
}

/** Records a repeat or slowing of a whole unit, without attributing it to any word. */
export async function observeUnit(lesson: Lesson, unitId: string, mode: "phrase" | "sentence", kind: UnitEvidence["kind"], now = new Date()) {
  const event: UnitEvidence = { id: crypto.randomUUID(), at: now.toISOString(), subject: "unit", kind, lessonId: lesson.id, unitId, mode, source: "observed" };
  await putAll([{ store: "evidence", key: event.id, value: event }]);
}

/** Records that the learner looked closely at a kanji. */
export async function observeKanji(char: string, lexemeId: string | undefined, now = new Date()) {
  const event: KanjiEvidence = { id: crypto.randomUUID(), at: now.toISOString(), subject: "kanji", char, kind: "analysis", ...(lexemeId ? { lexemeId } : {}), source: "observed" };
  await putAll([{ store: "evidence", key: event.id, value: event }]);
}

export type SenseView = { readonly lexeme: Lexeme; readonly sense: Sense; readonly knowledge: Knowledge; readonly evidence: readonly WordEvidence[] };

export type LearnerSnapshot = {
  readonly lexemes: readonly Lexeme[];
  readonly evidence: readonly Evidence[];
  /** Every sense with its knowledge state, computed at load time. */
  readonly senses: readonly SenseView[];
};

export async function learnerSnapshot(now = new Date()): Promise<LearnerSnapshot> {
  const [lexemes, evidence] = await Promise.all([all("lexemes"), all("evidence")]);
  const words = evidence.filter((event): event is WordEvidence => event.subject === "sense");
  const grouped = evidenceBySense(lexemes, words);
  const senses = lexemes.flatMap(lexeme => lexeme.senses.map(sense => {
    const events = grouped.get(sense.id) ?? [];
    return { lexeme, sense, knowledge: senseKnowledge(sense, events, now), evidence: events };
  }));
  return { lexemes, evidence, senses };
}

/** The learner model, kept current as observations are recorded. */
export function useLearner(): LearnerSnapshot | null {
  const [snapshot, setSnapshot] = useState<LearnerSnapshot | null>(null);
  useEffect(() => {
    let active = true;
    const load = () => void learnerSnapshot().then(value => active && setSnapshot(value));
    load();
    listeners.add(load);
    return () => {
      active = false;
      listeners.delete(load);
    };
  }, []);
  return snapshot;
}

/** Takes a sense out of the collection, or puts it back. Its evidence stays. */
export async function setSenseMarked(lexemeId: string, senseId: string, marked: boolean, now = new Date()) {
  await update("lexemes", lexemeId, existing => {
    if (!existing) throw new Error("No such word.");
    return setMarked(existing, senseId, marked, now.toISOString());
  });
  notify();
}

/** Deletes a word entirely: the lexeme, its senses and every evidence event about it. */
export async function forgetLexeme(id: string) {
  const evidence = await all("evidence");
  await removeAll([{ store: "lexemes", key: id }, ...evidence.filter(event => event.subject === "sense" && event.lexemeId === id).map(event => ({ store: "evidence" as const, key: event.id }))]);
  notify();
}

export async function exportFile(now = new Date()) {
  const [lexemes, evidence] = await Promise.all([all("lexemes"), all("evidence")]);
  return new Blob([JSON.stringify(exportLearner(lexemes, evidence, now), null, 2)], { type: "application/json" });
}

/** Imports an export (this version or a version 1 difficult-word export), merging with what is here. */
export async function importFile(text: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false as const, reason: "The file is not valid JSON." };
  }
  const result = parseLearnerExport(parsed);
  if (!result.ok) return result;
  const merged = await Promise.all(result.lexemes.map(async lexeme => {
    const existing = await get("lexemes", lexeme.id);
    return existing ? mergeLexemes(existing, lexeme) : lexeme;
  }));
  // Evidence events have unique ids: importing the same file twice adds nothing.
  await putAll([
    ...merged.map(lexeme => ({ store: "lexemes" as const, key: lexeme.id, value: lexeme })),
    ...result.evidence.map(event => ({ store: "evidence" as const, key: event.id, value: event })),
  ]);
  notify();
  return { ok: true as const, count: result.lexemes.length, events: result.evidence.length, from: result.from };
}

/** How many words have senses that a semantic assessment could sort, and the request it would send. */
export async function pendingAssessment() {
  return assessmentRequest(await all("lexemes"));
}

/**
 * Asks the server's language model whether provisional senses are one meaning or several, and applies the answer.
 * Explicit and bounded: one request of at most a few words, counted against the spending limits.
 */
export async function assessSenses() {
  const request = await pendingAssessment();
  if (!request) return { ok: true as const, applied: 0, costUsd: 0, mock: false };
  const result = await api.assessSenses(request);
  let applied = 0;
  for (const item of result.lexemes) {
    const asked = request.lexemes.find(entry => entry.lexemeId === item.lexemeId);
    if (!asked) continue;
    await update("lexemes", item.lexemeId, existing => {
      if (!existing) throw new Error("No such word.");
      const next = applyAssessment(existing, asked.senses.map(sense => sense.id), item.groups, result.mock ? "mock" : result.model);
      if (next !== existing) applied++;
      return next;
    });
  }
  notify();
  return { ok: true as const, applied, costUsd: result.costUsd, mock: result.mock };
}

/**
 * Records a retrieval attempt: the sense's card for the tested dimension is rescheduled and a self-assessed review
 * event is appended, in one transaction.
 */
export async function recordReview(item: ReviewItem, rating: Rating, assisted: boolean, details: { activity: string; novelContext: boolean; lessonId?: string; sentenceId?: string; wordId?: string }, now = new Date()) {
  let senseId = item.senseId;
  await update("lexemes", item.lexemeId, existing => {
    if (!existing) throw new Error("No such word.");
    senseId = resolveSense(existing, item.senseId);
    return { ...existing, senses: existing.senses.map(sense => (sense.id === senseId ? { ...sense, reviews: { ...sense.reviews, [item.dimension]: rateCard(sense.reviews[item.dimension], rating, assisted, now) } } : sense)) };
  }, () => {
    const event: WordEvidence = {
      id: crypto.randomUUID(),
      at: now.toISOString(),
      subject: "sense",
      lexemeId: item.lexemeId,
      senseId,
      kind: "review",
      stage: "review",
      dimension: item.dimension,
      rating,
      assisted,
      activity: details.activity,
      novelContext: details.novelContext,
      source: "self-assessed",
      ...(details.lessonId ? { lessonId: details.lessonId } : {}),
      ...(details.sentenceId ? { sentenceId: details.sentenceId } : {}),
      ...(details.wordId ? { wordId: details.wordId } : {}),
    };
    return [{ store: "evidence", key: event.id, value: event }];
  });
  notify();
}

/** Postpones a review to tomorrow without a retrieval attempt. Nothing is recorded as evidence. */
export async function postponeReview(item: ReviewItem, now = new Date()) {
  await update("lexemes", item.lexemeId, existing => {
    if (!existing) throw new Error("No such word.");
    const senseId = resolveSense(existing, item.senseId);
    return { ...existing, senses: existing.senses.map(sense => (sense.id === senseId ? { ...sense, reviews: { ...sense.reviews, [item.dimension]: postponeCard(sense.reviews[item.dimension], now) } } : sense)) };
  });
  notify();
}

/** Kanji review cards, kept apart from word cards (kv "kanji-cards"). */
export async function kanjiCards(): Promise<Record<string, ReviewCard>> {
  return ((await get("kv", "kanji-cards")) as Record<string, ReviewCard> | undefined) ?? {};
}

export async function recordKanjiReview(char: string, rating: Rating, assisted: boolean, now = new Date()) {
  await update("kv", "kanji-cards", existing => {
    const cards = (existing as Record<string, ReviewCard> | undefined) ?? {};
    return { ...cards, [char]: rateCard(cards[char], rating, assisted, now) };
  });
  const event: KanjiEvidence = { id: crypto.randomUUID(), at: now.toISOString(), subject: "kanji", char, kind: "review", rating, source: "self-assessed" };
  await putAll([{ store: "evidence", key: event.id, value: event }]);
  notify();
}

/** Lets other modules (reviews) refresh views after writing. */
export function learnerChanged() {
  notify();
}
