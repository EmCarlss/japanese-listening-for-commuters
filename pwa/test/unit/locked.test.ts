import { test, expect } from "vitest";
import { OpenAiClient } from "../../server/ai/openai.ts";
import { OpenAiLessonGenerator } from "../../server/lesson/generator.ts";
import { lockDraft } from "../../server/lesson/locked.ts";
import { Pricing } from "../../server/usage/pricing.ts";
import { fakeFetch, json, output, settings } from "./fixtures.ts";

function split(count: number) {
  const full = output(count);
  const editorial = { ...full, sentences: full.sentences.map(({ text }) => ({ text })) };
  const analysis = { sentences: full.sentences.map(({ translation, phrases }) => ({
    translation, phrases: phrases.map(({ translation, tokens }) => ({ translation, tokens })),
  })) };
  return { full, editorial, analysis };
}

function experiment(replies: unknown[], enabled = true) {
  const { fetch, calls } = fakeFetch(replies.map(value => () => json({
    status: "completed", model: "fake", usage: { input_tokens: 100, output_tokens: 200 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(value) }] }],
  })));
  const writer = new OpenAiLessonGenerator({
    client: new OpenAiClient({ apiKey: "test", baseUrl: "https://api.invalid/v1", fetch }),
    lessonModel: "gpt-6-luna", researchModel: "gpt-6-luna", lessonEffort: "low", researchEffort: "low",
    pricing: new Pricing(), maxRepairs: 1, maxSearchCalls: 1, researchFormat: "text", lockedExperiment: enabled,
  });
  const input = { id: "fixture", now: new Date(0), settings: settings(), onStage: () => {} };
  return { run: () => writer.generate(input), calls, estimate: writer.estimate(input.settings) };
}

test("single and two-stage fixtures produce identical lessons except provenance", async () => {
  const { editorial, analysis, full } = split(3);
  const single = experiment([full], false);
  const locked = experiment([editorial, analysis]);
  const a = await single.run(), b = await locked.run();
  if (!a.ok || !b.ok) throw new Error("Fixture should validate");
  expect({ ...b.lesson, provenance: a.lesson.provenance }).toEqual(a.lesson);
  expect(locked.calls).toHaveLength(2);
  expect(single.calls).toHaveLength(1);
  expect(locked.estimate).toBeGreaterThan(single.estimate);
  expect(b.lesson.provenance.promptVersion).toMatch(/locked/);
  expect(locked.calls[1].body).toMatchObject({ input: JSON.stringify(editorial.sentences), text: { format: { name: "lesson_analysis" } } });
});

test("bad editorial length stops before the analysis call", async () => {
  const e = experiment([split(2).editorial]);
  expect(await e.run()).toMatchObject({ ok: false, code: "LESSON_INVALID" });
  expect(e.calls).toHaveLength(1);
});

test("the analyst cannot replace the original or its speaker even through extra fields", () => {
  const { editorial, analysis } = split(3);
  const locked = lockDraft({ ...editorial, key_sentences: [1], sentences: editorial.sentences.map(s => ({ ...s, speaker: "先生" })) }, 3, true, 0);
  expect(locked?.merge(analysis)?.sentences[0].speaker).toBe("先生");
  Object.assign(analysis.sentences[0], { text: "別の文。", speaker: "新しい人" });
  expect(locked?.merge(analysis)).toBeUndefined();
});

test("a conflicting analysis never causes an editorial rewrite", async () => {
  const { editorial, analysis } = split(3);
  analysis.sentences[0].phrases[0].tokens[0].text = "0.5";
  const e = experiment([editorial, analysis, editorial]);
  expect(await e.run()).toMatchObject({ ok: false, code: "LESSON_INVALID" });
  expect(e.calls).toHaveLength(3);
  expect(e.calls[2].body).toMatchObject({ text: { format: { name: "lesson_corrections" } } });
});

test("a targeted response can restore a damaged segmentation to the locked original", async () => {
  const { editorial, analysis, full } = split(3);
  const clean = structuredClone(analysis.sentences[0].phrases[0]);
  analysis.sentences[0].phrases[0].tokens[0].text = "0.5";
  const e = experiment([editorial, analysis, { fix0: [{ ...clean, text: full.sentences[0].phrases[0].text }] }]);
  const result = await e.run();
  if (!result.ok) throw new Error(result.message);
  expect(result.lesson.sentences.map(s => s.text)).toEqual(editorial.sentences.map(s => s.text));
});
