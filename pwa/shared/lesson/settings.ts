import type { NewsLessonInput } from "../news/model.ts";
import type { StoryLessonInput } from "../stories/model.ts";
import type { JlptLevel } from "./levels.ts";
import type { ContentSource, LearnerLevel, PartOfSpeech, Register } from "./model.ts";

// The learner's lesson settings and the date arithmetic behind news windows. Adapted from the Skybridge plugin's
// src/lesson/request.ts. Everything here is deterministic.

/**
 * Personalized practice material. sentences: separate short scenes. story: one coherent short story. listening:
 * spoken-style sentences for listening. reading: written style for reading and kanji. mixed: a short text mixing both.
 */
export type PracticeKind = "sentences" | "story" | "listening" | "reading" | "mixed";
export const practiceKinds = ["story", "sentences", "listening", "reading", "mixed"] as const satisfies readonly PracticeKind[];

/** A review word for practice material: one sense of one lexeme, chosen on the device (shared/learner/targets.ts). */
export type PracticeTarget = {
  /** The sense id. */
  readonly id: string;
  readonly lemma: string;
  readonly lemmaReading: string;
  /** The meaning to practise, in the support language. */
  readonly gloss: string;
  /** Its simple Japanese definition, plain text. */
  readonly definition?: string;
  readonly pos?: PartOfSpeech;
  /** Sentences the learner already met it in (at most two), so the new text can use another context. */
  readonly seenIn: readonly string[];
  /** Why it was chosen, as codes (due:listening, possible:meaning, few-contexts, calibration:familiar, …). */
  readonly reasons: readonly string[];
  /** high: repeatedly failed, so it needs a short, clear sentence with supportive context rather than a demanding one. */
  readonly support?: "high";
};

/** How review material is written: one coherent short story, or separate varied sentences. */
export type PracticeStyle = "story" | "sentences";
/** What review material practises: understanding by ear, reading, or both. */
export type PracticeFocus = "balanced" | "listening" | "reading";

/**
 * A compact profile of the learner for one generation, chosen on the device: words the learner very probably knows
 * (to build the surrounding language from) and known difficulties that are not review words (to use sparingly).
 * Never the vocabulary database or any history.
 */
export type LearnerProfile = { readonly familiar: readonly string[]; readonly avoid: readonly string[] };

/**
 * A request to revise review material whose words turned out less familiar than intended: the sentences of the
 * earlier version and the words to replace with more familiar ones. At most one revision per review.
 */
export type PracticeRevision = {
  readonly sentences: readonly string[];
  readonly replace: readonly { readonly lemma: string; readonly reading: string }[];
};

export type PracticeSettings = {
  readonly kind: PracticeKind;
  readonly targets: readonly PracticeTarget[];
  readonly style?: PracticeStyle;
  readonly focus?: PracticeFocus;
  readonly profile?: LearnerProfile;
  readonly revise?: PracticeRevision;
};

export const practiceLimits = { maxTargets: 20, maxText: 200, maxReasons: 12, maxProfile: 80, maxAvoid: 24, maxReplace: 12 } as const;

export type LessonSettings = {
  readonly source: ContentSource;
  /** The learner's own topic, required when the source is "topic". */
  readonly topic?: string;
  readonly sentenceCount: number;
  /** BCP 47 code of the support language. */
  readonly supportLanguage: string;
  readonly register: Register;
  /**
   * The level the simple Japanese definitions are written for. Optional so that a client from before schema 2 can
   * still create lessons; the server then uses defaultLearnerLevel.
   */
  readonly learnerLevel?: LearnerLevel;
  /** The learner's local date when the lesson was requested, YYYY-MM-DD. */
  readonly date: string;
  /** Required when the source is "practice": the kind of material and its review words. */
  readonly practice?: PracticeSettings;
  /**
   * Linguistic level of the lesson's Japanese (vocabulary, grammar, sentence length, density), named after the JLPT
   * levels as approximate references. Absent from older clients: the register then decides, as before.
   */
  readonly level?: JlptLevel;
  /** Whether the level was set by the learner or estimated by the app (adaptive). Recorded for traceability. */
  readonly levelChoice?: "manual" | "adaptive";
  /** Required when the source is "news": the catalogue event, with the signed reports the lesson is written from. */
  readonly news?: NewsLessonInput;
  /** Required when the source is "story": the chosen proposal, the target and the learner's vocabulary profile. */
  readonly story?: StoryLessonInput;
};

export const sentenceCounts = { min: 1, max: 20, default: 10 } as const;
export const defaultLearnerLevel: LearnerLevel = "intermediate";
export const topicMaxLength = 200;

const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/u;

/** The date as YYYY-MM-DD in the device's own time zone. */
export function localDate(now: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Whether the text is a real calendar date written as YYYY-MM-DD. */
export function isDate(text: string) {
  const match = datePattern.exec(text);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === text;
}

export function addDays(date: string, days: number) {
  const time = Date.parse(date + "T00:00:00Z") + days * 86_400_000;
  return new Date(time).toISOString().slice(0, 10);
}

/** Days from one YYYY-MM-DD date to another. */
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000);
}

/**
 * The publication window the learner asked for: today, or the last seven days including today for the weekly,
 * Japan and science sources. Topic lessons have no window.
 */
export function newsWindow(source: ContentSource, date: string) {
  if (source === "today") return { from: date, to: date };
  // Catalogue news was verified when the catalogue was refreshed; its own search window applied then.
  if (source === "topic" || source === "practice" || source === "news" || source === "story") return undefined;
  return { from: addDays(date, -6), to: date };
}
