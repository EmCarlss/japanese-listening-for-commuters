import type { Problem } from "./diagnostics.ts";
import * as z from "zod";
import { kanaDefinition, parseAnnotated } from "../../shared/lesson/annotated.ts";
import {
  characterRuns,
  hiraganaReading,
  kanaOnly,
  katakanaPronunciation,
  moraCount,
  needsReading,
  toHiragana,
  toKatakana,
} from "../../shared/lesson/kana.ts";
import {
  allContentSources,
  learnerLevels,
  type Lesson,
  type LessonProvenance,
  lessonSchemaVersion,
  type PartOfSpeech,
  partsOfSpeech,
  type Punctuation,
  registers,
  type Segment,
  type Sentence,
  type Source,
  type Word,
} from "../../shared/lesson/model.ts";
import { jlptLevels } from "../../shared/lesson/levels.ts";
import { newsLimits } from "../../shared/news/model.ts";
import { reportSchema } from "../news/validate.ts";
import { specProblems, storyLessonSchema } from "../stories/validate.ts";
import {
  addDays,
  daysBetween,
  defaultLearnerLevel,
  isDate,
  type LessonSettings,
  newsWindow,
  practiceKinds,
  practiceLimits,
  sentenceCounts,
  topicMaxLength,
} from "../../shared/lesson/settings.ts";

// Deterministic validation of a lesson written by the language model, and the identities assigned to its units.
// Adapted from the Skybridge plugin's src/lesson/validate.ts: the reconstruction, reading and romanization checks are
// unchanged. The checks cover structure, reconstruction and consistency. They cannot judge linguistic quality or facts.
//
// Schema 2 adds learning aids to each word (lemma, lemma reading, pronunciation, part of speech, simple Japanese
// definition). Their problems are reported to the model like any other. On the last attempt, a lesson whose core is
// valid is accepted with the still-invalid aids left out, so that one bad definition never discards a whole lesson,
// and nothing invalid is shown to the learner.

const filled = (max: number) => z.string().max(max).regex(/\S/u, "must not be empty");
/** Strict Structured Outputs express optional fields as null. */
const optional = <T extends z.ZodType>(schema: T) => schema.nullish().transform(value => value ?? undefined);

const practiceText = z.string().trim().min(1).max(practiceLimits.maxText);
const practiceTarget = z.object({
  id: z.string().min(3).max(240),
  lemma: z.string().trim().min(1).max(40),
  lemmaReading: z.string().trim().min(1).max(80),
  gloss: practiceText,
  definition: practiceText.optional(),
  pos: z.enum(partsOfSpeech).optional(),
  seenIn: z.array(practiceText).max(2),
  reasons: z.array(z.string().max(40)).max(practiceLimits.maxReasons),
  support: z.literal("high").optional(),
}).strict();

const lemmaText = z.string().trim().min(1).max(40);
const practiceSettings = z.object({
  kind: z.enum(practiceKinds),
  targets: z.array(practiceTarget).min(1).max(practiceLimits.maxTargets),
  style: z.enum(["story", "sentences"]).optional(),
  focus: z.enum(["balanced", "listening", "reading"]).optional(),
  profile: z.object({
    familiar: z.array(lemmaText).max(practiceLimits.maxProfile),
    avoid: z.array(lemmaText).max(practiceLimits.maxAvoid),
  }).strict().optional(),
  revise: z.object({
    sentences: z.array(practiceText).min(1).max(sentenceCounts.max),
    replace: z.array(z.object({ lemma: lemmaText, reading: z.string().trim().min(1).max(80) }).strict()).min(1).max(practiceLimits.maxReplace),
  }).strict().optional(),
}).strict();

export const settingsSchema = z.object({
  source: z.enum(allContentSources),
  topic: z.string().max(topicMaxLength).optional(),
  sentenceCount: z.int().min(sentenceCounts.min).max(sentenceCounts.max),
  supportLanguage: z.string().min(2).max(35),
  register: z.enum(registers),
  learnerLevel: z.enum(learnerLevels).optional(),
  date: z.string(),
  practice: practiceSettings.optional(),
  level: z.enum(jlptLevels).optional(),
  levelChoice: z.enum(["manual", "adaptive"]).optional(),
  news: z.object({
    entryId: z.string().min(1).max(80),
    title: z.string().trim().min(1).max(newsLimits.title).optional(),
    reports: z.array(reportSchema).min(1).max(newsLimits.reportsPerLesson),
    profile: z.object({ familiar: z.array(z.string().trim().min(1).max(40)).max(60) }).strict().optional(),
  }).strict().optional(),
  story: storyLessonSchema.optional(),
}).strict();

