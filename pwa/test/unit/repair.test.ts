import { expect, test } from "vitest";
import { OpenAiClient } from "../../server/ai/openai.ts";
import { Pricing } from "../../server/usage/pricing.ts";
import { OpenAiLessonGenerator } from "../../server/lesson/generator.ts";
import type { GenerationTrace } from "../../server/lesson/diagnostics.ts";
import { normalizeDraft } from "../../server/lesson/normalize.ts";
import { fakeFetch, json, output, settings } from "./fixtures.ts";

async function generate(draft: ReturnType<typeof output>, replies: unknown[] = [], maxRepairs = 1) {
  const traces: GenerationTrace[] = [];
  const { fetch, calls } = fakeFetch([draft, ...replies].map(reply => () => reply instanceof Response ? reply : json({
    status: "completed", model: "test", usage: { input_tokens: 300, output_tokens: 400 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(reply) }] }],
  })));
  const writer = new OpenAiLessonGenerator({
    client: new OpenAiClient({ apiKey: "test", baseUrl: "https://api.invalid/v1", fetch }),
    pricing: new Pricing(), lessonModel: "gpt-6-luna", researchModel: "gpt-6-luna",
    lessonEffort: "low", researchEffort: "low", researchFormat: "text", maxSearchCalls: 1,
    maxRepairs, diagnostics: trace => traces.push(trace),
  });
  const result = await writer.generate({ id: "fixture", jobId: "job", now: new Date(), onStage: () => {},
    settings: settings({ sentenceCount: draft.sentences.length }) });
  expect(traces).toHaveLength(1);
  return { calls, result, trace: traces[0] };
}

// The two production failures are separate. Reproduce the exact punctuation mismatch
// using an authored lesson, without storing a user's lesson or report.
function rateLesson() {
  const draft = output(10);
  const s = draft.sentences[0];
  const mark = s.phrases[0].tokens.at(-1)!;
  const rate = s.phrases[0].tokens[0];
  const raise = s.phrases[3].tokens[0];
  if (!rate.pos || !raise.pos) throw new Error("Missing sample words");
  const phrase = { text: "0.25ポイント引き上げ、", translation: "upp med 0,25 procentenheter", tokens: [
    { ...rate, text: "0.25ポイント", reading: "れいてんにごぽいんと", romaji: "reiten nigo pointo",
      meaning: "0,25 procentenheter", lemma: "ポイント", lemma_reading: "ぽいんと", pronunciation: "レーテンニゴポイント",
      definition_ja: "ちがいをあらわすかず。" },
    { ...raise, text: "引き上げ", reading: "ひきあげ", pronunciation: "ヒキアゲ", romaji: "hikiage" },
    { ...mark }, { ...mark },
  ] };
  s.phrases.splice(3, 0, phrase);
  s.text = s.phrases.map(p => p.text).join("");
  return { draft, s, phrase };
}

test("ECB: one redundant separator is repaired locally before spending a repair call", async () => {
  const { draft, s, phrase } = rateLesson();
  const { result, calls, trace } = await generate(draft);
  expect(calls).toHaveLength(1);
  if (!result.ok) throw new Error(result.message);
  expect(result.lesson.sentences[0].text).toBe(s.text);
  expect(result.lesson.sentences[0].phrases[3].tokens.map(t => t.text).join("")).toBe(phrase.text);
  expect(phrase.tokens).toHaveLength(4);
  expect(trace).toMatchObject({ calls: 1, delivered: true, costUsd: result.costUsd, jobId: "job",
    attempts: [{ corrections: 1, remaining: 0, changes: [{ kind: "punctuation", path: "sentences[0].phrases[3].tokens" }] }] });
  expect(JSON.stringify(trace)).not.toContain("ポイント");
});

test("duplicated punctuation inside a single token also has an exact correction", () => {
  const { draft, phrase } = rateLesson();
  phrase.tokens.pop();
  phrase.tokens[2].text = "、、";
  expect(normalizeDraft(draft).draft?.sentences[0].phrases[3].tokens[2].text).toBe("、");
});

test.each(["amount", "direction", "intentional", "unaligned", "metadata"])("preserve the input on ambiguous changes: %s", kind => {
  const { draft, s, phrase } = rateLesson();
  if (kind === "amount") phrase.tokens[0].text = "0.5ポイント";
  if (kind === "direction") phrase.tokens[1].text = "引き下げ";
  if (kind === "intentional") {
    phrase.text += "、";
    s.text = s.phrases.map(p => p.text).join("");
  }
  if (kind === "unaligned") s.text += "。";
  if (kind === "metadata") Object.assign(phrase.tokens[3], { meaning: "unexpected" });
  expect(normalizeDraft(draft).corrections).toEqual([]);
});

test("only metadata is trimmed and a supplied pronunciation can change script, never its sounds", () => {
  const draft = output(1);
  Object.assign(draft.sentences[0].phrases[0].tokens[1], { pronunciation: " わ ", meaning: " theme " });
  const { draft: fixed } = normalizeDraft(draft);
  expect(fixed?.sentences[0].phrases[0].tokens[1]).toMatchObject({ text: "は", pronunciation: "ワ", meaning: "theme" });
});

test("the two missing readings do not discard a corrected lesson even with no paid repairs", async () => {
  const { draft } = rateLesson();
  Object.assign(draft.sentences[0].phrases[0].tokens[0], { definition_ja: "お金のこと。" });
  Object.assign(draft.sentences[2].phrases[0].tokens[0], { definition_ja: "合のこと。" });
  const { trace, result } = await generate(draft, [], 0);
  expect(result.ok).toBe(true);
  expect(trace).toMatchObject({ delivered: true, omittedAids: 2, calls: 1, attempts: [{ remaining: 2, corrections: 1 }] });
  expect(JSON.stringify(trace)).not.toContain("お金");
});
