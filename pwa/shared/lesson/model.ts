// Lesson structure and deterministic operations on established lesson content. Adapted from the Skybridge plugin's
// src/lesson/model.ts. The linguistic content (Japanese text, segmentation, readings, romanization, translations and
// meanings) comes from the language model. The server validates it and assigns identities. Nothing linguistic is
// derived here.

/** Written Japanese text and, when it needs one, its contextual reading in hiragana. */
export type Segment = readonly [text: string, reading?: string];

/** Part of speech in context, from the language model. Stored for vocabulary and future review; not used to judge. */
export type PartOfSpeech =
  | "noun" | "proper-noun" | "pronoun" | "verb" | "i-adjective" | "na-adjective" | "adverb" | "particle"
  | "auxiliary" | "conjunction" | "prenominal" | "interjection" | "counter" | "prefix" | "suffix" | "expression" | "other";
export const partsOfSpeech = [
  "noun", "proper-noun", "pronoun", "verb", "i-adjective", "na-adjective", "adverb", "particle", "auxiliary",
  "conjunction", "prenominal", "interjection", "counter", "prefix", "suffix", "expression", "other",
] as const satisfies readonly PartOfSpeech[];

export type Word = {
  readonly id: string;
  readonly kind: "word";
  readonly text: string;
  /** Hiragana reading of the whole word. Absent when the word is written only in kana. */
  readonly reading?: string;
  /** The written form split so that each reading sits over the characters it belongs to. */
  readonly segments: readonly Segment[];
  readonly romaji: string;
  /** Contextual meaning in the lesson's support language. Shown only on the learner's explicit second request. */
  readonly meaning: string;
  // Learning aids added in lesson schema 2. Absent in older lessons, and absent for a word whose generated aid failed
  // validation: the app never invents them.
  /** Dictionary form in its standard written form, with the kanji that identify the meaning. */
  readonly lemma?: string;
  /** Hiragana reading of the dictionary form. With the lemma, the word's lexical identity. */
  readonly lemmaReading?: string;
  /** Contextual pronunciation in katakana, with ー for long vowels as spoken (は as ワ). Source of mora segmentation. */
  readonly pronunciation?: string;
  /** A short, simple Japanese definition of the word in this sentence, with readings for its kanji. */
  readonly definition?: readonly Segment[];
  /** Kana-only rendering of the established annotated definition; optional in older lessons. */
  readonly definitionKana?: string;
  readonly pos?: PartOfSpeech;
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
  /** Mini-stories: who speaks this sentence (in Japanese, as in the story); absent for narration. Shown, never spoken. */
  readonly speaker?: string;
};

export type Source = {
  readonly title: string;
  readonly publisher: string;
  readonly url: string;
  /**
   * Publication date of the report, YYYY-MM-DD. In lessons written from the news catalogue it is empty when no
   * publication date could be established for that source: it is never filled in with another date.
   */
  readonly published: string;
  /** Date of the reported event when it differs from the publication date, YYYY-MM-DD. */
  readonly eventDate?: string;
};

/**
 * What the lesson is about. today and week are general news; japan and science are news from the last seven days
 * with that focus; topic is the learner's own subject, written without a web search; practice is invented material
 * written around the learner's review words, never presented as news; news is one event the learner chose in the
 * news catalogue, written from the reports verified when the catalogue was refreshed (no new search); story is a
 * mini-story the learner chose among proposals, written for their level and vocabulary: fiction, never news.
 */
export type ContentSource = "today" | "week" | "japan" | "science" | "topic" | "practice" | "news" | "story";
/** The sources offered as lesson types; practice material is offered separately, with its review words. */
export const contentSources = ["week", "today", "japan", "science", "topic"] as const satisfies readonly ContentSource[];
export const allContentSources = [...contentSources, "practice", "news", "story"] as const satisfies readonly ContentSource[];
/** News researched when the lesson is requested. */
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
  /** Learning aids left out because they still failed validation after repair. Absent or 0 when none. */
  readonly omittedAids?: number;
};

/**
 * How simple the Japanese definitions are: written for a learner below the level of the lesson text itself. The
 * lesson's own Japanese is never simplified by this setting.
 */
export type LearnerLevel = "beginner" | "intermediate" | "advanced";
export const learnerLevels = ["beginner", "intermediate", "advanced"] as const satisfies readonly LearnerLevel[];

