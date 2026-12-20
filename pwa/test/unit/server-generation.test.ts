import { describe, expect, test } from "vitest";
import { OpenAiClient, parseResponse } from "../../server/ai/openai.ts";
import { groundResearch, normalizeUrl, OpenAiLessonGenerator } from "../../server/lesson/generator.ts";
import { LessonJobs } from "../../server/lesson/jobs.ts";
import { lessonSchema, writingSchema } from "../../server/lesson/schemas.ts";
import { writingInstructions } from "../../server/lesson/prompts.ts";
import { MockLessonGenerator } from "../../server/lesson/generator.ts";
import { openDatabase } from "../../server/db.ts";
import { UsageLedger } from "../../server/usage/ledger.ts";
import { Pricing } from "../../server/usage/pricing.ts";
import { fakeFetch, json, output, settings, today } from "./fixtures.ts";

const limits = { dailyUsd: 5, monthlyUsd: 50, dailyLessons: 10, concurrentLessons: 1, concurrentSpeech: 2 };

function responseBody(text: string, extra: { searches?: string[]; citations?: { url: string; title: string }[]; usage?: [number, number] } = {}) {
  return {
    status: "completed",
    model: "gpt-test",
    output: [
      ...(extra.searches ?? []).map(url => ({ type: "web_search_call", action: { type: "search", sources: [{ type: "url", url }] } })),
      { type: "message", content: [{ type: "output_text", text, annotations: (extra.citations ?? []).map(item => ({ type: "url_citation", ...item })) }] },
    ],
    usage: { input_tokens: extra.usage?.[0] ?? 1000, output_tokens: extra.usage?.[1] ?? 500 },
  };
}

function research(urls: string[]) {
  return {
    suitable: true,
    notes: null,
    stories: [{
      headline: "Central bank adjusts policy",
      summary: "A summary.",
      confirmed: ["A fact."],
      unconfirmed: [],
      event_date: today(),
      significance: "It matters.",
      sources: urls.map(url => ({ url, title: "Report", publisher: "Publisher", published: today() })),
    }],
  };
}

function generator(fetch: typeof globalThis.fetch, maxRepairs = 1, lessonModel = "gpt-6-luna") {
  return new OpenAiLessonGenerator({
    client: new OpenAiClient({ apiKey: "sk-test-not-real", baseUrl: "https://api.invalid/v1", fetch }),
    pricing: new Pricing(),
    researchModel: "gpt-6-luna",
    lessonModel,
    researchEffort: "low",
    lessonEffort: "low",
    researchFormat: "text",
    maxSearchCalls: 3,
    maxRepairs,
  });
}

const input = (value = settings()) => ({ id: "22222222-2222-4222-8222-222222222222", settings: value, now: new Date(), onStage: () => undefined });

describe("Responses API parsing", () => {
  test("text, citations, consulted sources, search calls and usage are extracted", () => {
    const parsed = parseResponse(responseBody("hello", { searches: ["https://a.example/1"], citations: [{ url: "https://b.example/2", title: "B" }] }) as never, "fallback");
    expect(parsed).toMatchObject({ text: "hello", consulted: ["https://a.example/1"], citations: [{ url: "https://b.example/2", title: "B" }], searchCalls: 1, usage: { inputTokens: 1000, outputTokens: 500 }, model: "gpt-test" });
  });
  test("refusals and truncation are errors that still report usage", () => {
    expect(() => parseResponse({ status: "completed", output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }] } as never, "m")).toThrow(/declined/);
    expect(() => parseResponse({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] } as never, "m")).toThrow(/max_output_tokens/);
  });
  test("cached input and reasoning are reported without counting reasoning twice", () => {
    const body = responseBody("ok");
    body.usage = { ...body.usage, input_tokens_details: { cached_tokens: 300, cache_write_tokens_details: { ttl_30m_tokens: 100, ttl_12h_tokens: 50 } }, output_tokens_details: { reasoning_tokens: 200 } } as never;
    expect(parseResponse(body as never, "m").usage).toMatchObject({ inputTokens: 1000, cachedInputTokens: 300, cacheWrite30mTokens: 100, cacheWrite12hTokens: 50, outputTokens: 500, reasoningTokens: 200 });
  });
  test("a completed answer without usage is not reported as free", () => {
    const body = responseBody("ok");
    expect(() => parseResponse({ ...body, usage: undefined } as never, "m")).toThrow(/no usable token usage/);
    expect(() => parseResponse({ ...body, output: [] } as never, "m")).toThrow(/no answer text/);
  });
});

