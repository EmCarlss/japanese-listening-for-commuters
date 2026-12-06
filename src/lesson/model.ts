// Lesson structure and deterministic operations on established lesson content. The linguistic content itself
// (segmentation, readings, romanization, translations and meanings) is authored data, not derived here.

/** Written Japanese text and, when it contains kanji, its contextual reading in hiragana. */
export type Segment = readonly [text: string, reading?: string];

/** Text in each support language, keyed by language code. */
export type Localized = Readonly<Record<string, string>>;

export type Word = {
  readonly id: string;
  readonly kind: "word";
  readonly segments: readonly Segment[];
  readonly romaji: string;
  readonly meaning: Localized;
};

export type Punctuation = {
  readonly id: string;
  readonly kind: "punctuation";
  readonly text: string;
  readonly romaji: string;
};

export type Token = Word | Punctuation;

export type Phrase = {
  readonly id: string;
  readonly tokens: readonly Token[];
  readonly translation: Localized;
};

export type Sentence = {
  readonly id: string;
  readonly phrases: readonly Phrase[];
  readonly translation: Localized;
};

export type Lesson = {
  readonly id: string;
  readonly title: Localized;
  readonly supportLanguages: readonly string[];
  readonly sentences: readonly Sentence[];
};

export function tokenText(token: Token) {
  return token.kind === "word" ? token.segments.map(([text]) => text).join("") : token.text;
}

export function wordReading(word: Word) {
  return word.segments.map(([text, reading]) => reading ?? text).join("");
}

export function phraseText(phrase: Phrase) {
  return phrase.tokens.map(tokenText).join("");
}

export function sentenceText(sentence: Sentence) {
  return sentence.phrases.map(phraseText).join("");
}

export function phraseRomaji(phrase: Phrase) {
  return phrase.tokens.map(token => (token.kind === "word" ? " " : "") + token.romaji).join("").trim();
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

export const speechInstruction =
  "Speak only this Japanese text, with natural Japanese pronunciation, clearly and at a calm pace for a language learner. Do not add an introduction, translation, confirmation or any other words: ";

/** The follow-up message content that asks ChatGPT to speak Japanese text. */
export function speechRequest(text: string) {
  return [{ type: "text" as const, text: speechInstruction + text }];
}
