import * as z from "zod";
import {
  contentSources,
  type Lesson,
  type LessonProvenance,
  type Punctuation,
  registers,
  type Segment,
  type Sentence,
  type Source,
  type Word,
} from "../../shared/lesson/model.ts";
import { addDays, daysBetween, isDate, type LessonSettings, newsWindow, sentenceCounts, topicMaxLength } from "../../shared/lesson/settings.ts";

// Deterministic validation of a lesson written by the language model, and the identities assigned to its units.
// Adapted from the Skybridge plugin's src/lesson/validate.ts: the reconstruction, reading and romanization checks are
// unchanged. The checks cover structure, reconstruction and consistency. They cannot judge linguistic quality or facts.

const filled = (max: number) => z.string().max(max).regex(/\S/u, "must not be empty");
/** Strict Structured Outputs express optional fields as null. */
const optional = <T extends z.ZodType>(schema: T) => schema.nullish().transform(value => value ?? undefined);

export const settingsSchema = z.object({
  source: z.enum(contentSources),
  topic: z.string().max(topicMaxLength).optional(),
  sentenceCount: z.int().min(sentenceCounts.min).max(sentenceCounts.max),
  supportLanguage: z.string().min(2).max(35),
  register: z.enum(registers),
  date: z.string(),
}).strict();

const token = z.object({
  text: filled(40),
  reading: optional(z.string().max(80)),
  romaji: optional(z.string().max(120)),
  meaning: optional(z.string().max(300)),
});

const phrase = z.object({
  // A phrase can be a whole sentence, so it has the sentence's limits. The model decides the segmentation.
  text: filled(200),
  translation: filled(300),
  tokens: z.array(token).min(1).max(100),
});

const sentence = z.object({
  text: filled(200),
  translation: filled(600),
  phrases: z.array(phrase).min(1).max(12),
});

export const lessonOutputSchema = z.object({
  title: filled(120),
  topic: filled(300),
  sentences: z.array(sentence).min(1).max(sentenceCounts.max),
});

export type LessonOutput = z.infer<typeof lessonOutputSchema>;

export type Validation = { readonly ok: true; readonly lesson: Lesson } | { readonly ok: false; readonly issues: string[] };

