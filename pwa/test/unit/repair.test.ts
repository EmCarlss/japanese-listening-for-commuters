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

test("the corrective schema exposes only invalid fields, and the prompt excludes other sentences", async () => {
  const draft = output(10);
  const original = draft.sentences[0].phrases[0].tokens[0];
  const pronunciation = original.pronunciation;
  Object.assign(original, { pronunciation: "ニ" });
  draft.sentences[9].translation = "NOT IN THE REQUEST";
  const { calls, trace, result } = await generate(draft, [{ fix0: { pronunciation } }]);
  expect(calls).toHaveLength(2);
  expect(calls[1].body).toMatchObject({ text: { format: { name: "lesson_corrections", strict: true, schema: {
    required: ["fix0"], additionalProperties: false,
    properties: { fix0: { required: ["pronunciation"], additionalProperties: false } },
  } } } });
  expect(JSON.stringify(calls[1].body)).not.toContain("NOT IN THE REQUEST");
  if (!result.ok) throw new Error(result.message);
  expect(result.lesson.sentences[9].translation).toBe("NOT IN THE REQUEST");
  expect(result.lesson.sentences[0].phrases[0].tokens[0]).toMatchObject({ pronunciation, text: original.text });
  expect(trace).toMatchObject({ calls: 2, omittedAids: 0, attempts: [{ kind: "draft", remaining: 1 }, { kind: "patch", remaining: 0 }] });
});

test("ECB: local and targeted repairs run together without touching the original text", async () => {
  const { draft, s } = rateLesson();
  const word = s.phrases[0].tokens[0];
  const other = draft.sentences[2].phrases[0].tokens[0];
  const reply = { fix0: { definition_ja: word.definition_ja }, fix1: { definition_ja: other.definition_ja } };
  Object.assign(word, { definition_ja: "お金のこと。" });
  Object.assign(other, { definition_ja: "合のこと。" });
  const { result, trace } = await generate(draft, [reply]);
  if (!result.ok) throw new Error(result.message);
  expect(result.lesson.sentences.map(s => s.text)).toEqual(draft.sentences.map(s => s.text));
  expect(trace).toMatchObject({ delivered: true, omittedAids: 0, calls: 2, attempts: [
    { remaining: 2, corrections: 1 }, { remaining: 0, corrections: 0 },
  ] });
});

test("a missing token can be supplied only for the exact gap between matching neighbours", async () => {
  const draft = output(3);
  const phrase = draft.sentences[0].phrases[0];
  const expected = structuredClone(phrase.tokens);
  const [missing] = phrase.tokens.splice(1, 1);
  const { result, calls } = await generate(draft, [{ fix0: [missing] }]);
  if (!result.ok) throw new Error(result.message);
  expect((calls[1].body as {input: string}).input).toContain('"exact_span":"は"');
  expect(result.lesson.sentences[0].phrases[0].tokens.map(t => t.text)).toEqual(expected.map(t => t.text));
});

test("a missing phrase is reconstructed while the surrounding phrases and IDs survive", async () => {
  const draft = output(3);
  const [missing] = draft.sentences[0].phrases.splice(1, 1);
  const { result } = await generate(draft, [{ fix0: [missing] }]);
  if (!result.ok) throw new Error(result.message);
  expect(result.lesson.sentences[0].phrases[1]).toMatchObject({ text: missing.text, id: "s1p2" });
  expect(result.lesson.sentences[0].phrases[2].translation).toBe(draft.sentences[0].phrases[1].translation);
});

test.each(["0.5ポイント", "0.25%", "引き下げ"])("a replacement that changes the locked span is refused: %s", async text => {
  const { draft, phrase } = rateLesson();
  phrase.tokens.pop();
  const [removed] = phrase.tokens.splice(0, 1);
  const { result, trace } = await generate(draft, [{ fix0: [{ ...removed, text }] }]);
  expect(result).toMatchObject({ ok: false, code: "LESSON_INVALID" });
  expect(trace.attempts[1].rejectedPatch).toBe(true);
});

