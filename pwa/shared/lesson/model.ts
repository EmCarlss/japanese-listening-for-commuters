// Lesson structure and deterministic operations on established lesson content. Adapted from the Skybridge plugin's
// src/lesson/model.ts. The linguistic content (Japanese text, segmentation, readings, romanization, translations and
// meanings) comes from the language model. The server validates it and assigns identities. Nothing linguistic is
// derived here.

/** Written Japanese text and, when it needs one, its contextual reading in hiragana. */
export type Segment = readonly [text: string, reading?: string];

export type Word = {
  readonly id: string;
  readonly kind: "word";
  readonly text: string;
  /** Hiragana reading of the whole word. Absent when the word is written only in kana. */
  readonly reading?: string;
  /** The written form split so that each reading sits over the characters it belongs to. */
  readonly segments: readonly Segment[];
  readonly romaji: string;
  /** Contextual meaning in the lesson's support language. */
  readonly meaning: string;
};

export type Punctuation = {
  readonly id: string;
  readonly kind: "punctuation";
  readonly text: string;
  readonly romaji?: string;
};

export type Token = Word | Punctuation;

export type Phrase = {
  readonly id: string;
  readonly text: string;
  readonly translation: string;
  readonly tokens: readonly Token[];
};

export type Sentence = {
  readonly id: string;
  readonly text: string;
  readonly translation: string;
  readonly phrases: readonly Phrase[];
};

export type Source = {
  readonly title: string;
  readonly publisher: string;
  readonly url: string;
  /** Publication date of the report, YYYY-MM-DD. */
  readonly published: string;
  /** Date of the reported event when it differs from the publication date, YYYY-MM-DD. */
  readonly eventDate?: string;
};

/**
 * What the lesson is about. today and week are general news; japan and science are news from the last seven days
 * with that focus; topic is the learner's own subject, written without a web search.
 */
export type ContentSource = "today" | "week" | "japan" | "science" | "topic";
export const contentSources = ["week", "today", "japan", "science", "topic"] as const satisfies readonly ContentSource[];
export const newsSources = ["today", "week", "japan", "science"] as const satisfies readonly ContentSource[];

/**
 * Linguistic register. natural is the default: sophisticated, natural Japanese without simplifying the ideas.
 * gentler uses more common vocabulary and shorter sentences, only when the learner asks for it.
 */
export type Register = "natural" | "gentler";
export const registers = ["natural", "gentler"] as const satisfies readonly Register[];

/** How a lesson was produced, kept with it for traceability. */
export type LessonProvenance = {
  readonly generator: string;
  readonly promptVersion: string;
  readonly researchModel?: string;
  readonly lessonModel?: string;
  readonly repaired: boolean;
};

export type Lesson = {
  /** Stable identity of the lesson, a UUID. */
  readonly id: string;
  readonly title: string;
  readonly topic: string;
  /** BCP 47 code of the support language used by every translation and meaning in the lesson. */
  readonly supportLanguage: string;
  readonly source: ContentSource;
  readonly register: Register;
  /** The learner's local date when the lesson was requested, YYYY-MM-DD. */
  readonly date: string;
  /** ISO timestamp of creation. */
  readonly createdAt: string;
  readonly sources: readonly Source[];
  readonly sentences: readonly Sentence[];
  readonly provenance: LessonProvenance;
};

/** The globally unique identity of a lesson unit: the lesson id with the unit's id within the lesson. */
export function unitKey(lesson: Pick<Lesson, "id">, unitId: string) {
  return `${lesson.id}/${unitId}`;
}

export function wordReading(word: Word) {
  return word.reading ?? word.text;
}

/**
 * The pronunciation guide shown above a word the learner taps: none, its hiragana reading or its romaji. Only one is
 * active at a time.
 */
export type ReadingAid = "none" | "furigana" | "romaji";
export const readingAids = ["none", "furigana", "romaji"] as const satisfies readonly ReadingAid[];

/**
 * How much of the Japanese text is visible: none (pure listening), revealed word by word as it is spoken,
 * highlighted as it is spoken, or all of it.
 */