/** Current lesson schema. 1: text, readings, romaji, meanings and translations. 2: adds the learning aids on Word. */
export const lessonSchemaVersion = 2;

/** How practice material covered its review words, verified after generation. */
export type PracticeReport = {
  readonly kind: import("./settings.ts").PracticeKind;
  readonly targets: readonly { readonly id: string; readonly lemma: string; readonly lemmaReading: string; readonly gloss: string }[];
  /** Targets used in their intended sense, with the tokens that use them. */
  readonly included: readonly { readonly id: string; readonly tokenIds: readonly string[] }[];
  /** Targets whose dictionary form appears, but not in the intended sense. */
  readonly wrongSense: readonly string[];
  /** Targets that do not appear. */
  readonly missed: readonly string[];
  /** included / targets. */
  readonly coverage: number;
  /** model: a language model checked each use's sense. lemma-only: only dictionary forms were matched (the mock). */
  readonly verification: "model" | "lemma-only";
  /** Deterministic proxies for difficulty: not a level. */
  readonly difficulty: { readonly meanCharacters: number; readonly kanjiRatio: number; readonly targetDensity: number };
};

export type Lesson = {
  /** Stable identity of the lesson, a UUID. */
  readonly id: string;
  /** Absent in lessons created before schema 2. */
  readonly schemaVersion?: number;
  readonly title: string;
  readonly topic: string;
  /** BCP 47 code of the support language used by every translation and meaning in the lesson. */
  readonly supportLanguage: string;
  readonly source: ContentSource;
  readonly register: Register;
  /** The level the Japanese definitions were written for. Absent before schema 2. */
  readonly learnerLevel?: LearnerLevel;
  /** The learner's local date when the lesson was requested, YYYY-MM-DD. */
  readonly date: string;
  /** ISO timestamp of creation. */
  readonly createdAt: string;
  readonly sources: readonly Source[];
  readonly sentences: readonly Sentence[];
  readonly provenance: LessonProvenance;
  /** Practice material only: its review words and how they were covered. */
  readonly practice?: PracticeReport;
  /** The linguistic level the lesson was written at, and whether the learner chose it or the app estimated it. */
  readonly level?: import("./levels.ts").JlptLevel;
  readonly levelChoice?: "manual" | "adaptive";
  /**
   * Review lessons only, added on the device when the lesson is saved: which learner senses the review words are,
   * why they were chosen, and the lesson's expected familiarity for this learner. Never sent to the server.
   */
  readonly review?: import("../learner/plan.ts").ReviewPlan;
  /**
   * Lessons made from a catalogue entry (news; mini-stories later), added on the device when the lesson is saved: the
   * entry it belongs to. The only link between catalogue and lesson; see shared/catalog/state.ts.
   */
  readonly origin?: import("../catalog/state.ts").LessonOrigin;
  /** Mini-stories: the indexes of the sentences the writer marked as essential to the plot (besides first and last). */
  readonly keySentences?: readonly number[];
  /** Mini-stories, added on the device: the specification, the target, the profile summary and the diagnostics. */
  readonly story?: import("../stories/plan.ts").StoryPlan;
};

/**
 * What kind of text a lesson is: news about real events (researched and sourced), an explanatory text on the learner's
 * own topic, or practice material written for review (fiction or exercises, never presented as fact).
 */
export function lessonKind(lesson: Pick<Lesson, "source">): "news" | "topic" | "practice" {
  if ((newsSources as readonly string[]).includes(lesson.source) || lesson.source === "news") return "news";
  // A mini-story is invented material like practice: never news.
  return lesson.source === "topic" ? "topic" : "practice";
}

/** The globally unique identity of a lesson unit: the lesson id with the unit's id within the lesson. */
export function unitKey(lesson: Pick<Lesson, "id">, unitId: string) {
  return `${lesson.id}/${unitId}`;
}

export function wordReading(word: Word) {
  return word.reading ?? word.text;
}

/** Whether a word carries the Japanese-first learning aids of schema 2. */
export function hasJapaneseAids(word: Word) {
  return word.definition !== undefined;
}

/**
 * The reading guide that appears directly above a word on the learner's first request: its hiragana reading
 * (furigana, the default) or, as an optional preference, its romaji. Never both.
 */
export type ReadingGuide = "furigana" | "romaji";
export const readingGuides = ["furigana", "romaji"] as const satisfies readonly ReadingGuide[];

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
