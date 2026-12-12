import { toHiragana } from "./lesson/kana.ts";
import type { Lesson, PartOfSpeech, Segment, Sentence, Word } from "./lesson/model.ts";

// The learner's vocabulary: words they interacted with, and the subset they found difficult. Kept on the device.
//
// Identity. Deciding that two occurrences are the same lexical item is semantic, so it rests on what the language
// model established for each occurrence: the dictionary form in its standard spelling (with the kanji that identify
// the meaning, so かける as 掛ける and 欠ける stay apart) and the reading of that form (今日 as きょう and こんにち stay
// apart). Once those are known, the identifier is deterministic: the same lemma and lemma reading in any lesson, in
// any inflected surface form, is one item. Each occurrence keeps its own context (sentence, contextual reading,
// definition and translation), so different senses of one lexical item are recorded side by side, never merged into
// one meaning. Words from lessons older than schema 2 have no lemma; they are identified by surface form and
// reading, marked as such, and never merged with lemma-based items.
//
// Difficulty. Only the deliberate request for a word's meaning in the support language marks it difficult. Hearing
// it slowly or reading its Japanese definition are recorded as signals and leave it out of the collection.

export type VocabularyEvent = "pronunciation" | "definition" | "translation";

export type VocabularyContext = {
  readonly lessonId: string;
  readonly lessonTitle: string;
  readonly sentenceId: string;
  readonly wordId: string;
  readonly surface: string;
  /** Character offset of this occurrence in the sentence, so a repeated word marks the right one. */
  readonly offset: number;
  readonly reading?: string;
  readonly pronunciation?: string;
  readonly definition?: readonly Segment[];
  /** Contextual meaning in the support language, as generated with the lesson. */
  readonly translation: string;
  readonly language: string;
  readonly sentence: string;
  readonly sentenceTranslation: string;
  readonly at: string;
};

/**
 * Review state for a future spaced-repetition scheduler. Field names follow the FSRS card model (state, due,
 * stability, difficulty, reps, lapses, last review) so that an established scheduler can adopt it; nothing schedules
 * reviews yet.
 */
export type ReviewState = {
  readonly scheduler: null;
  readonly state: "new";
  readonly due: string | null;
  readonly stability: number | null;
  readonly difficulty: number | null;
  readonly reps: number;
  readonly lapses: number;
  readonly lastReview: string | null;
};

export type VocabularyItem = {
  /** Stable identifier derived from the lexical identity. */
  readonly id: string;
  readonly version: 1;
  /** lemma: identified by dictionary form and its reading. surface: an older lesson's surface form and reading. */
  readonly basis: "lemma" | "surface";
  readonly lemma: string;
  readonly lemmaReading: string;
  readonly pos?: PartOfSpeech;
  /** In the difficult-word collection. */
  readonly difficult: boolean;
  /** When the word last entered the collection. */
  readonly markedAt: string | null;
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
  /** Distinct occurrences (lesson and word) the learner interacted with. */
  readonly encounters: number;
  readonly counts: { readonly pronunciation: number; readonly definition: number; readonly translation: number };
  /** The most recent distinct occurrences, newest first. */
  readonly contexts: readonly VocabularyContext[];
  readonly review: ReviewState;
};

export const maxContexts = 12;

const newReview = (): ReviewState => ({ scheduler: null, state: "new", due: null, stability: null, difficulty: null, reps: 0, lapses: 0, lastReview: null });

/** The lexical identity of a word occurrence, or of an older lesson's word by its surface form. */
export function vocabularyIdentity(word: Word): Pick<VocabularyItem, "id" | "basis" | "lemma" | "lemmaReading"> {
  if (word.lemma && word.lemmaReading) {
    const lemma = word.lemma.normalize("NFC");
    const lemmaReading = toHiragana(word.lemmaReading.normalize("NFC"));
    return { id: `lemma:${lemma}|${lemmaReading}`, basis: "lemma", lemma, lemmaReading };
  }
  const lemma = word.text.normalize("NFC");
  const lemmaReading = toHiragana((word.reading ?? word.text).normalize("NFC"));
  return { id: `surface:${lemma}|${lemmaReading}`, basis: "surface", lemma, lemmaReading };
}

/** Character offset of a token in its sentence, from the established token order. */
export function tokenOffset(sentence: Sentence, tokenId: string) {
  let offset = 0;
  for (const phrase of sentence.phrases) {
    for (const token of phrase.tokens) {
      if (token.id === tokenId) return offset;
      offset += Array.from(token.text).length;
    }
  }
  return -1;
}

export function contextFor(lesson: Lesson, sentence: Sentence, word: Word, at: Date): VocabularyContext {
  return {
    lessonId: lesson.id,
    lessonTitle: lesson.title,
    sentenceId: sentence.id,
    wordId: word.id,
    surface: word.text,
    offset: tokenOffset(sentence, word.id),
    ...(word.reading ? { reading: word.reading } : {}),
    ...(word.pronunciation ? { pronunciation: word.pronunciation } : {}),
    ...(word.definition ? { definition: word.definition } : {}),
    translation: word.meaning,
    language: lesson.supportLanguage,
    sentence: sentence.text,
    sentenceTranslation: sentence.translation,
    at: at.toISOString(),
  };
}

