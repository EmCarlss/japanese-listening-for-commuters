// Lesson structure and deterministic operations on established lesson content. The linguistic content (Japanese
// text, segmentation, readings, romanization, translations and meanings) comes from the language model. The server
// validates it and assigns identities. Nothing linguistic is derived here.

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
  /** Publication date, YYYY-MM-DD. */
  readonly published: string;
};

export type ContentSource = "today" | "week" | "topic";

export type Lesson = {
  readonly title: string;
  readonly topic: string;
  /** BCP 47 code of the support language used by every translation and meaning in the lesson. */
  readonly supportLanguage: string;
  readonly source: ContentSource;
  /** The learner's local date when the lesson was requested, YYYY-MM-DD. */
  readonly date: string;
  readonly sources: readonly Source[];
  readonly sentences: readonly Sentence[];
};

export function wordReading(word: Word) {
  return word.reading ?? word.text;
}

function romaji(tokens: readonly Token[]) {
  return tokens
    .map(token => (token.kind === "word" ? " " + token.romaji : token.romaji ?? ""))
    .join("")
    .trim();
}

export function phraseRomaji(phrase: Phrase) {
  return romaji(phrase.tokens);
}

export function sentenceRomaji(sentence: Sentence) {
  return romaji(sentence.phrases.flatMap(phrase => phrase.tokens));
}

/** Number of phrase positions in the lesson. Positions are numbered from 0 in lesson order. */
export function stepCount(lesson: Lesson) {
  return lesson.sentences.reduce((count, sentence) => count + sentence.phrases.length, 0);
}

export function locate(lesson: Lesson, step: number) {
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
export function sentenceStart(lesson: Lesson, sentenceIndex: number) {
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
export function adjacentStep(lesson: Lesson, step: number, mode: ListeningMode, direction: 1 | -1) {
  const { sentenceIndex } = locate(lesson, step);
  if (mode === "phrase") {
    const target = step + direction;
    return target >= 0 && target < stepCount(lesson) ? target : undefined;
  }
  const target = sentenceIndex + direction;
  return target >= 0 && target < lesson.sentences.length ? sentenceStart(lesson, target) : undefined;
}

/**
 * The most recently completed sentence: the current sentence once its last phrase is reached, otherwise the
 * previous sentence, if any.
 */
export function completedSentenceIndex(lesson: Lesson, step: number) {
  const { sentenceIndex, phraseIndex, sentence } = locate(lesson, step);
  if (phraseIndex === sentence.phrases.length - 1) return sentenceIndex;
  return sentenceIndex > 0 ? sentenceIndex - 1 : undefined;
}