export const token = z.object({
  text: filled(40),
  reading: optional(z.string().max(80)),
  romaji: optional(z.string().max(120)),
  meaning: optional(z.string().max(300)),
  // A malformed optional aid becomes a missing aid for checkAids to report and repair.
  // Never weaken shape limits on the lesson text, translations or required fields.
  lemma: optional(z.string().max(40)).catch(undefined),
  lemma_reading: optional(z.string().max(80)).catch(undefined),
  pronunciation: optional(z.string().max(80)).catch(undefined),
  pos: optional(z.string().max(20)).catch(undefined),
  definition_ja: optional(z.string().max(200)).catch(undefined),
});

export const phrase = z.object({
  // A phrase can be a whole sentence, so it has the sentence's limits. The model decides the segmentation.
  text: filled(200),
  translation: filled(300),
  tokens: z.array(token).min(1).max(100),
});

const sentence = z.object({
  text: filled(200),
  translation: filled(600),
  phrases: z.array(phrase).min(1).max(12),
  speaker: optional(z.string().max(40)),
});

export const lessonOutputSchema = z.object({
  title: filled(120),
  topic: filled(300),
  sentences: z.array(sentence).min(1).max(sentenceCounts.max),
});

export type LessonOutput = z.infer<typeof lessonOutputSchema>;

export type Validation =
  | { readonly ok: true; readonly lesson: Lesson; readonly omittedAids: readonly string[] }
  | { readonly ok: false; readonly issues: string[] };

const maxIssues = 25;

/** Bound the repair prompt even when many words have missing or invalid aids. */
export function repairIssues(issues: readonly string[]) {
  const shown = issues.slice(0, maxIssues);
  if (issues.length > maxIssues) shown.push(`…and ${issues.length - maxIssues} more problems`);
  return shown;
}

