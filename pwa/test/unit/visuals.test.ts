import { describe, expect, test } from "vitest";
import { OpenAiClient } from "../../server/ai/openai.ts";
import { Pricing } from "../../server/usage/pricing.ts";
import { MockVisualPlanner, MockVisualProvider, OpenAiVisualPlanner, type PlanInput, parsePlanInput, sanitizePlan, visualId } from "../../server/visual/service.ts";
import type { Lexeme, Evidence } from "../../shared/learner/model.ts";
import { rate, retentionOutcomes } from "../../shared/learner/outcomes.ts";
import type { VisualPlan } from "../../shared/visual/model.ts";
import { sentenceRequest, withheld } from "../../src/app/visuals.ts";
import { fakeFetch, json } from "./fixtures.ts";

// Visual support foundations and retention measures: plans that keep only what was asked about, a labelled mock
// provider, content-derived image identities, deterministic assignment for the optional comparison, and outcome
// figures that separate unaided recall, transfer and image conditions.

const input: PlanInput = {
  lessonId: "l1",
  kind: "news",
  sentences: [
    { id: "s1", text: "日銀は金利を上げた。", translation: "The BoJ raised rates.", words: [{ tokenId: "s1w1", text: "日銀", meaning: "BoJ", pos: "proper-noun" }, { tokenId: "s1w2", text: "金利", meaning: "interest rate", pos: "noun" }] },
    { id: "s2", text: "円が上がった。", translation: "The yen rose.", words: [{ tokenId: "s2w1", text: "円", meaning: "yen", pos: "noun" }] },
  ],
};

describe("visual plans", () => {
  test("requests are bounded and well-formed", () => {
    expect(parsePlanInput(input).ok).toBe(true);
    expect(parsePlanInput({ ...input, sentences: [] }).ok).toBe(false);
    expect(parsePlanInput({ ...input, kind: "ads" }).ok).toBe(false);
    expect(parsePlanInput({ ...input, sentences: Array.from({ length: 21 }, () => input.sentences[0]) }).ok).toBe(false);
  });

  test("a plan keeps only judgments about the sentences and words sent, within the limits", () => {
    const plan = sanitizePlan(input, { sentences: [
      { sentence_id: "s1", helpful: true, group: "rates", style: "diagram", scene: "A rising line on a simple chart", words: [{ token_id: "s1w2", scene: "x" }, { token_id: "unknown", scene: "y" }, { token_id: "s1w1", scene: "" }] },
      { sentence_id: "s2", helpful: true, group: null, style: "illustration", scene: "   ", words: [] },
      { sentence_id: "s9", helpful: true, group: null, style: "illustration", scene: "foreign", words: [] },
    ] });
    expect(plan).toEqual([
      { sentenceId: "s1", helpful: true, group: "rates", style: "diagram", scene: "A rising line on a simple chart", words: [{ tokenId: "s1w2", scene: "x" }] },
      { sentenceId: "s2", helpful: false, group: null, style: null, scene: null, words: [] },
    ]);
    expect(sanitizePlan(input, "nonsense")).toBeNull();
  });

  test("the real planner's answer is sanitized; an unusable answer is an error, not a guess", async () => {
    const answer = (text: string) => json({ status: "completed", model: "gpt-test", output: [{ type: "message", content: [{ type: "output_text", text }] }], usage: { input_tokens: 800, output_tokens: 200 } });
    const pricing = new Pricing({ "openai:gpt-test:input": 2, "openai:gpt-test:output": 10 });
    const planner = (text: string) => new OpenAiVisualPlanner({ client: new OpenAiClient({ apiKey: "k", baseUrl: "https://example.invalid", fetch: fakeFetch([() => answer(text)]).fetch }), pricing, model: "gpt-test" });
    const ok = await planner(JSON.stringify({ sentences: [{ sentence_id: "s1", helpful: false, group: null, style: null, scene: null, words: [] }] })).plan(input);
    expect(ok.sentences.map(item => item.helpful)).toEqual([false, false]);
    expect(ok.costUsd).toBeCloseTo((800 * 2 + 200 * 10) / 1_000_000, 10);
    await expect(planner("not json").plan(input)).rejects.toThrow(/not usable/u);
    expect(planner("{}").estimate(input)).toBeGreaterThan(0);
  });

  test("the mock plans deterministically and the mock provider draws labelled placeholders, at no cost", async () => {
    const first = await new MockVisualPlanner().plan(input);
    expect(first).toEqual(await new MockVisualPlanner().plan(input));
    expect(first.model).toBe("mock");
    const provider = new MockVisualProvider();
    const image = await provider.generate({ scene: "A scene", style: "diagram", alt: "A scene" });
    expect(new TextDecoder().decode(image.bytes)).toContain("Mock illustration");
    expect(image).toMatchObject({ mimeType: "image/svg+xml", costUsd: 0 });
    expect(await visualId({ scene: "A scene", style: "diagram", alt: "x" }, "mock", "m")).toBe(await visualId({ scene: "A scene", style: "diagram", alt: "y" }, "mock", "m"));
    expect(await visualId({ scene: "A scene", style: "diagram", alt: "x" }, "mock", "m")).not.toBe(await visualId({ scene: "A scene", style: "illustration", alt: "x" }, "mock", "m"));
  });

  test("sentences of one group share the first sentence's image; assignment for the comparison is stable", async () => {
    const plan: VisualPlan = { lessonId: "l1", createdAt: "", assessedBy: "mock", costUsd: 0, sentences: [
      { sentenceId: "s1", helpful: true, group: "g", style: "diagram", scene: "first", words: [] },
      { sentenceId: "s2", helpful: true, group: "g", style: "illustration", scene: "second", words: [] },
      { sentenceId: "s3", helpful: false, group: null, style: null, scene: null, words: [] },
    ] };
    expect(sentenceRequest(plan, "s2")).toEqual({ scene: "first", style: "diagram", alt: "first" });
    expect(sentenceRequest(plan, "s3")).toBeUndefined();
    expect(await withheld("l1", "s1")).toBe(await withheld("l1", "s1"));
    const split = await Promise.all(Array.from({ length: 40 }, (_, index) => withheld("l1", `s${index}`)));
    expect(split.filter(Boolean).length).toBeGreaterThan(5);
    expect(split.filter(value => !value).length).toBeGreaterThan(5);
  });
});

