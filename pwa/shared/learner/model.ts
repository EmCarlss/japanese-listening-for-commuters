import type { PartOfSpeech, Segment } from "../lesson/model.ts";

// The learner model: what the learner has met, in which sense, and what the evidence says about how well they know
// it. Kept on the device (IndexedDB); designed so that identities stay stable across lessons, restarts, export and a
// possible future synchronization. See docs/standalone-pwa/learning-model.md.
//
// Identity has three levels:
// - Lexeme: one dictionary word, identified by its dictionary form and that form's reading, as the language model
//   established them (掛ける/かける and 欠ける/かける are two lexemes; 生物/せいぶつ and 生物/なまもの are two). Every
//   inflected or variant surface form of it in any lesson belongs to the same lexeme.
// - Sense: one meaning of a lexeme. Senses are never merged because their lemma and reading match: a new occurrence
//   joins an existing sense only when its contextual meaning is literally the same, or when a semantic assessment
//   (a language model, on the learner's request) says it is the same sense. Until then it is a provisional sense of its
//   own. Over-splitting is the safe error: it costs a redundant review, never a wrong one.
// - Occurrence: one appearance in one sentence, with its own contextual reading, definition and meaning.
//
// Knowledge is tracked per sense along five dimensions, each with its own evidence and its own review history, because
// they need different practice and one does not imply another.

export type Dimension = "listening" | "connected" | "reading" | "pronunciation" | "meaning";
export const dimensions = ["listening", "connected", "reading", "pronunciation", "meaning"] as const satisfies readonly Dimension[];