test.each([{ fix0: { definition_ja: "かな", text: "different" } }, { fix0: { definition_ja: "かな" }, fix1: {} },
  { fix0: { definition_ja: null } }, { fix0: { definition_ja: "金" } }])("invalid or overbroad corrections cannot alter approved data", async reply => {
  const draft = output(1);
  const original = draft.sentences[0].phrases[0].tokens[0];
  Object.assign(original, { definition_ja: "金" });
  const { result } = await generate(draft, [reply]);
  if (!result.ok) throw new Error(result.message);
  expect(result.lesson.provenance.omittedAids).toBe(1);
  expect(result.lesson.sentences[0].phrases[0].tokens[0]).toMatchObject({ text: original.text, pronunciation: original.pronunciation });
});

test("an unavailable optional correction retains a usable lesson and accounts for both calls", async () => {
  const draft = output(1);
  Object.assign(draft.sentences[0].phrases[0].tokens[0], { definition_ja: "金" });
  const { trace, result } = await generate(draft, [new Response("", { status: 503 })]);
  expect(result.ok).toBe(true);
  expect(trace).toMatchObject({ calls: 2, delivered: true, omittedAids: 1, costUsd: result.costUsd });
  expect(trace.attempts[1].rejectedPatch).toBe(true);
  expect(trace.attempts[1].costUsd).toBeGreaterThan(0);
});

test("an unrepairable required field never falls back to invalid content", async () => {
  const draft = output(3);
  Object.assign(draft.sentences[0].phrases[0].tokens[0], { reading: null });
  const { result, trace } = await generate(draft, [{ fix0: { reading: "bad" } }]);
  expect(result).toMatchObject({ ok: false, code: "LESSON_INVALID" });
  expect(trace).toMatchObject({ delivered: false, failure: "LESSON_INVALID", calls: 2 });
});

test("an overlong optional explanation goes for repair without invalidating the sentence", async () => {
  const draft = output(1);
  const original = draft.sentences[0].phrases[0].tokens[0];
  const definition_ja = original.definition_ja;
  Object.assign(original, { definition_ja: "あ".repeat(201) });
  const { trace, result } = await generate(draft, [{ fix0: { definition_ja } }]);
  expect(result.ok).toBe(true);
  expect(trace).toMatchObject({ calls: 2, omittedAids: 0, attempts: [{ remaining: 1 }, { kind: "patch", remaining: 0 }] });
});

test("repair matrix: the same locked text survives 225 combinations of lesson metadata", async () => {
  const { validateLesson } = await import("../../server/lesson/validate.ts");
  const { jlptLevels } = await import("../../shared/lesson/levels.ts");
  let checked = 0;
  for (const source of ["news", "story", "practice"] as const) {
    for (const level of jlptLevels) for (const supportLanguage of ["en", "sv", "de"]) {
      for (const sentenceCount of [3, 5, 10, 15, 20]) {
        const draft = output(sentenceCount);
        const first = draft.sentences[0].phrases[0];
        first.tokens.push({ ...first.tokens.at(-1)! });
        const fixed = normalizeDraft(draft);
        const result = validateLesson({
          id: "sample", createdAt: new Date().toISOString(), settings: settings({ source, level, supportLanguage, sentenceCount }),
          sources: source === "news" ? [{ url: "https://example.com", publisher: "Sample", published: "", title: "Test" }] : [],
          output: fixed.output, provenance: { generator: "test", promptVersion: "fixture", repaired: true },
        });
        if (!result.ok) throw new Error(result.issues.join(", "));
        expect(result.lesson.sentences.map(s => s.phrases.flatMap(p => p.tokens.map(t => t.text)).join("")))
          .toEqual(draft.sentences.map(s => s.text));
        checked++;
      }
    }
  }
  expect(checked).toBe(225);
});