describe("retention outcomes", () => {
  const lexeme = (id: string, met: string, sentenceId = "s1"): Lexeme => ({
    id: `lemma:${id}|x`, version: 2, basis: "lemma", lemma: id, lemmaReading: "x", firstSeenAt: met, lastSeenAt: met,
    senses: [{ id: `lemma:${id}|x#a`, gloss: "g", language: "en", status: "single", createdAt: met, occurrences: [{ lessonId: "l1", lessonTitle: "L", sentenceId, wordId: "w", surface: id, offset: 0, translation: "g", language: "en", sentence: "s", sentenceTranslation: "t", at: met }], encounters: 1, marked: false, markedAt: null, reviews: {} }],
  });
  const review = (id: string, at: string, rating: "again" | "good", extra: Record<string, unknown> = {}): Evidence => ({
    id: crypto.randomUUID(), at, subject: "sense", lexemeId: `lemma:${id}|x`, senseId: `lemma:${id}|x#a`, kind: "review", stage: "review", dimension: "meaning", rating, assisted: false, source: "self-assessed", ...extra,
  }) as Evidence;

  test("unaided recall by time since first met; assisted reviews are excluded; small numbers are not rates", () => {
    const lexemes = [lexeme("a", "2026-12-01T00:00:00.000Z"), lexeme("b", "2026-11-01T00:00:00.000Z", "s2")];
    const evidence: Evidence[] = [
      review("a", "2026-12-03T00:00:00.000Z", "good"),
      review("a", "2026-12-10T00:00:00.000Z", "again"),
      review("b", "2026-12-12T00:00:00.000Z", "good"),
      review("a", "2026-12-04T00:00:00.000Z", "good", { assisted: true }),
      review("a", "2026-12-01T05:00:00.000Z", "good"),
      review("a", "2026-12-05T00:00:00.000Z", "good", { dimension: "connected", novelContext: true }),
      { id: "t", at: "2026-12-01T00:00:00.000Z", subject: "sense", lexemeId: "lemma:a|x", senseId: "lemma:a|x#a", kind: "translation", stage: "listen", source: "observed" } as Evidence,
      { id: "u", at: "2026-12-01T00:00:00.000Z", subject: "unit", kind: "image-shown", lessonId: "l1", unitId: "s1", mode: "sentence", source: "observed" } as Evidence,
      { id: "v", at: "2026-11-01T00:00:00.000Z", subject: "unit", kind: "image-withheld", lessonId: "l1", unitId: "s2", mode: "sentence", source: "observed" } as Evidence,
    ];
    const outcomes = retentionOutcomes(lexemes, evidence);
    expect(outcomes.byInterval["1d"]).toEqual({ n: 2, recalled: 2 });
    expect(outcomes.byInterval["7d"]).toEqual({ n: 1, recalled: 0 });
    expect(outcomes.byInterval["30d"]).toEqual({ n: 1, recalled: 1 });
    expect(outcomes.assisted).toBe(1);
    expect(outcomes.translations).toBe(1);
    expect(outcomes.novel).toEqual({ n: 1, recalled: 1 });
    expect(outcomes.withImage.n).toBe(4);
    expect(outcomes.withoutImage).toEqual({ n: 1, recalled: 1 });
    expect(rate(outcomes.byInterval["1d"])).toBeNull();
    expect(rate({ n: 5, recalled: 4 })).toBe(0.8);
  });
});
