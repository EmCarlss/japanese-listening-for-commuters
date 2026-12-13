import type { PartOfSpeech } from "../lesson/model.ts";

// Encounters with words that are not requests for help: a word actually heard in completed listening, or actually
// displayed for reading. Kept as one compact aggregate per lexeme, not as an event per encounter, so that years of
// listening stay small (see docs/standalone-pwa/familiarity.md for the storage measurements).
//
// What counts, and what does not:
// - Heard: the word's audio was played through, in a unit the learner listened to. A generated sentence never opened,
//   or audio stopped before the word, is not an encounter.
// - Read: the word was on screen in the reading stage. Being displayed is not proof of reading it; it is recorded as
//   an orthographic encounter, and only once per occurrence.
// - The same occurrence (lesson, sentence, word) counts once per modality however often it is replayed or redisplayed.
// An encounter is weak, passive evidence. It is never a retrieval and never updates a review card.

export type Modality = "auditory" | "orthographic";
export const modalities = ["auditory", "orthographic"] as const satisfies readonly Modality[];

export type ExposureCounts = {
  /** Distinct occurrences encountered. */
  readonly n: number;
  /** Distinct sentences they were in. */
  readonly contexts: number;
  readonly first: string | null;
  readonly last: string | null;
  /** The most recent occurrence keys (sentence hash, word hash), for deduplication. */
  readonly recent: readonly string[];
};

export type Exposure = {
  /** The lexeme id (shared/learner/identity.ts). */
  readonly id: string;
  readonly lemma: string;
  readonly lemmaReading: string;
  readonly pos?: PartOfSpeech;
  /** The latest contextual meaning, to describe the word if it is used for calibration. */
  readonly gloss?: string;
  readonly language?: string;
  readonly heard: ExposureCounts;
  readonly read: ExposureCounts;
};

export const recentKeys = 12;

const emptyCounts: ExposureCounts = { n: 0, contexts: 0, first: null, last: null, recent: [] };

/** A short, stable hash (FNV-1a, 32 bits, base 36) for deduplication keys. Not for security. */
export function shortHash(text: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export type ExposureInput = {
  readonly lexeme: { readonly id: string; readonly lemma: string; readonly lemmaReading: string };
  readonly pos?: PartOfSpeech;
  readonly gloss?: string;
  readonly language?: string;
  readonly lessonId: string;
  readonly sentenceId: string;
  readonly wordId: string;
  readonly modality: Modality;
  readonly at: string;
};

/** The aggregate after one encounter. The same occurrence again changes nothing. */
export function addExposure(existing: Exposure | undefined, input: ExposureInput): Exposure {
  const base: Exposure = existing ?? {
    id: input.lexeme.id,
    lemma: input.lexeme.lemma,
    lemmaReading: input.lexeme.lemmaReading,
    heard: emptyCounts,
    read: emptyCounts,
  };
  const field = input.modality === "auditory" ? "heard" : "read";
  const counts = base[field];
  const sentence = shortHash(`${input.lessonId}|${input.sentenceId}`);
  const key = `${sentence}:${shortHash(input.wordId)}`;
  if (counts.recent.includes(key)) return base;
  const newSentence = !counts.recent.some(item => item.startsWith(`${sentence}:`));
  const next: ExposureCounts = {
    n: counts.n + 1,
    contexts: counts.contexts + (newSentence ? 1 : 0),
    first: counts.first === null || input.at < counts.first ? input.at : counts.first,
    last: counts.last === null || input.at > counts.last ? input.at : counts.last,
    recent: [key, ...counts.recent].slice(0, recentKeys),
  };
  return {
    ...base,
    ...(base.pos === undefined && input.pos ? { pos: input.pos } : {}),
    ...(input.gloss ? { gloss: input.gloss, language: input.language } : {}),
    [field]: next,
  };
}

/** Two aggregates of one lexeme as one, for import: idempotent (the larger count wins), never summed twice. */
export function mergeExposures(a: Exposure, b: Exposure): Exposure {
  const merge = (x: ExposureCounts, y: ExposureCounts): ExposureCounts => ({
    n: Math.max(x.n, y.n),
    contexts: Math.max(x.contexts, y.contexts),
    first: [x.first, y.first].filter((value): value is string => value !== null).sort()[0] ?? null,
    last: [x.last, y.last].filter((value): value is string => value !== null).sort().at(-1) ?? null,
    recent: [...new Set([...x.recent, ...y.recent])].slice(0, recentKeys),
  });
  return { ...a, ...(a.pos ?? b.pos ? { pos: a.pos ?? b.pos } : {}), heard: merge(a.heard, b.heard), read: merge(a.read, b.read) };
}

export function validExposure(value: unknown): value is Exposure {
  const item = value as Exposure | null;
  const counts = (c: unknown) => {
    const x = c as ExposureCounts | null;
    return !!x && typeof x.n === "number" && typeof x.contexts === "number" && Array.isArray(x.recent);
  };
  return !!item && typeof item.id === "string" && /^(lemma|surface):/u.test(item.id) && typeof item.lemma === "string" &&
    typeof item.lemmaReading === "string" && counts(item.heard) && counts(item.read);
}