/** Longest simple Japanese definition, in characters without the reading annotations. */
export const maxDefinitionCharacters = 60;
const marksOnly = /^[\p{P}\p{S}\s]+$/u;
const romanized = /^[\p{Script=Latin}\p{M}0-9 '’.,!?-]+$/u;
const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

export { needsReading };

type TokenOutput = z.infer<typeof token>;
type Aids = Pick<Word, "lemma" | "lemmaReading" | "pronunciation" | "definition" | "definitionKana" | "pos">;

/**
 * Checks a word's learning aids. Returns the aids that passed and a problem for each that did not. Lemma and lemma
 * reading form the word's identity and are kept or dropped together.
 */
export function checkAids(token: TokenOutput, reading: string | undefined): { aids: Aids; issues: { field: string; message: string }[] } {
  const issues: { field: string; message: string }[] = [];
  const aids: { -readonly [K in keyof Aids]: Aids[K] } = {};

  const lemma = token.lemma?.trim();
  const lemmaReading = token.lemma_reading?.trim();
  let identity = true;
  if (!lemma) {
    issues.push({ field: "lemma", message: "is required for a word" });
    identity = false;
  }
  if (!lemmaReading) {
    issues.push({ field: "lemma_reading", message: "is required for a word" });
    identity = false;
  } else if (!hiraganaReading.test(lemmaReading)) {
    issues.push({ field: "lemma_reading", message: "must be written in hiragana" });
    identity = false;
  }
  if (identity && lemma && lemmaReading) {
    aids.lemma = lemma;
    aids.lemmaReading = lemmaReading;
  }

  const pronunciation = token.pronunciation?.trim();
  if (!pronunciation) issues.push({ field: "pronunciation", message: "is required for a word" });
  else if (!katakanaPronunciation.test(pronunciation)) issues.push({ field: "pronunciation", message: "must be written in katakana, with ー for long vowels" });
  else {
    // The pronunciation respells the same morae; a different count means a mora was lost or added.
    const written = reading ?? (kanaOnly.test(token.text) ? token.text : undefined);
    const expected = written === undefined ? undefined : moraCount(toKatakana(written));
    const actual = moraCount(pronunciation);
    if (expected !== undefined && expected !== actual) {
      issues.push({ field: "pronunciation", message: `${JSON.stringify(pronunciation)} has ${actual} morae, but the reading ${JSON.stringify(written)} has ${expected}` });
    } else {
      aids.pronunciation = pronunciation;
    }
  }

  const pos = token.pos?.trim();
  if (!pos) issues.push({ field: "pos", message: "is required for a word" });
  else if (!(partsOfSpeech as readonly string[]).includes(pos)) issues.push({ field: "pos", message: `must be one of ${partsOfSpeech.join(", ")}` });
  else aids.pos = pos as PartOfSpeech;

  const definition = token.definition_ja?.trim();
  if (!definition) issues.push({ field: "definition_ja", message: "is required for a word" });
  else {
    const parsed = parseAnnotated(definition);
    if (!parsed.ok) issues.push({ field: "definition_ja", message: parsed.reason });
    else if (!japanese.test(parsed.plain)) issues.push({ field: "definition_ja", message: "must be written in Japanese" });
    else if (Array.from(parsed.plain).length > maxDefinitionCharacters) {
      issues.push({ field: "definition_ja", message: `must be at most ${maxDefinitionCharacters} characters without the readings` });
    } else {
      aids.definition = parsed.segments;
      const kana = kanaDefinition(parsed.segments);
      if (kana) aids.definitionKana = kana;
      else issues.push({ field: "definition_ja", message: "cannot be rendered entirely in kana from its annotated readings" });
    }
  }
  return { aids, issues };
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
  const parts = characterRuns(text);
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
  if (settings.source === "practice" && !settings.practice) issues.push("practice: is required when the source is practice");
  if (settings.source !== "practice" && settings.practice) issues.push("practice: review words are used only in practice material, never in news or topic lessons");
  if (settings.practice && new Set(settings.practice.targets.map(target => target.id)).size !== settings.practice.targets.length) issues.push("practice.targets: ids must be unique");
  if (settings.source === "news" && !settings.news) issues.push("news: is required when the source is news");
  if (settings.source !== "news" && settings.news) issues.push("news: catalogue reports are used only in news lessons");
  if (settings.source === "story" && !settings.story) issues.push("story: is required when the source is story");
  if (settings.source !== "story" && settings.story) issues.push("story: a story plan is used only in mini-stories");
  if (settings.story && settings.story.spec) {
    // Rules that do not depend on length or level: a proposal sampled for other settings stays valid if the learner's
    // length or level changed before choosing it.
    const problems = specProblems(settings.story.spec, sentenceCounts.max, "n1");
    if (problems.length > 0) issues.push(`story.spec: incompatible (${problems.join(", ")})`);
  }
  const serverDate = now.toISOString().slice(0, 10);
  if (!isDate(settings.date)) issues.push("date: must be a date written as YYYY-MM-DD");
  else if (Math.abs(daysBetween(serverDate, settings.date)) > 1) issues.push(`date: must be the learner's current date (server UTC date ${serverDate})`);
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    settings: {
      source: settings.source,
      ...((settings.source === "topic" || settings.source === "practice") && topic ? { topic } : {}),
      sentenceCount: settings.sentenceCount,
      supportLanguage: supportLanguage as string,
      register: settings.register,
      learnerLevel: settings.learnerLevel ?? defaultLearnerLevel,
      date: settings.date,
      ...(settings.practice ? { practice: settings.practice } : {}),
      ...(settings.level ? { level: settings.level } : {}),
      ...(settings.level && settings.levelChoice ? { levelChoice: settings.levelChoice } : {}),
      ...(settings.news ? { news: settings.news } : {}),
      ...(settings.story ? { story: settings.story } : {}),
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
    // Catalogue news may have sources whose date could not be established: empty, never another date.
    if (settings.source === "news" && item.published === "") return;
    if (!isDate(item.published)) issues.push(`${path}.published: must be a date written as YYYY-MM-DD`);
    else if (window && (item.published < addDays(window.from, -1) || item.published > addDays(window.to, 1))) {
      issues.push(`${path}.published: ${item.published} is outside the requested window, ${window.from} to ${window.to}`);
    }
    if (item.eventDate !== undefined && !isDate(item.eventDate)) issues.push(`${path}.eventDate: must be a date written as YYYY-MM-DD`);
  });
  if ((window || settings.source === "news") && sources.length === 0) issues.push("sources: a news lesson must rest on at least one verified report");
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
  /**
   * Accept a lesson whose only remaining problems are in learning aids, leaving those aids out. The generator can
   * retain this version while requesting corrections for the reported omissions.
   */
  acceptAidIssues?: boolean;
  onProblem?: (problem: Problem) => void;
}): Validation {
  const parsed = lessonOutputSchema.safeParse(request.output);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      request.onProblem?.({ category: "structure", path: formatPath(issue.path) || "lesson" });
    }
    return {
      ok: false,
      issues: parsed.error.issues.slice(0, maxIssues).map(issue => `${formatPath(issue.path) || "lesson"}: ${issue.message}`),
    };
  }
  const { settings } = request;
  const lesson = parsed.data;
  const issues: string[] = [];
  const aidIssues: string[] = [];
  const add = (path: string, message: string) => {
    request.onProblem?.({ category: "core", path });
    issues.push(`${path}: ${message}`);
  };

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
    const speaker = settings.source === "story" ? sentence.speaker?.trim() : undefined;
    // A speaker label is metadata for the written view: it must never be spoken as part of the sentence.
    if (speaker && sentence.text.startsWith(speaker) && /^[：:「]/u.test(sentence.text.slice(speaker.length))) {
      add(`${sentencePath}.text`, "must not start with the speaker label; speaker is metadata");
    }
    return {
      id: `s${s + 1}`,
      text: sentence.text,
      translation: sentence.translation,
      ...(speaker && japanese.test(speaker) ? { speaker } : {}),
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
            let readingValid = true;
            let segments: Segment[] = [[token.text]];
            if (needsReading(token.text)) {
              reading = token.reading?.trim();
              readingValid = false;
              if (!reading) add(`${tokenPath}.reading`, "is required for a word with kanji, digits or Latin letters");
              else if (!hiraganaReading.test(reading)) add(`${tokenPath}.reading`, "must be written in hiragana");
              else {
                const aligned = alignReading(token.text, reading);
                if (aligned) {
                  segments = aligned;
                  readingValid = true;
                } else add(`${tokenPath}.reading`, `${JSON.stringify(reading)} does not match the kana in ${JSON.stringify(token.text)}`);
              }
            }
            const checked = checkAids(token, readingValid ? reading : undefined);
            for (const issue of checked.issues) {
              const path = `${tokenPath}.${issue.field}`;
              request.onProblem?.({ category: "aid", path });
              aidIssues.push(`${path}: ${issue.message}`);
            }
            return {
              id: `${id}w${++words}`,
              kind: "word",
              text: token.text,
              ...(reading ? { reading } : {}),
              segments,
              romaji,
              meaning,
              ...checked.aids,
            };
          }),
        };
      }),
    };
  });

  for (const issue of checkSources(settings, request.sources)) {
    request.onProblem?.({ category: "source", path: "sources" });
    issues.push(issue);
  }

  // Core problems come first, so that the model sees them even when there are many aid problems.
  const all = request.acceptAidIssues && issues.length === 0 ? [] : [...issues, ...aidIssues];
  if (all.length > 0) return { ok: false, issues: repairIssues(all) };
  return {
    ok: true,
    omittedAids: aidIssues,
    lesson: {
      id: request.id,
      schemaVersion: lessonSchemaVersion,
      // A catalogue lesson keeps the spoiler-free title the learner chose it by.
      title: settings.news?.title ?? settings.story?.title ?? lesson.title,
      topic: lesson.topic,
      supportLanguage: settings.supportLanguage,
      source: settings.source,
      register: settings.register,
      learnerLevel: settings.learnerLevel ?? defaultLearnerLevel,
      ...(settings.level ? { level: settings.level } : {}),
      ...(settings.level && settings.levelChoice ? { levelChoice: settings.levelChoice } : {}),
      date: settings.date,
      createdAt: request.createdAt,
      sources: request.sources.map(source => ({ ...source })),
      sentences,
      provenance: { ...request.provenance, ...(aidIssues.length > 0 ? { omittedAids: aidIssues.length } : {}) },
    },
  };
}
