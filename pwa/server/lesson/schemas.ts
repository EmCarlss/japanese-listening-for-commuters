// Strict JSON Schemas for OpenAI Structured Outputs. Strict mode requires every property to be listed as required and
// additionalProperties to be false, so optional values are nullable. Server validation still checks every draft.

import { katakanaPronunciation } from "../../shared/lesson/kana.ts";
import { partsOfSpeech } from "../../shared/lesson/model.ts";

const string = (description: string) => ({ type: "string", description });
const nullableString = (description: string) => ({ type: ["string", "null"], description });

export function object(properties: Record<string, object>) {
  return { type: "object", additionalProperties: false, required: Object.keys(properties), properties };
}

export const researchSchema = object({
  suitable: { type: "boolean", description: "False when no reliable reports from the window were found." },
  notes: nullableString("Anything the writer must know, such as conflicting reports. Null when there is nothing."),
  stories: {
    type: "array",
    items: object({
      headline: string("A factual headline in English."),
      summary: string("A neutral summary of a few sentences in English."),
      confirmed: { type: "array", items: string("A confirmed fact.") },
      unconfirmed: { type: "array", items: string("A claim, forecast or allegation, attributed to its source.") },
      event_date: nullableString("Date of the event as YYYY-MM-DD, or null when unknown or not a single day."),
      significance: string("Why the story matters."),
      sources: {
        type: "array",
        items: object({
          url: string("The exact address of the report you read."),
          title: string("The report's headline."),
          publisher: string("The publishing organization."),
          published: string("Publication date as YYYY-MM-DD, exactly as the page states it."),
        }),
      },
    }),
  },
});

export const token = object({
  text: string("The exact written form of this word, particle or punctuation mark in the phrase."),
  reading: nullableString("Contextual reading of the whole word in hiragana when it contains kanji, digits or Latin letters; otherwise null."),
  romaji: nullableString("Hepburn romaji as pronounced in context, with macrons. Required for words."),
  meaning: nullableString("Short contextual meaning or grammatical function in the support language. Required for words; null for punctuation."),
  lemma: nullableString("Dictionary form in standard written form, with the kanji that identify the meaning. Required for words; null for punctuation."),
  lemma_reading: nullableString("Reading of the lemma in hiragana. Required for words; null for punctuation."),
  pronunciation: {
    anyOf: [{ type: "string", pattern: katakanaPronunciation.source }, { type: "null" }],
    description: "Contextual katakana pronunciation with ー for long vowels. Required for words, null for punctuation.",
  },
  pos: {
    anyOf: [{ type: "string", enum: [...partsOfSpeech] }, { type: "null" }],
    description: "Part of speech in this context. Required for words; null for punctuation.",
  },
  definition_ja: nullableString("Short definition in simple Japanese for this context, with [hiragana] after every kanji run. Required for words; null for punctuation."),
});

export const phrase = object({
  text: string("The phrase's exact Japanese text, including any punctuation that follows it."),
  translation: string("Natural contextual translation of the phrase into the support language."),
  tokens: { type: "array", items: token, description: "The phrase's words and punctuation in order." },
});

const sentence = object({
  text: string("One complete, natural Japanese sentence."),
  translation: string("Natural contextual translation of the sentence into the support language."),
  phrases: { type: "array", items: phrase, description: "The sentence's phrases in order. Their texts join to exactly the sentence text." },
});

export const lessonSchema = object({
  title: string("Short lesson title in the support language."),
  topic: string("One-line description of the subject in the support language."),
  stories_used: { type: "array", items: { type: "integer" }, description: "Indexes of the research stories used. Empty for topic lessons." },
  sentences: { type: "array", items: sentence },
});

/** Mini-stories: the same lesson, with the speaker of each sentence and the sentences essential to the plot. */
export const storyLessonSchema = object({
  title: string("Short lesson title in the support language."),
  topic: string("One line naming the situation, without the resolution, in the support language."),
  stories_used: { type: "array", items: { type: "integer" }, description: "Empty." },
  key_sentences: { type: "array", items: { type: "integer" }, description: "Indexes (from 0) of at most three sentences essential to the plot, besides the first and last." },
  sentences: {
    type: "array",
    items: object({
      ...sentence.properties,
      speaker: nullableString("Who speaks this sentence, a short name or role in Japanese as in the story; null for narration. Never part of the text."),
    }),
  },
});

/** Constrain the first draft and every repair to the same length, without mutating shared schemas. */
export function writingSchema(story: boolean, sentenceCount: number) {
  const base = story ? storyLessonSchema : lessonSchema;
  return {
    name: story ? "mini_story" : "listening_lesson",
    schema: {
      ...base,
      properties: {
        ...base.properties,
        sentences: { ...base.properties.sentences, minItems: sentenceCount, maxItems: sentenceCount },
      },
    },
  };
}
