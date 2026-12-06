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

export function phraseRomaji(phrase: Phrase) {
  return phrase.tokens
    .map(token => (token.kind === "word" ? " " + token.romaji : token.romaji ?? ""))
    .join("")
    .trim();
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
 * The most recently completed sentence: the current sentence once its last phrase is reached, otherwise the
 * previous sentence, if any.
 */
export function completedSentenceIndex(lesson: Lesson, step: number) {
  const { sentenceIndex, phraseIndex, sentence } = locate(lesson, step);
  if (phraseIndex === sentence.phrases.length - 1) return sentenceIndex;
  return sentenceIndex > 0 ? sentenceIndex - 1 : undefined;
}