describe("source grounding", () => {
  test("only sources the web search actually retrieved, inside the window, survive", () => {
    const brief = research(["https://www.news.example/story/?utm_source=x", "https://invented.example/nope"]);
    const { brief: grounded, dropped } = groundResearch(brief, settings({ source: "week" }), ["https://news.example/story"]);
    expect(grounded.stories[0].sources.map(source => source.url)).toEqual(["https://www.news.example/story/?utm_source=x"]);
    expect(dropped).toBe(1);
    const stale = research(["https://news.example/old"]);
    stale.stories[0].sources[0].published = "2001-01-01";
    expect(groundResearch(stale, settings({ source: "week" }), ["https://news.example/old"]).brief.stories).toHaveLength(0);
    expect(normalizeUrl("https://WWW.Example.com/a/#frag")).toBe("example.com/a");
  });
});

describe("OpenAI lesson generation with a fake provider", () => {
  test("Luna reservations include bounded news search and an explicitly selected Terra lesson costs more", () => {
    const fetch = fakeFetch([]).fetch;
    const luna = generator(fetch);
    const terraLesson = generator(fetch, 1, "gpt-6.1-terra");
    const oneNews = settings({ source: "week", sentenceCount: 1 });
    expect(luna.estimate(oneNews)).toBeCloseTo(0.0471375, 9);
    expect(terraLesson.estimate(oneNews)).toBeGreaterThan(luna.estimate(oneNews));
    expect(luna.estimate(settings({ source: "topic", sentenceCount: 1 }))).toBeCloseTo(0.0091375, 9);
  });

  test("a news lesson is researched with web search, written with a strict schema and grounded in retrieved sources", async () => {
    const url = "https://news.example/story";
    const { fetch, calls } = fakeFetch([
      () => json(responseBody(JSON.stringify(research([url, "https://invented.example/x"])), { searches: [url] })),
      () => json(responseBody(JSON.stringify({ ...output(3), stories_used: [0] }))),
    ]);
    const outcome = await generator(fetch).generate(input(settings({ source: "week" })));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.lesson.sources.map(source => source.url)).toEqual([url]);
    expect(outcome.lesson.provenance).toMatchObject({ generator: "openai", researchModel: "gpt-6-luna", lessonModel: "gpt-test", repaired: false });
    const [first, second] = calls.map(call => call.body as Record<string, unknown>);
    expect(first).toMatchObject({ model: "gpt-6-luna", store: false, tools: [{ type: "web_search" }], tool_choice: "required", include: ["web_search_call.action.sources"], max_tool_calls: 3 });
    expect(first).not.toHaveProperty("text.format");
    expect(second).toMatchObject({ model: "gpt-6-luna", store: false, text: { format: { type: "json_schema", strict: true } } });
    expect(second).not.toHaveProperty("tools");
    expect(String(calls[0].init.headers && (calls[0].init.headers as Record<string, string>).authorization)).toBe("Bearer sk-test-not-real");
    expect(outcome.costUsd).toBeGreaterThan(0);
  });

  test("topic lessons make no web search", async () => {
    const { fetch, calls } = fakeFetch([() => json(responseBody(JSON.stringify(output(3))))]);
    const outcome = await generator(fetch).generate(input());
    expect(outcome.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].body).not.toHaveProperty("tools");
  });

  test("an invalid draft is repaired once with every problem listed, then accepted", async () => {
    const broken = output(2);
    const { fetch, calls } = fakeFetch([
      () => json(responseBody(JSON.stringify(broken))),
      () => json(responseBody(JSON.stringify(output(3)))),
    ]);
    const outcome = await generator(fetch).generate(input());
    expect(outcome.ok && outcome.lesson.provenance.repaired).toBe(true);
    expect(String((calls[1].body as { input: string }).input)).toMatch(/has 2 sentences, but 3 were requested/);
  });

  test("both drafts must have exactly ten sentences, even when repairing a definition and pronunciation", async () => {
    const broken = output(11);
    Object.assign(broken.sentences[0].phrases[0].tokens[0], { pronunciation: "日本", definition_ja: "国々のこと。" });
    const { fetch, calls } = fakeFetch([
      () => json(responseBody(JSON.stringify(broken))),
      () => json(responseBody(JSON.stringify(output(10)))),
    ]);
    const result = await generator(fetch).generate(input(settings({ sentenceCount: 10 })));
    expect(result.ok && result.lesson.sentences).toHaveLength(10);
    expect(calls).toHaveLength(2);
    for (const { body } of calls) {
      expect(body).toMatchObject({ text: { format: { strict: true, schema: { properties: {
        sentences: { minItems: 10, maxItems: 10 },
      } } } } });
    }
    const repair = (calls[1].body as { input: string }).input;
    expect(repair).toContain("has 11 sentences, but 10 were requested");
    expect(repair).toContain("must be written in katakana");
    expect(repair).toContain('gives no reading for "国々"');
  });

  test("a repair that adds an eleventh sentence does not discard an otherwise valid ten-sentence draft", async () => {
    const original = output(10);
    Object.assign(original.sentences[0].phrases[0].tokens[0], { pronunciation: "invalid", definition_ja: "国々のこと。" });
    const revision = output(11);
    revision.sentences[0].translation = "From the rejected version";
    const { fetch, calls } = fakeFetch([
      () => json(responseBody(JSON.stringify(original))),
      () => json(responseBody(JSON.stringify(revision))),
    ]);
    const result = await generator(fetch).generate(input(settings({ sentenceCount: 10 })));
    if (!result.ok) throw new Error(result.message);
    expect(result.lesson.sentences.map(s => s.translation)).toEqual(original.sentences.map(s => s.translation));
    expect(result.lesson.provenance).toMatchObject({ repaired: false, omittedAids: 2 });
    const word = result.lesson.sentences[0].phrases[0].tokens[0];
    expect(word).not.toHaveProperty("pronunciation");
    expect(word).not.toHaveProperty("definition");
    expect(calls).toHaveLength(2);
  });

  test("the fallback keeps the original news sources when a rejected revision refers to a different report", async () => {
    const urls = ["https://news.example/first", "https://news.example/second"];
    const brief = research([urls[0]]);
    brief.stories.push(research([urls[1]]).stories[0]);
    const original = { ...output(10), stories_used: [0] };
    Object.assign(original.sentences[0].phrases[0].tokens[0], { definition_ja: "国々のこと。" });
    const { fetch, calls } = fakeFetch([
      () => json(responseBody(JSON.stringify(brief), { searches: urls })),
      () => json(responseBody(JSON.stringify(original))),
      () => json(responseBody(JSON.stringify({ ...output(11), stories_used: [1] }))),
    ]);
    const result = await generator(fetch).generate(input(settings({ source: "week", sentenceCount: 10 })));
    if (!result.ok) throw new Error(result.message);
    expect(result.lesson.sources.map(s => s.url)).toEqual([urls[0]]);
    expect(result.lesson.sentences).toHaveLength(10);
    expect(calls).toHaveLength(3);
  });

  test("the count is scoped to the request and story-specific speaker data is preserved", () => {
    const story = writingSchema(true, 5);
    const news = writingSchema(false, 10);
    expect(story.schema.properties.sentences).toMatchObject({
      minItems: 5, maxItems: 5, items: { properties: { speaker: expect.anything() } },
    });
    expect(news.schema.properties.sentences).toMatchObject({ minItems: 10, maxItems: 10 });
    expect(lessonSchema.properties.sentences).not.toHaveProperty("minItems");
  });

  test("two overlong drafts are rejected, never truncated to the requested length", async () => {
    const { fetch, calls } = fakeFetch([() => json(responseBody(JSON.stringify(output(11))))]);
    const result = await generator(fetch).generate(input(settings({ sentenceCount: 10 })));
    expect(result).toMatchObject({ ok: false, code: "LESSON_INVALID" });
    expect(calls).toHaveLength(2);
  });

  test("the strict schema requires every learning aid on every token", () => {
    type Schema = { required: string[]; properties: Record<string, Schema & { anyOf?: unknown[] }>; items: Schema; additionalProperties: boolean };
    const token = (lessonSchema as unknown as Schema).properties.sentences.items.properties.phrases.items.properties.tokens.items;
    expect(token.additionalProperties).toBe(false);
    expect(token.required).toEqual(["text", "reading", "romaji", "meaning", "lemma", "lemma_reading", "pronunciation", "pos", "definition_ja"]);
    expect(token.properties.pos.anyOf).toHaveLength(2);
    expect(token.properties.pronunciation.anyOf).toEqual([{ type: "string", pattern: "^[ァ-ヴー]+$" }, { type: "null" }]);
  });

  test("the writing instructions ask for Japanese-only definitions at the learner's level", () => {
    const text = writingInstructions(settings({ learnerLevel: "beginner" }));
    expect(text).toMatch(/definition_ja/);
    expect(text).toMatch(/N5–N4/);
    expect(text).toMatch(/never use the support language/);
    expect(writingInstructions(settings())).toMatch(/N4–N3/);
  });

  test("a pronunciation problem is sent for a field-only repair", async () => {
    const draft = output(3);
    (draft.sentences[0].phrases[0].tokens[0] as Record<string, unknown>).pronunciation = "ニポンギンコー";
    const pronunciation = output(3).sentences[0].phrases[0].tokens[0].pronunciation;
    const { fetch, calls } = fakeFetch([() => json(responseBody(JSON.stringify(draft))), () => json(responseBody(JSON.stringify({ fix0: { pronunciation } })))]);
    const outcome = await generator(fetch).generate(input());
    expect(outcome.ok && outcome.lesson.provenance.repaired).toBe(true);
    expect(String((calls[1].body as { input: string }).input)).toMatch(/pronunciation: "ニポンギンコー" has 7 morae/);
  });

  test("a lesson whose only remaining problems are learning aids is kept, without those aids", async () => {
    const draft = output(3);
    (draft.sentences[0].phrases[0].tokens[0] as Record<string, unknown>).definition_ja = "日本の銀行。";
    const { fetch, calls } = fakeFetch([() => json(responseBody(JSON.stringify(draft)))]);
    const outcome = await generator(fetch, 1).generate(input());
    expect(calls).toHaveLength(2);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      const first = outcome.lesson.sentences[0].phrases[0].tokens[0];
      expect(first.kind === "word" && first.definition).toBeUndefined();
      expect(outcome.lesson.provenance.omittedAids).toBe(1);
    }
  });

  test("a lesson that stays invalid fails without further calls", async () => {
    const { fetch, calls } = fakeFetch([() => json(responseBody(JSON.stringify(output(2))))]);
    const outcome = await generator(fetch, 1).generate(input());
    expect(outcome).toMatchObject({ ok: false, code: "LESSON_INVALID" });
    expect(calls).toHaveLength(2);
  });

  test("news that cannot be verified is refused, not invented", async () => {
    const { fetch } = fakeFetch([() => json(responseBody(JSON.stringify(research(["https://invented.example/x"])), { searches: ["https://other.example/y"] }))]);
    expect(await generator(fetch).generate(input(settings({ source: "today" })))).toMatchObject({ ok: false, code: "NO_VERIFIED_NEWS" });
  });

  test("provider errors are reported with the right charge certainty", async () => {
    const auth = await generator(fakeFetch([() => json({ error: { code: "invalid_api_key" } }, 401)]).fetch).generate(input());
    expect(auth).toMatchObject({ ok: false, code: "PROVIDER_AUTH", costUsd: 0 });
    const model = await generator(fakeFetch([() => json({ error: { code: "model_not_found" } }, 400)]).fetch).generate(input());
    expect(model).toMatchObject({ ok: false, code: "PROVIDER_REJECTED", costUsd: 0 });
    const limited = await generator(fakeFetch([() => json({ error: { code: "rate_limit_exceeded" } }, 429)]).fetch).generate(input());
    expect(limited).toMatchObject({ ok: false, code: "PROVIDER_RATE_LIMIT", costUsd: 0 });
    const outage = await generator(fakeFetch([() => json({}, 503)]).fetch).generate(input());
    expect(outage).toMatchObject({ ok: false, code: "PROVIDER_UNAVAILABLE" });
    expect(outage.ok === false && outage.costUsd).toBeGreaterThan(0);
    const offline = await generator((async () => {
      throw new TypeError("fetch failed");
    }) as never).generate(input());
    expect(offline).toMatchObject({ ok: false, code: "PROVIDER_NETWORK" });
  });

  test("the worst-case estimate covers research, writing and repairs", () => {
    const fetch = fakeFetch([]).fetch;
    expect(generator(fetch).estimate(settings({ source: "week", sentenceCount: 20 }))).toBeGreaterThan(generator(fetch).estimate(settings({ sentenceCount: 20 })));
    expect(generator(fetch, 1).estimate(settings())).toBeGreaterThan(generator(fetch, 0).estimate(settings()));
  });
});

