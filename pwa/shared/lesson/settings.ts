import type { ContentSource, LearnerLevel, Register } from "./model.ts";

// The learner's lesson settings and the date arithmetic behind news windows. Adapted from the Skybridge plugin's
// src/lesson/request.ts. Everything here is deterministic.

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
  if (source === "topic") return undefined;
  return { from: addDays(date, -6), to: date };
}