export type TextDisplay = "hidden" | "progressive" | "highlight" | "full";
export const textDisplays = ["hidden", "progressive", "highlight", "full"] as const satisfies readonly TextDisplay[];

/** Number of phrase positions in the lesson. Positions are numbered from 0 in lesson order. */
export function stepCount(lesson: Pick<Lesson, "sentences">) {
  return lesson.sentences.reduce((count, sentence) => count + sentence.phrases.length, 0);
}

export function locate(lesson: Pick<Lesson, "sentences">, step: number) {
  if (!Number.isInteger(step) || step < 0) throw new RangeError(`Step ${step} is outside the lesson.`);
  let remaining = step;
  for (const [sentenceIndex, sentence] of lesson.sentences.entries()) {
    if (remaining < sentence.phrases.length) {
      return { sentenceIndex, phraseIndex: remaining, sentence, phrase: sentence.phrases[remaining] };
    }
    remaining -= sentence.phrases.length;
  }
  throw new RangeError(`Step ${step} is outside the lesson.`);
}

/**
 * The unit the learner listens to at each step: one phrase, or one complete sentence. Both modes share one lesson
 * position, the phrase step. In sentence mode the current sentence is the one that contains that phrase.
 */
export type ListeningMode = "phrase" | "sentence";
export const listeningModes = ["phrase", "sentence"] as const satisfies readonly ListeningMode[];

/** The step of a sentence's first phrase. */
export function sentenceStart(lesson: Pick<Lesson, "sentences">, sentenceIndex: number) {
  if (!Number.isInteger(sentenceIndex) || sentenceIndex < 0 || sentenceIndex >= lesson.sentences.length) {
    throw new RangeError(`Sentence ${sentenceIndex} is outside the lesson.`);
  }
  return lesson.sentences.slice(0, sentenceIndex).reduce((count, sentence) => count + sentence.phrases.length, 0);
}

/**
 * The step after moving one unit forward (1) or back (-1), or undefined at the lesson boundary. In phrase mode the
 * unit is a phrase. In sentence mode it is a sentence, and the new step is that sentence's first phrase, so that
 * returning to phrase mode starts there. Changing the mode itself never changes the step.
 */
export function adjacentStep(lesson: Pick<Lesson, "sentences">, step: number, mode: ListeningMode, direction: 1 | -1) {
  const { sentenceIndex } = locate(lesson, step);
  if (mode === "phrase") {
    const target = step + direction;
    return target >= 0 && target < stepCount(lesson) ? target : undefined;
  }
  const target = sentenceIndex + direction;
  return target >= 0 && target < lesson.sentences.length ? sentenceStart(lesson, target) : undefined;
}

/** A step clamped into the lesson, for restoring a saved position after the lesson may have changed shape. */
export function clampStep(lesson: Pick<Lesson, "sentences">, step: unknown) {
  const count = stepCount(lesson);
  if (typeof step !== "number" || !Number.isInteger(step) || step < 0) return 0;
  return Math.min(step, count - 1);
}

/** The tokens of the unit the learner hears at a step: one phrase, or the whole sentence. */
export function unitTokens(lesson: Pick<Lesson, "sentences">, step: number, mode: ListeningMode): readonly Token[] {
  const { sentence, phrase } = locate(lesson, step);
  return mode === "phrase" ? phrase.tokens : sentence.phrases.flatMap(item => item.tokens);
}

/** A structural check of a lesson read back from local storage. Content was validated when it was created. */
export function isLesson(value: unknown): value is Lesson {
  const lesson = value as Lesson | undefined;
  return typeof lesson?.id === "string" && typeof lesson.title === "string" && Array.isArray(lesson.sentences) &&
    lesson.sentences.length > 0 &&
    lesson.sentences.every(sentence =>
      typeof sentence?.text === "string" && Array.isArray(sentence.phrases) && sentence.phrases.length > 0 &&
      sentence.phrases.every((phrase: Phrase) => Array.isArray(phrase?.tokens) && phrase.tokens.length > 0)
    );
}