describe("lesson jobs", () => {
  test("the same idempotency key returns the same job and never generates twice", async () => {
    const db = openDatabase(":memory:");
    const ledger = new UsageLedger(db, limits);
    let runs = 0;
    const counting = new MockLessonGenerator(0);
    const original = counting.generate.bind(counting);
    counting.generate = async value => {
      runs++;
      return original(value);
    };
    const jobs = new LessonJobs(db, ledger, counting);
    const body = { idempotencyKey: "3f2b8c1a-1d2e-4f3a-9b4c-5d6e7f8a9b0c", settings: settings() };
    const first = await jobs.create("owner", body);
    expect(first).toMatchObject({ ok: true, status: 202 });
    if (!first.ok) return;
    await jobs.settled(first.job.id);
    const again = await jobs.create("owner", body);
    expect(again).toMatchObject({ ok: true, status: 200, job: { id: first.job.id, stage: "done" } });
    expect(runs).toBe(1);
    const changed = await jobs.create("owner", { ...body, settings: settings({ sentenceCount: 4 }) });
    expect(changed).toMatchObject({ ok: false, status: 409, code: "IDEMPOTENCY_MISMATCH" });
    expect(jobs.get("someone-else", first.job.id)).toBeUndefined();
  });

  test("jobs interrupted by a restart are failed explicitly", async () => {
    const db = openDatabase(":memory:");
    db.prepare("INSERT INTO lesson_jobs (id, owner, idempotency_key, request_hash, stage, created_at, updated_at) VALUES ('44444444-4444-4444-8444-444444444444', 'owner', 'k', 'h', 'writing', 0, 0)").run();
    const jobs = new LessonJobs(db, new UsageLedger(db, limits), new MockLessonGenerator(0));
    jobs.recover();
    expect(jobs.get("owner", "44444444-4444-4444-8444-444444444444")).toMatchObject({ stage: "failed", error: { code: "INTERRUPTED" } });
  });

  test("invalid settings and keys are rejected before any cost", async () => {
    const db = openDatabase(":memory:");
    const jobs = new LessonJobs(db, new UsageLedger(db, limits), new MockLessonGenerator(0));
    expect(await jobs.create("owner", { idempotencyKey: "not-a-uuid", settings: settings() })).toMatchObject({ ok: false, status: 400 });
    expect(await jobs.create("owner", { idempotencyKey: "3f2b8c1a-1d2e-4f3a-9b4c-5d6e7f8a9b0c", settings: { ...settings(), sentenceCount: 0 } })).toMatchObject({ ok: false, code: "INVALID_SETTINGS" });
  });
});