const maxIssues = 25;
const kanaCharacter = /[ぁ-ゖァ-ヴー]/u;
const markCharacter = /[\p{P}\p{S}\s]/u;
const marksOnly = /^[\p{P}\p{S}\s]+$/u;
const hiragana = /^[ぁ-ゖー]+$/u;
const romanized = /^[\p{Script=Latin}\p{M}0-9 '’.,!?-]+$/u;
const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

function toHiragana(text: string) {
  return text.replace(/[ァ-ヶ]/gu, character => String.fromCharCode(character.charCodeAt(0) - 0x60));
}

type Run = { kind: "kana" | "mark" | "other"; text: string };

function runs(text: string) {
  const result: Run[] = [];
  for (const character of text) {
    const kind = kanaCharacter.test(character) ? "kana" : markCharacter.test(character) ? "mark" : "other";
    const last = result.at(-1);
    if (last?.kind === kind) last.text += character;
    else result.push({ kind, text: character });
  }
  return result;
}

export function needsReading(text: string) {
  return runs(text).some(run => run.kind === "other");
}

function merge(segments: Segment[]) {
  const merged: Segment[] = [];
  for (const segment of segments) {
    const last = merged.at(-1);
    if (last && last[1] === undefined && segment[1] === undefined) merged[merged.length - 1] = [last[0] + segment[0]];
    else merged.push(segment);
  }
  return merged;
}

/**
 * Places a word's established reading over the characters it belongs to. Kana in the word must appear unchanged in
 * the reading, and every other run of characters receives the reading between them. When the kana allow more than
 * one placement, the reading covers the whole word. Returns undefined when the reading does not fit the word.
 */
export function alignReading(text: string, reading: string): Segment[] | undefined {
  const parts = runs(text);
  const found: Segment[][] = [];
  const walk = (index: number, position: number, segments: Segment[]) => {
    if (found.length > 1) return;
    if (index === parts.length) {
      if (position === reading.length) found.push(segments);
      return;
    }
    const part = parts[index];
    if (part.kind === "mark") {
      walk(index + 1, position, [...segments, [part.text]]);
    } else if (part.kind === "kana") {
      const kana = toHiragana(part.text);
      if (reading.startsWith(kana, position)) walk(index + 1, position + kana.length, [...segments, [part.text]]);
    } else {
      const last = Math.min(reading.length, position + part.text.length * 8);
      for (let end = position + 1; end <= last; end++) {
        walk(index + 1, end, [...segments, [part.text, reading.slice(position, end)]]);
      }
    }
  };
  walk(0, 0, []);
  if (found.length === 0) return undefined;
  return found.length === 1 ? merge(found[0]) : [[text, reading]];
}

function formatPath(path: readonly PropertyKey[]) {
  return path.reduce<string>(
    (text, key) => (typeof key === "number" ? `${text}[${key}]` : text ? `${text}.${String(key)}` : String(key)),
    "",
  );
}

export function canonicalLanguage(tag: string) {
  try {
    const [canonical] = Intl.getCanonicalLocales(tag);
    return canonical;
  } catch {
    return undefined;
  }
}

function isWebAddress(text: string) {
  try {
    return ["https:", "http:"].includes(new URL(text).protocol);
  } catch {
    return false;
  }
}

/**
 * Validates the learner's settings against the server's clock. Returns the settings with a canonical support
 * language and a trimmed topic.
 */
export function checkSettings(input: unknown, now: Date):
  | { ok: true; settings: LessonSettings }
  | { ok: false; issues: string[] } {
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.slice(0, maxIssues).map(issue => `${formatPath(issue.path) || "settings"}: ${issue.message}`) };
  }
  const settings = parsed.data;
  const issues: string[] = [];
  const supportLanguage = canonicalLanguage(settings.supportLanguage);
  if (!supportLanguage) issues.push("supportLanguage: is not a valid BCP 47 language tag");
  else if (new Intl.Locale(supportLanguage).language === "ja") issues.push("supportLanguage: must not be Japanese, which is the target language");
  const topic = settings.topic?.trim();
  if (settings.source === "topic" && !topic) issues.push("topic: is required when the source is topic");
  const serverDate = now.toISOString().slice(0, 10);
  if (!isDate(settings.date)) issues.push("date: must be a date written as YYYY-MM-DD");
  else if (Math.abs(daysBetween(serverDate, settings.date)) > 1) issues.push(`date: must be the learner's current date (server UTC date ${serverDate})`);
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    settings: {
      source: settings.source,
      ...(settings.source === "topic" ? { topic } : {}),
      sentenceCount: settings.sentenceCount,
      supportLanguage: supportLanguage as string,
      register: settings.register,
      date: settings.date,
    },
  };
}

/** Checks the sources a news lesson rests on: web addresses, and publication dates inside the requested window. */
export function checkSources(settings: LessonSettings, sources: readonly Source[]) {
  const issues: string[] = [];
  const window = newsWindow(settings.source, settings.date);
  sources.forEach((item, index) => {
    const path = `sources[${index}]`;
    if (!isWebAddress(item.url)) issues.push(`${path}.url: must be a web address starting with https:// or http://`);
    if (!isDate(item.published)) issues.push(`${path}.published: must be a date written as YYYY-MM-DD`);
    else if (window && (item.published < addDays(window.from, -1) || item.published > addDays(window.to, 1))) {
      issues.push(`${path}.published: ${item.published} is outside the requested window, ${window.from} to ${window.to}`);
    }
    if (item.eventDate !== undefined && !isDate(item.eventDate)) issues.push(`${path}.eventDate: must be a date written as YYYY-MM-DD`);
  });
  if (window && sources.length === 0) issues.push("sources: a news lesson must rest on at least one verified report");
  return issues;
}

/**
 * Validates a lesson written by the language model for trusted settings, and assigns stable identities to its
 * sentences, phrases, words and punctuation. `sources` are the verified reports from the research step.
 */
