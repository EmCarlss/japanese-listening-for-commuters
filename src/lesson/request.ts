import type { ContentSource } from "./model.ts";

// The learner's lesson settings and the message that asks ChatGPT to write the lesson. ChatGPT does the semantic
// work (news selection, summarization and the Japanese text). This module only formats the request.

export type LessonSettings = {
  readonly source: ContentSource;
  /** The learner's own topic, required when the source is "topic". */
  readonly topic?: string;
  readonly sentenceCount: number;
  /** BCP 47 code of the support language. */
  readonly supportLanguage: string;
  /** The learner's local date when the lesson was requested, YYYY-MM-DD. */
  readonly date: string;
};

export const contentSources = ["today", "week", "topic"] as const satisfies readonly ContentSource[];
export const sentenceCounts = { min: 1, max: 20, default: 10 } as const;
export const topicMaxLength = 200;
export const lessonTool = "show_listening_lesson";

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
 * The publication window the learner asked for: today, or the last seven days including today. Topic lessons have
 * no window.
 */
export function newsWindow(source: ContentSource, date: string) {
  if (source === "today") return { from: date, to: date };
  if (source === "week") return { from: addDays(date, -6), to: date };
  return undefined;
}

function englishName(code: string) {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The settings exactly as the lesson tool expects them, without an empty topic. */
export function toolSettings(settings: LessonSettings): LessonSettings {
  const { source, sentenceCount, supportLanguage, date } = settings;
  return source === "topic"
    ? { source, topic: settings.topic?.trim(), sentenceCount, supportLanguage, date }
    : { source, sentenceCount, supportLanguage, date };
}

/** The follow-up message that asks ChatGPT to write the lesson and pass it to the lesson tool. */
export function generationRequest(settings: LessonSettings) {
  const window = newsWindow(settings.source, settings.date);
  const content = settings.source === "topic"
    ? `the learner's topic ${JSON.stringify(settings.topic?.trim() ?? "")}`
    : settings.source === "today"
      ? `today's news, published on ${window?.to}`
      : `news from the last seven days, published from ${window?.from} to ${window?.to}`;
  const grounding = window
    ? "Search the web for current news from reliable sources published in that window, and choose the most " +
      "significant story or stories. Paraphrase the reports instead of copying them, use only verified facts, and " +
      "do not present unconfirmed reports as established fact. Keep every source with its publisher, title, URL " +
      "and publication date. If you cannot access current news, do not invent any and do not call the tool. Tell " +
      "the learner instead."
    : "Write about this topic. If it concerns current events, base the lesson on reliable sources and list them.";
  return [
    `Create a new Japanese Listening lesson and show it by calling the ${lessonTool} tool of the Japanese ` +
      "Listening app.",
    `- Content: ${content}`,
    `- Japanese sentences: ${settings.sentenceCount}`,
    `- Support language: ${settings.supportLanguage} (${englishName(settings.supportLanguage)})`,
    "",
    grounding,
    "",
    `Pass these settings unchanged as the tool's settings argument: ${JSON.stringify(toolSettings(settings))}`,
    "Follow the tool's rules for the lesson, and do not write the lesson in the chat.",
  ].join("\n");
}
