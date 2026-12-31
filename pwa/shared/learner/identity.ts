import { toHiragana } from "../lesson/kana.ts";
import { type Lesson, lessonKind, type Sentence, type Word } from "../lesson/model.ts";
import type { Lexeme, Occurrence, Sense } from "./model.ts";

// Deterministic identity operations on linguistic identity the language model already established. Which dictionary
// form and reading a word has is semantic and comes from the lesson; given those, the lexeme id is a plain function.
// Whether two meanings are the same sense is semantic too: the only decision made here is that literally identical
// contextual meanings are the same sense. Anything else stays a separate provisional sense until assessed.

export const maxOccurrences = 12;

export function lexemeIdentity<T extends Pick<Word, "lemma" | "lemmaReading" | "text" | "reading">>(word: T): Pick<Lexeme, "id" | "basis" | "lemma" | "lemmaReading"> {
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

export function occurrenceFor(lesson: Lesson, sentence: Sentence, word: Word, at: Date): Occurrence {
  return {
    lessonId: lesson.id,
    lessonTitle: lesson.title,
    lessonKind: lessonKind(lesson),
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

export const sameOccurrence = (a: Pick<Occurrence, "lessonId" | "wordId">, b: Pick<Occurrence, "lessonId" | "wordId">) => a.lessonId === b.lessonId && a.wordId === b.wordId;

/** A meaning compared only for literal equality: case, spacing and final punctuation aside. Not a semantic judgment. */
export function glossKey(text: string, language: string) {
  return `${language}:${text.normalize("NFC").trim().toLowerCase().replace(/\s+/gu, " ").replace(/[.。!！?？]+$/u, "")}`;
}

function sameMeaning(sense: Sense, occurrence: Occurrence) {
  const key = glossKey(occurrence.translation, occurrence.language);
  return glossKey(sense.gloss, sense.language) === key || sense.occurrences.some(item => glossKey(item.translation, item.language) === key);
}

/** The sense list with the occurrence added to one sense, newest first, without duplicates. */
function addTo(sense: Sense, occurrence: Occurrence): Sense {
  const seen = sense.occurrences.some(item => sameOccurrence(item, occurrence));
  return {
    ...sense,
    occurrences: [occurrence, ...sense.occurrences.filter(item => !sameOccurrence(item, occurrence))].slice(0, maxOccurrences),
    encounters: seen ? sense.encounters : sense.encounters + 1,
  };
}

/**
 * Records an occurrence of a word: the lexeme it belongs to and the sense it joins. The same occurrence again keeps
 * its sense. A literally identical meaning joins that sense. Any other meaning starts a provisional sense, and the
 * lexeme's single sense becomes provisional too, since the two have not been compared.
 */
export function attachOccurrence(existing: Lexeme | undefined, word: Word, occurrence: Occurrence, makeId: () => string): { lexeme: Lexeme; senseId: string } {
  const identity = lexemeIdentity(word);
  const base: Lexeme = existing ?? {
    ...identity,
    version: 2,
    ...(word.pos ? { pos: word.pos } : {}),
    firstSeenAt: occurrence.at,
    lastSeenAt: occurrence.at,
    senses: [],
  };
  const times = {
    firstSeenAt: occurrence.at < base.firstSeenAt ? occurrence.at : base.firstSeenAt,
    lastSeenAt: occurrence.at > base.lastSeenAt ? occurrence.at : base.lastSeenAt,
    ...(base.pos === undefined && word.pos ? { pos: word.pos } : {}),
  };
  const target = base.senses.find(sense => sense.occurrences.some(item => sameOccurrence(item, occurrence))) ?? base.senses.find(sense => sameMeaning(sense, occurrence));
  if (target) {
    return { lexeme: { ...base, ...times, senses: base.senses.map(sense => (sense.id === target.id ? addTo(sense, occurrence) : sense)) }, senseId: target.id };
  }
  const sense: Sense = {
    id: `${base.id}#${makeId()}`,
    gloss: occurrence.translation,
    language: occurrence.language,
    ...(occurrence.definition ? { definition: occurrence.definition } : {}),
    status: base.senses.length === 0 ? "single" : "provisional",
    createdAt: occurrence.at,
    occurrences: [occurrence],
    encounters: 1,
    marked: false,
    markedAt: null,
    reviews: {},
  };
  const others = base.senses.map(item => (item.status === "single" ? { ...item, status: "provisional" as const } : item));
  return { lexeme: { ...base, ...times, senses: [...others, sense] }, senseId: sense.id };
}

/** Records an occurrence on a known sense (a review word met in review material), whatever its literal gloss. */
export function attachToSense(lexeme: Lexeme, senseId: string, occurrence: Occurrence): Lexeme {
  if (!lexeme.senses.some(sense => sense.id === senseId)) return lexeme;
  return {
    ...lexeme,
    firstSeenAt: occurrence.at < lexeme.firstSeenAt ? occurrence.at : lexeme.firstSeenAt,
    lastSeenAt: occurrence.at > lexeme.lastSeenAt ? occurrence.at : lexeme.lastSeenAt,
    senses: lexeme.senses.map(sense => (sense.id === senseId ? addTo(sense, occurrence) : sense)),
  };
}

/** Puts a sense in the collection, or takes it out (recording when, so earlier observations stop counting). */
export function setMarked(lexeme: Lexeme, senseId: string, marked: boolean, at: string): Lexeme {
  return {
    ...lexeme,
    senses: lexeme.senses.map(sense => {
      if (sense.id !== senseId) return sense;
      const { dismissedAt: _dismissed, ...rest } = sense;
      return marked ? { ...rest, marked, markedAt: sense.marked ? sense.markedAt : at } : { ...rest, marked, markedAt: null, dismissedAt: at };
    }),
  };
}

/** A short random id for senses: unique across devices, so imports never collide. */
export function randomId() {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 12);
}