export function validateLesson(request: {
  id: string;
  createdAt: string;
  settings: LessonSettings;
  output: unknown;
  sources: readonly Source[];
  provenance: LessonProvenance;
}): Validation {
  const parsed = lessonOutputSchema.safeParse(request.output);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.slice(0, maxIssues).map(issue => `${formatPath(issue.path) || "lesson"}: ${issue.message}`),
    };
  }
  const { settings } = request;
  const lesson = parsed.data;
  const issues: string[] = [];
  const add = (path: string, message: string) => issues.push(`${path}: ${message}`);

  if (lesson.sentences.length !== settings.sentenceCount) {
    add("sentences", `has ${lesson.sentences.length} sentences, but ${settings.sentenceCount} were requested`);
  }

  const sentences = lesson.sentences.map((sentence, s): Sentence => {
    const sentencePath = `sentences[${s}]`;
    if (!japanese.test(sentence.text)) add(`${sentencePath}.text`, "must be Japanese");
    const joined = sentence.phrases.map(phrase => phrase.text).join("");
    if (joined !== sentence.text) {
      add(`${sentencePath}.phrases`, `join to ${JSON.stringify(joined)} instead of the sentence text ${JSON.stringify(sentence.text)}`);
    }
    return {
      id: `s${s + 1}`,
      text: sentence.text,
      translation: sentence.translation,
      phrases: sentence.phrases.map((phrase, p) => {
        const phrasePath = `${sentencePath}.phrases[${p}]`;
        const joinedTokens = phrase.tokens.map(token => token.text).join("");
        if (joinedTokens !== phrase.text) {
          add(`${phrasePath}.tokens`, `join to ${JSON.stringify(joinedTokens)} instead of the phrase text ${JSON.stringify(phrase.text)}`);
        }
        let words = 0;
        let marks = 0;
        const id = `s${s + 1}p${p + 1}`;
        return {
          id,
          text: phrase.text,
          translation: phrase.translation,
          tokens: phrase.tokens.map((token, t): Word | Punctuation => {
            const tokenPath = `${phrasePath}.tokens[${t}]`;
            if (marksOnly.test(token.text)) {
              const romaji = token.romaji?.trim();
              return {
                id: `${id}x${++marks}`,
                kind: "punctuation",
                text: token.text,
                ...(romaji && marksOnly.test(romaji) ? { romaji } : {}),
              };
            }
            const romaji = token.romaji?.trim() ?? "";
            if (!romaji) add(`${tokenPath}.romaji`, "is required for a word");
            else if (!romanized.test(romaji)) add(`${tokenPath}.romaji`, "must be Latin-script romaji");
            const meaning = token.meaning?.trim() ?? "";
            if (!meaning) add(`${tokenPath}.meaning`, "is required for a word");
            let reading: string | undefined;
            let segments: Segment[] = [[token.text]];
            if (needsReading(token.text)) {
              reading = token.reading?.trim();
              if (!reading) add(`${tokenPath}.reading`, "is required for a word with kanji, digits or Latin letters");
              else if (!hiragana.test(reading)) add(`${tokenPath}.reading`, "must be written in hiragana");
              else {
                const aligned = alignReading(token.text, reading);
                if (aligned) segments = aligned;
                else add(`${tokenPath}.reading`, `${JSON.stringify(reading)} does not match the kana in ${JSON.stringify(token.text)}`);
              }
            }
            return {
              id: `${id}w${++words}`,
              kind: "word",
              text: token.text,
              ...(reading ? { reading } : {}),
              segments,
              romaji,
              meaning,
            };
          }),
        };
      }),
    };
  });

  issues.push(...checkSources(settings, request.sources));

  if (issues.length > 0) {
    const shown = issues.slice(0, maxIssues);
    if (issues.length > maxIssues) shown.push(`…and ${issues.length - maxIssues} more problems`);
    return { ok: false, issues: shown };
  }
  return {
    ok: true,
    lesson: {
      id: request.id,
      title: lesson.title,
      topic: lesson.topic,
      supportLanguage: settings.supportLanguage,
      source: settings.source,
      register: settings.register,
      date: settings.date,
      createdAt: request.createdAt,
      sources: request.sources.map(source => ({ ...source })),
      sentences,
      provenance: request.provenance,
    },
  };
}