const sameOccurrence = (a: VocabularyContext, b: VocabularyContext) => a.lessonId === b.lessonId && a.wordId === b.wordId;

/** The item after an interaction. Repeated interactions with one occurrence add no encounter and no context. */
export function recordInteraction(existing: VocabularyItem | undefined, word: Word, event: VocabularyEvent, context: VocabularyContext): VocabularyItem {
  const identity = vocabularyIdentity(word);
  const base: VocabularyItem = existing ?? {
    ...identity,
    version: 1,
    ...(word.pos ? { pos: word.pos } : {}),
    difficult: false,
    markedAt: null,
    firstSeenAt: context.at,
    lastSeenAt: context.at,
    encounters: 0,
    counts: { pronunciation: 0, definition: 0, translation: 0 },
    contexts: [],
    review: newReview(),
  };
  const seen = base.contexts.some(item => sameOccurrence(item, context));
  const contexts = [context, ...base.contexts.filter(item => !sameOccurrence(item, context))].slice(0, maxContexts);
  const difficult = base.difficult || event === "translation";
  return {
    ...base,
    ...(base.pos === undefined && word.pos ? { pos: word.pos } : {}),
    difficult,
    markedAt: event === "translation" && !base.difficult ? context.at : base.markedAt,
    lastSeenAt: context.at > base.lastSeenAt ? context.at : base.lastSeenAt,
    firstSeenAt: context.at < base.firstSeenAt ? context.at : base.firstSeenAt,
    // A remembered occurrence that fell out of the context list still counted once; a new one counts now.
    encounters: seen ? base.encounters : base.encounters + 1,
    counts: { ...base.counts, [event]: base.counts[event] + 1 },
    contexts,
  };
}

/** Removes an item from the difficult-word collection, keeping its interaction history as signals. */
export function unmark(item: VocabularyItem): VocabularyItem {
  return { ...item, difficult: false, markedAt: null };
}

/**
 * Combines two records of the same item, for import. Idempotent and order-independent: importing the same file
 * twice changes nothing, so counts take the larger value rather than the sum.
 */
export function mergeItems(a: VocabularyItem, b: VocabularyItem): VocabularyItem {
  if (a.id !== b.id) throw new Error("Only records of the same item can be merged.");
  const contexts = [...a.contexts, ...b.contexts]
    .filter((item, index, all) => all.findIndex(other => sameOccurrence(other, item)) === index)
    .sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0))
    .slice(0, maxContexts);
  const marks = [a.markedAt, b.markedAt].filter((value): value is string => value !== null).sort();
  return {
    ...a,
    ...(a.pos ?? b.pos ? { pos: a.pos ?? b.pos } : {}),
    difficult: a.difficult || b.difficult,
    markedAt: a.difficult || b.difficult ? marks.at(-1) ?? null : null,
    firstSeenAt: a.firstSeenAt < b.firstSeenAt ? a.firstSeenAt : b.firstSeenAt,
    lastSeenAt: a.lastSeenAt > b.lastSeenAt ? a.lastSeenAt : b.lastSeenAt,
    encounters: Math.max(a.encounters, b.encounters, contexts.length),
    counts: {
      pronunciation: Math.max(a.counts.pronunciation, b.counts.pronunciation),
      definition: Math.max(a.counts.definition, b.counts.definition),
      translation: Math.max(a.counts.translation, b.counts.translation),
    },
    contexts,
    review: a.review.reps >= b.review.reps ? a.review : b.review,
  };
}

export type VocabularyExport = { readonly format: "japanese-listening-vocabulary"; readonly version: 1; readonly exportedAt: string; readonly items: readonly VocabularyItem[] };

export function exportVocabulary(items: readonly VocabularyItem[], now: Date): VocabularyExport {
  return { format: "japanese-listening-vocabulary", version: 1, exportedAt: now.toISOString(), items };
}

/** Reads an export, keeping only structurally valid items. */
export function parseVocabularyExport(value: unknown): { ok: true; items: VocabularyItem[] } | { ok: false; reason: string } {
  const data = value as Partial<VocabularyExport> | null;
  if (!data || data.format !== "japanese-listening-vocabulary" || data.version !== 1 || !Array.isArray(data.items)) {
    return { ok: false, reason: "This is not a Japanese Listening vocabulary export." };
  }
  const items = data.items.filter((item): item is VocabularyItem =>
    !!item && typeof item.id === "string" && /^(lemma|surface):/u.test(item.id) && typeof item.lemma === "string" &&
    typeof item.lemmaReading === "string" && typeof item.difficult === "boolean" && Array.isArray(item.contexts) &&
    typeof item.counts?.translation === "number" && typeof item.firstSeenAt === "string" && typeof item.lastSeenAt === "string"
  ).map(item => ({ ...item, review: item.review ?? newReview() }));
  return { ok: true, items };
}
