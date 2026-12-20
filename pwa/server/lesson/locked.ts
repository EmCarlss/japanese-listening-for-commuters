import * as z from "zod";
import { object, token as tokenFormat } from "./schemas.ts";
import { token } from "./validate.ts";

// Isolated experiment. The editor owns the facts, order, exact sentence text and speaker.
// The analyst can only supply translations, phrase boundaries and annotated tokens.
export const editorTokens = (count: number) => 600 + 240 * count;
const text = { type: "string" };
const integers = { type: "array", items: { type: "integer" } };

export function editorSchema(count: number, story: boolean) {
  return { name: "lesson_editor", schema: object({
    title: text, topic: text, stories_used: integers, ...(story ? { key_sentences: integers } : {}),
    sentences: { type: "array", minItems: count, maxItems: count, items: object({
      text, ...(story ? { speaker: { type: ["string", "null"] } } : {}),
    }) },
  }) };
}

export function analysisSchema(count: number) {
  const part = object({ translation: text, tokens: { type: "array", items: tokenFormat } });
  const sentence = object({ translation: text, phrases: { type: "array", items: part } });
  return { name: "lesson_analysis", schema: object({
    sentences: { type: "array", minItems: count, maxItems: count, items: sentence },
  }) };
}

export function lockDraft(raw: unknown, count: number, story: boolean, sourceCount: number) {
  const speaker = z.string().max(40).nullable();
  const sentence = z.object({
    text: z.string().max(200).regex(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u),
    speaker: story ? speaker : z.never().optional(),
  }).strict();
  const content = z.object({
    title: z.string().max(120).regex(/\S/u), topic: z.string().max(300).regex(/\S/u),
    stories_used: z.array(z.int().nonnegative().lt(sourceCount)),
    key_sentences: story ? z.array(z.int().nonnegative().lt(count)).max(3) : z.never().optional(),
    sentences: z.array(sentence).length(count),
  }).strict().safeParse(raw);
  if (!content.success) return;
  const original = content.data;
  const translation = z.string().min(1);
  const part = z.object({ translation, tokens: z.array(token).min(1).max(100) }).strict();
  const translated = z.object({ translation, phrases: z.array(part).min(1).max(12) }).strict();
  return {
    input: JSON.stringify(original.sentences),
    merge(analysis: unknown) {
      const result = z.object({ sentences: z.array(translated).length(count) }).strict().safeParse(analysis);
      if (!result.success) return;
      return {
        ...original,
        sentences: original.sentences.map((locked, i) => ({
          ...locked, translation: result.data.sentences[i].translation,
          phrases: result.data.sentences[i].phrases.map(p => ({ ...p, text: p.tokens.map(t => t.text).join("") })),
        })),
      };
    },
  };
}
