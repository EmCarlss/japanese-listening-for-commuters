import * as z from "zod";
import type { Lesson, Punctuation, Segment, Sentence, Source, Word } from "./model.ts";
import { addDays, contentSources, daysBetween, isDate, newsWindow, sentenceCounts, topicMaxLength } from "./request.ts";

// Deterministic validation of a lesson written by the language model, and the identities assigned to its units.
// The checks cover structure, reconstruction and consistency. They cannot judge linguistic quality or facts.

const filled = (max: number) => z.string().max(max).regex(/\S/u, "must not be empty");
const date = z.string().describe("Date as YYYY-MM-DD.");

const token = z.object({
  text: filled(40).describe("The exact written form of this word, particle or punctuation mark in the phrase."),
  reading: z.string().max(80).optional().describe(
    "Contextual reading of the whole token in hiragana. Required when the token contains kanji, digits or Latin " +
      "letters, and omitted for kana-only words and punctuation. Kana in the token appear unchanged in the reading, " +
      "katakana written as hiragana with ー kept.",
  ),
  romaji: z.string().max(120).optional().describe(
    "Hepburn romaji of the token as pronounced in context, with macrons for long vowels. Required for words. " +
      "Optional for punctuation, for example a comma for 、.",
  ),
  meaning: z.string().max(300).optional().describe(
    "Short contextual meaning or grammatical function, in the support language. Required for words.",
  ),
});

const phrase = z.object({
  // A phrase can be a whole sentence, so it has the sentence's limits. The model decides the segmentation.
  text: filled(200).describe("The phrase's exact Japanese text, including any punctuation that follows it."),
  translation: filled(300).describe("Natural contextual translation of the phrase into the support language."),
  tokens: z.array(token).min(1).max(100).describe("The phrase's words and punctuation in order."),
});

const sentence = z.object({
  text: filled(200).describe("One complete, natural Japanese sentence."),
  translation: filled(600).describe("Natural contextual translation of the sentence into the support language."),
  phrases: z.array(phrase).min(1).max(12).describe(
    "The sentence's phrases in order: a single phrase for a short sentence, or meaningful parts of a longer one. " +
      "Their texts join to exactly the sentence text.",
  ),
});

const source = z.object({
  title: filled(300).describe("The source's own headline or title."),
  publisher: filled(200),
  url: z.string().max(2000).describe("Address of the source report, starting with https:// or http://."),
  published: date.describe("Publication date as YYYY-MM-DD."),
});

export const lessonInputSchema = z.object({
  settings: z.object({
    source: z.enum(contentSources).describe(
      "today: news published today. week: news from the last seven days, including today. topic: the learner's topic.",
    ),
    topic: z.string().max(topicMaxLength).optional().describe(
      "The learner's topic, exactly as requested. Required when source is topic.",
    ),
    sentenceCount: z.int().min(sentenceCounts.min).max(sentenceCounts.max).describe(
      "The number of Japanese sentences requested.",
    ),
    supportLanguage: z.string().min(2).max(35).describe(
      "BCP 47 code of the learner's support language, such as en, sv, de or pt-BR.",
    ),
    date: date.describe("The learner's current date when the lesson was requested, YYYY-MM-DD."),
  }).describe("The learner's settings, passed unchanged from the lesson request."),
  lesson: z.object({
    title: filled(120).describe("Short lesson title in the support language."),
    topic: filled(300).describe("One-line description of the lesson's subject in the support language."),
    sources: z.array(source).max(10).optional().describe(
      "The reports the lesson is based on. Required for news lessons.",
    ),
    sentences: z.array(sentence).min(1).max(sentenceCounts.max).describe("Exactly settings.sentenceCount sentences."),
  }),
});

export type LessonInput = z.infer<typeof lessonInputSchema>;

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

function needsReading(text: string) {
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

function canonicalLanguage(tag: string) {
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
 * Validates a lesson written by the language model and assigns stable identities to its sentences, phrases, words
 * and punctuation. `now` is the server's clock, used to check the learner's date for news lessons.
 */
export function validateLesson(input: unknown, now: Date): Validation {
  const parsed = lessonInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.slice(0, maxIssues).map(issue => `${formatPath(issue.path) || "input"}: ${issue.message}`),
    };
  }
  const { settings, lesson } = parsed.data;
  const issues: string[] = [];
  const add = (path: string, message: string) => issues.push(`${path}: ${message}`);

  const supportLanguage = canonicalLanguage(settings.supportLanguage);
  if (!supportLanguage) add("settings.supportLanguage", "is not a valid BCP 47 language tag");
  else if (new Intl.Locale(supportLanguage).language === "ja") {
    add("settings.supportLanguage", "must not be Japanese, which is the target language");
  }
  const topic = settings.topic?.trim();
  if (settings.source === "topic" && !topic) add("settings.topic", "is required when the source is topic");
  const serverDate = now.toISOString().slice(0, 10);
  if (!isDate(settings.date)) add("settings.date", "must be a date written as YYYY-MM-DD");
  else if (Math.abs(daysBetween(serverDate, settings.date)) > 1) {
    add("settings.date", `must be the learner's current date. The server's UTC date is ${serverDate}`);
  }
  if (lesson.sentences.length !== settings.sentenceCount) {
    add("lesson.sentences", `has ${lesson.sentences.length} sentences, but settings.sentenceCount is ${settings.sentenceCount}`);
  }

  const sentences = lesson.sentences.map((sentence, s): Sentence => {
    const sentencePath = `lesson.sentences[${s}]`;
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
        const joined = phrase.tokens.map(token => token.text).join("");
        if (joined !== phrase.text) {
          add(`${phrasePath}.tokens`, `join to ${JSON.stringify(joined)} instead of the phrase text ${JSON.stringify(phrase.text)}`);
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

  const window = isDate(settings.date) ? newsWindow(settings.source, settings.date) : undefined;
  const sources: Source[] = (lesson.sources ?? []).map((item, index) => {
    const path = `lesson.sources[${index}]`;
    if (!isWebAddress(item.url)) add(`${path}.url`, "must be a web address starting with https:// or http://");
    if (!isDate(item.published)) add(`${path}.published`, "must be a date written as YYYY-MM-DD");
    else if (window && (item.published < addDays(window.from, -1) || item.published > addDays(window.to, 1))) {
      add(`${path}.published`, `${item.published} is outside the requested window, ${window.from} to ${window.to}`);
    }
    return { title: item.title, publisher: item.publisher, url: item.url, published: item.published };
  });
  if (settings.source !== "topic" && sources.length === 0) add("lesson.sources", "must list the news reports used");

  if (issues.length > 0) {
    const shown = issues.slice(0, maxIssues);
    if (issues.length > maxIssues) shown.push(`…and ${issues.length - maxIssues} more problems`);
    return { ok: false, issues: shown };
  }
  return {
    ok: true,
    lesson: {
      title: lesson.title,
      topic: lesson.topic,
      supportLanguage: supportLanguage as string,
      source: settings.source,
      date: settings.date,
      sources,
      sentences,
    },
  };
}