export type Occurrence = {
  readonly lessonId: string;
  readonly lessonTitle: string;
  /** news: real events. topic: an explanatory text on the learner's subject. practice: generated practice material. */
  readonly lessonKind?: "news" | "topic" | "practice";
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

/** FSRS card fields (ts-fsrs), one per sense and dimension under review. Dates are ISO strings. */
export type ReviewCard = {
  readonly due: string;
  readonly stability: number;
  readonly difficulty: number;
  readonly elapsedDays: number;
  readonly scheduledDays: number;
  readonly learningSteps: number;
  readonly reps: number;
  readonly lapses: number;
  /** 0 new, 1 learning, 2 review, 3 relearning. */
  readonly state: 0 | 1 | 2 | 3;
  readonly lastReview: string | null;
  /** The last outcome, for transparent states. */
  readonly lastRating: Rating | null;
  /** Whether the last review was done with the answer or a hint visible (never counted as unaided recall). */
  readonly lastAssisted: boolean;
};

export type Rating = "again" | "hard" | "good" | "easy";
export const ratings = ["again", "hard", "good", "easy"] as const satisfies readonly Rating[];

export type Sense = {
  /** `<lexeme id>#<random id>`: stable, and unique across devices so that imports never collide. */
  readonly id: string;
  /** The meaning in the support language, from the occurrence that created the sense (or the assessment). */
  readonly gloss: string;
  readonly language: string;
  readonly definition?: readonly Segment[];
  /**
   * single: the lexeme's only sense so far. provisional: not yet compared with the lexeme's other senses.
   * assessed: compared by a semantic assessment and found distinct.
   */
  readonly status: "single" | "provisional" | "assessed";
  /** The model that compared the senses (or "mock"), when assessed. */
  readonly assessedBy?: string;
  readonly createdAt: string;
  /** The most recent distinct occurrences, newest first. */
  readonly occurrences: readonly Occurrence[];
  /** Distinct occurrences met, including those no longer in the list. */
  readonly encounters: number;
  /** In the learner's difficult-word collection: added by revealing the meaning, removable by the learner. */
  readonly marked: boolean;
  readonly markedAt: string | null;
  /**
   * When the learner last removed the sense from the collection. Observations made before it no longer count towards
   * a difficulty: removing a word is the learner saying it is no longer difficult. Review outcomes still count.
   */
  readonly dismissedAt?: string;
  readonly reviews: Readonly<Partial<Record<Dimension, ReviewCard>>>;
};

export type Lexeme = {
  /** `lemma:<lemma>|<reading>`, or `surface:<text>|<reading>` for words of lessons before schema 2. */
  readonly id: string;
  readonly version: 2;
  readonly basis: "lemma" | "surface";
  readonly lemma: string;
  readonly lemmaReading: string;
  readonly pos?: PartOfSpeech;
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
  readonly senses: readonly Sense[];
  /** Senses merged into another by an assessment: old id → surviving id. Evidence keeps its original sense id. */
  readonly aliases?: Readonly<Record<string, string>>;
  /**
   * What version 1 of the collection recorded: totals without dates or individual events. Kept for transparency and
   * never turned into evidence events.
   */
  readonly legacy?: { readonly counts: { readonly pronunciation: number; readonly definition: number; readonly translation: number }; readonly encounters: number };
};

/**
 * Something the learner did with a word. Assistance requests are observations, not verdicts: asking for the reading
 * may mean difficulty, curiosity or checking. Review outcomes are retrieval evidence and weigh more.
 */
export type EvidenceKind =
  | "listen-word-help" // one tap opens written form and Japanese definition during listening
  | "slow-word" // heard the word slowly and continuously
  | "spell" // heard it mora by mora
  | "reveal-written" // showed its written form while listening
  | "reading" // asked for its reading (furigana)
  | "definition" // asked for its simple Japanese definition
  | "translation" // revealed its meaning in the support language
  | "review"; // a retrieval attempt with a self-assessed outcome

export type EvidenceStage = "listen" | "read" | "review";

export type WordEvidence = {
  readonly id: string;
  readonly at: string;
  readonly subject: "sense";
  readonly lexemeId: string;
  readonly senseId: string;
  readonly kind: EvidenceKind;
  readonly stage: EvidenceStage;
  /** For reviews: the dimension tested, the outcome and whether help was visible. */
  readonly dimension?: Dimension;
  readonly rating?: Rating;
  readonly assisted?: boolean;
  /** For reviews: the activity and whether the sentence was new to the learner (transfer). */
  readonly activity?: string;
  readonly novelContext?: boolean;
  /** For reviews: why the word was being checked (review, or calibration:<stratum> for a word not marked difficult). */
  readonly selectedAs?: string;
  /** For a check in a review lesson that also counts for other cards of the sense: the cards it updated. */
  readonly implied?: readonly Dimension[];
  /** observed: behaviour during lessons. self-assessed: the learner's rating after a retrieval attempt. */
  readonly source: "observed" | "self-assessed";
  readonly lessonId?: string;
  readonly sentenceId?: string;
  readonly wordId?: string;
};

/** Repeats and slowing of a whole unit: evidence about the unit, never attributed to any particular word. */
export type UnitEvidence = {
  readonly id: string;
  readonly at: string;
  readonly subject: "unit";
  /** image-shown / image-withheld: whether an illustration accompanied the first listening (see visuals.md). */
  readonly kind: "replay" | "very-slow" | "whole-sentence" | "natural" | "image-shown" | "image-withheld";
  readonly lessonId: string;
  readonly unitId: string;
  readonly mode: "phrase" | "sentence";
  readonly source: "observed";
};

/** Kanji-level evidence, separate from word-level evidence. */
export type KanjiEvidence = {
  readonly assisted?: boolean;
  readonly id: string;
  readonly at: string;
  readonly subject: "kanji";
  readonly char: string;
  readonly kind: "analysis" | "review";
  readonly rating?: Rating;
  readonly lexemeId?: string;
  readonly source: "observed" | "self-assessed";
};

export type Evidence = WordEvidence | UnitEvidence | KanjiEvidence;

/** The surviving sense id for a possibly merged one. */
export function resolveSense(lexeme: Lexeme, senseId: string) {
  let id = senseId;
  for (let guard = 0; guard < 16 && lexeme.aliases?.[id]; guard++) id = lexeme.aliases[id];
  return id;
}
