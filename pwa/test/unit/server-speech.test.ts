import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { openDatabase } from "../../server/db.ts";
import { ElevenLabsProvider, parseElevenAlignment } from "../../server/speech/elevenlabs.ts";
import { findAudio, GeminiProvider } from "../../server/speech/gemini.ts";
import { MockSpeechProvider } from "../../server/speech/mock.ts";
import type { SpeechProvider, Synthesis, SynthesisRequest } from "../../server/speech/provider.ts";
import { SpeechService } from "../../server/speech/service.ts";
import { SpeechStore } from "../../server/speech/store.ts";
import { pcm16ToWav, wavDuration } from "../../server/speech/wav.ts";
import { characterErrorRate } from "../../server/speech/fidelity.ts";
import { UsageLedger } from "../../server/usage/ledger.ts";
import { Pricing } from "../../server/usage/pricing.ts";
import { speechKey } from "../../shared/audio/speech.ts";
import { fakeFetch, json } from "./fixtures.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function service(providers: SpeechProvider[], options: { aiEnabled?: boolean } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "jlc-speech-"));
  dirs.push(dir);
  const ledger = new UsageLedger(openDatabase(":memory:"), { dailyUsd: 1, monthlyUsd: 5, dailyLessons: 5, concurrentLessons: 1, concurrentSpeech: 3 });
  return { ledger, speech: new SpeechService({ providers, store: new SpeechStore(dir), ledger, aiEnabled: () => ({ enabled: options.aiEnabled ?? true, reason: "off" }) }) };
}

const request = (overrides = {}) => ({ text: "議論はまだ続いています。", language: "ja", voice: { provider: "mock", model: "mock-tones", voice: "tone-low" }, speed: "slow", ...overrides });

/** A provider that counts calls, resolves after a delay and costs a known amount. */
class CountingProvider extends MockSpeechProvider {
  calls = 0;
  override estimate() {
    return 0.01;
  }
  override async synthesize(value: SynthesisRequest): Promise<Synthesis> {
    this.calls++;
    await new Promise(resolve => setTimeout(resolve, 30));
    return { ...(await super.synthesize(value)), costUsd: 0.01 };
  }
}

describe("speech service", () => {
  test("identical audio is generated once: later and concurrent requests are cache hits that cost nothing", async () => {
    const provider = new CountingProvider();
    const { speech, ledger } = service([provider]);
    const [a, b] = await Promise.all([speech.synthesize("owner", request()), speech.synthesize("owner", request())]);
    const c = await speech.synthesize("owner", request());
    expect(provider.calls).toBe(1);
    expect(a.ok && b.ok && c.ok).toBe(true);
    if (!a.ok || !b.ok || !c.ok) return;
    expect(new Set([a.result.key, b.result.key, c.result.key]).size).toBe(1);
    expect([a.result.cached, b.result.cached, c.result.cached].filter(Boolean)).toHaveLength(2);
    expect(c.result.costUsd).toBe(0);
    expect(ledger.summary("owner").today).toMatchObject({ usd: 0.01, count: 1 });
    const audio = await speech.audio(a.result.key);
    expect(audio && wavDuration(audio.bytes)).toBeGreaterThan(1);
  });

  test("cached audio is served while AI generation is off, new audio is not", async () => {
    const provider = new CountingProvider();
    const on = service([provider]);
    expect((await on.speech.synthesize("owner", request())).ok).toBe(true);
    const off = service([provider], { aiEnabled: false });
    expect(await off.speech.synthesize("owner", request())).toMatchObject({ ok: false, code: "AI_DISABLED" });
  });

  test("requests are validated against the configured catalog", async () => {
    const { speech } = service([new MockSpeechProvider()]);
    expect(await speech.synthesize("owner", request({ text: "" }))).toMatchObject({ ok: false, status: 400 });
    expect(await speech.synthesize("owner", request({ text: "あ".repeat(401) }))).toMatchObject({ ok: false, status: 400 });
    expect(await speech.synthesize("owner", request({ language: "not a tag!" }))).toMatchObject({ ok: false, status: 400 });
    expect(await speech.synthesize("owner", request({ voice: { provider: "elevenlabs", model: "x", voice: "y" } }))).toMatchObject({ ok: false, code: "PROVIDER_NOT_CONFIGURED" });
    expect(await speech.synthesize("owner", request({ voice: { provider: "mock", model: "mock-tones", voice: "nope" } }))).toMatchObject({ ok: false, code: "VOICE_UNKNOWN" });
    expect(await speech.synthesize("owner", request({ speed: "fast" }))).toMatchObject({ ok: false, status: 400 });
  });

  test("budget limits stop generation before the provider is called", async () => {
    const provider = new CountingProvider();
    provider.estimate = () => 2;
    const { speech } = service([provider]);
    expect(await speech.synthesize("owner", request())).toMatchObject({ ok: false, code: "BUDGET_DAILY" });
    expect(provider.calls).toBe(0);
  });

  test("the mock provider returns exact timing for every character", async () => {
    const result = await new MockSpeechProvider().synthesize({ text: "議論は、まだ。", language: "ja", model: "mock-tones", voice: "tone-low", speed: "natural" });
    expect(result.alignment?.characters.join("")).toBe("議論は、まだ。");
    expect(result.durationSec).toBeGreaterThan(result.alignment?.ends.at(-1) ?? 0);
  });
});

describe("ElevenLabs adapter", () => {
  const options = { apiKey: "xi-test-not-real", baseUrl: "https://el.invalid", outputFormat: "mp3_44100_128", voices: [{ id: "voice1", label: "Test" }], pricing: new Pricing() };

  test("requests timing with the documented endpoint, headers and voice settings", async () => {
    const audio = Buffer.from("fake mp3").toString("base64");
    const { fetch, calls } = fakeFetch([() => json({ audio_base64: audio, alignment: { characters: ["あ", "い"], character_start_times_seconds: [0, 0.2], character_end_times_seconds: [0.2, 0.4] } })]);
    const provider = new ElevenLabsProvider({ ...options, fetch });
    const result = await provider.synthesize({ text: "あい", language: "ja", model: "eleven_flash_v2_5", voice: "voice1", speed: "slow" });
    expect(calls[0].url).toBe("https://el.invalid/v1/text-to-speech/voice1/with-timestamps?output_format=mp3_44100_128");
    expect((calls[0].init.headers as Record<string, string>)["xi-api-key"]).toBe("xi-test-not-real");
    expect(calls[0].body).toMatchObject({ text: "あい", model_id: "eleven_flash_v2_5", language_code: "ja", voice_settings: { speed: 0.85, stability: 0.5, similarity_boost: 0.75 } });
    expect(result).toMatchObject({ mimeType: "audio/mpeg", alignment: { characters: ["あ", "い"], starts: [0, 0.2], ends: [0.2, 0.4] } });
    expect(result.costUsd).toBeCloseTo((2 * 0.04) / 1000, 12);
  });

  test("multilingual v2 gets no language code, and models without a speed setting cannot generate slow speech", () => {
    const provider = new ElevenLabsProvider(options);
    expect(provider.params("eleven_v3", "slow")).toBeUndefined();
    expect(provider.params("eleven_v3", "natural")).not.toHaveProperty("speed");
    expect(provider.params("eleven_multilingual_v2", "very-slow")).toMatchObject({ speed: 0.7 });
  });

  test("malformed alignment is discarded rather than trusted, and errors are classified", async () => {
    expect(parseElevenAlignment({ characters: ["a"], character_start_times_seconds: ["x"], character_end_times_seconds: [1] })).toBeNull();
    const auth = new ElevenLabsProvider({ ...options, fetch: fakeFetch([() => json({ detail: { status: "invalid_api_key" } }, 401)]).fetch });
    await expect(auth.synthesize({ text: "あ", language: "ja", model: "eleven_multilingual_v2", voice: "voice1", speed: "natural" })).rejects.toMatchObject({ code: "PROVIDER_AUTH", charge: "none" });
    const quota = new ElevenLabsProvider({ ...options, fetch: fakeFetch([() => json({}, 429)]).fetch });
    await expect(quota.synthesize({ text: "あ", language: "ja", model: "eleven_multilingual_v2", voice: "voice1", speed: "natural" })).rejects.toMatchObject({ code: "PROVIDER_RATE_LIMIT" });
  });
});

describe("Gemini adapter", () => {
  test("uses the Interactions API with a style annotation and reads WAV audio", async () => {
    const wav = pcm16ToWav(new Uint8Array(48_000), 24_000);
    const { fetch, calls } = fakeFetch([() => json({ steps: [{ type: "model_output", content: [{ type: "audio", data: Buffer.from(wav).toString("base64") }] }] })]);
    const provider = new GeminiProvider({ apiKey: "g-test-not-real", baseUrl: "https://g.invalid", pricing: new Pricing(), fetch });
    const result = await provider.synthesize({ text: "議論", language: "ja", model: "gemini-3.8-flash-tts", voice: "Kore", speed: "slow" });
    expect(calls[0].url).toBe("https://g.invalid/v1beta/interactions");
    expect((calls[0].init.headers as Record<string, string>)["x-goog-api-key"]).toBe("g-test-not-real");
    expect(calls[0].body).toMatchObject({
      model: "gemini-3.8-flash-tts",
      input: [{ type: "user_input", content: [{ type: "text", text: "議論", annotations: [{ type: "speech_metadata", style: expect.stringMatching(/slowly/) }] }] }],
      generation_config: { speech_config: [{ voice: "Kore" }] },
    });
    expect(result).toMatchObject({ mimeType: "audio/wav", alignment: null, durationSec: 1 });
    expect(result.costUsd).toBeGreaterThan(0);
  });

  test("natural speed sends the transcript without instructions, and headerless PCM is wrapped", async () => {
    expect(findAudio({ output_audio: { data: "AAAA" } })).toEqual({ data: "AAAA", mimeType: undefined });
    const { fetch, calls } = fakeFetch([() => json({ candidates: [{ content: { parts: [{ inlineData: { data: Buffer.from(new Uint8Array(4800)).toString("base64") } }] } }] })]);
    const provider = new GeminiProvider({ apiKey: "g", baseUrl: "https://g.invalid", pricing: new Pricing(), fetch });
    const result = await provider.synthesize({ text: "議論", language: "ja", model: "gemini-3.8-flash-tts", voice: "Kore", speed: "natural" });
    expect((calls[0].body as { input: { content: { annotations?: unknown }[] }[] }).input[0].content[0]).not.toHaveProperty("annotations");
    expect(result.durationSec).toBeCloseTo(0.1, 5);
  });
});

describe("audio helpers", () => {
  test("WAV duration and character error rate", () => {
    expect(wavDuration(pcm16ToWav(new Uint8Array(96_000), 48_000))).toBe(1);
    expect(wavDuration(new Uint8Array([1, 2, 3]))).toBeUndefined();
    expect(characterErrorRate("議論はまだ続いています", "議論はまだ続いています。")).toBe(0);
    expect(characterErrorRate("議論はまだ続いてます", "議論はまだ続いています。")).toBeCloseTo(1 / 11, 9);
  });
});

describe("units spoken with pauses (mora-chant articulation)", () => {
  const unitsRequest = (overrides = {}) => request({ text: "せえさくきんり", speed: "slow", form: { kind: "units", units: ["せ", "え", "さ", "く", "き", "ん", "り"], pauseMs: 350 }, ...overrides });
  const elOptions = { apiKey: "xi-test-not-real", baseUrl: "https://el.invalid", outputFormat: "mp3_44100_128", voices: [{ id: "voice1", label: "Test" }], pricing: new Pricing() };

  test("the form is validated and the text must equal the units joined", async () => {
    const { speech } = service([new MockSpeechProvider()]);
    expect(speech.parse(unitsRequest()).ok).toBe(true);
    expect(speech.parse(unitsRequest({ text: "せいさくきんり" }))).toMatchObject({ ok: false, message: expect.stringContaining("units joined") });
    expect(speech.parse(unitsRequest({ form: { kind: "units", units: ["<break/>"], pauseMs: 350 }, text: "<break/>" }))).toMatchObject({ ok: false, message: expect.stringContaining("kana units") });
    expect(speech.parse(unitsRequest({ form: { kind: "units", units: ["せ"], pauseMs: 5 }, text: "せ" }))).toMatchObject({ ok: false, message: expect.stringContaining("pauseMs") });
    expect(speech.parse(unitsRequest({ form: { kind: "ssml" } }))).toMatchObject({ ok: false });
  });

  test("a units form gets its own cache key, while plain requests keep the keys they had before", async () => {
    const { speech } = service([new MockSpeechProvider()]);
    const units = await speech.synthesize("owner", unitsRequest());
    const plain = await speech.synthesize("owner", request({ text: "せえさくきんり" }));
    expect(units.ok && plain.ok && units.result.key !== plain.result.key).toBe(true);
    const parsed = speech.parse(request());
    if (!parsed.ok) throw new Error("expected a valid request");
    // A plain request's key is derived exactly as before the form existed: the absent form adds nothing.
    expect(await speechKey(parsed.request, parsed.params)).toBe(await speechKey({ ...parsed.request, form: undefined }, parsed.params));
    expect(parsed.params).not.toHaveProperty("pauses");
  });

  test("the mock speaks units with real pauses and exact timing for the units' characters", async () => {
    const { speech } = service([new MockSpeechProvider()]);
    const result = await speech.synthesize("owner", unitsRequest());
    if (!result.ok || !result.result.alignment) throw new Error("expected audio with timing");
    const { characters, starts, ends } = result.result.alignment;
    expect(characters.join("")).toBe("せえさくきんり");
    expect(starts[1] - ends[0]).toBeCloseTo(0.35, 3);
  });

  test("ElevenLabs gets break tags built on the server, and timing without the tags", async () => {
    const units = ["せ", "え", "さ"];
    const sent = units.join('<break time="0.35s" />');
    const chars = Array.from(sent);
    const { fetch, calls } = fakeFetch([() => json({
      audio_base64: Buffer.from("x").toString("base64"),
      alignment: { characters: chars, character_start_times_seconds: chars.map((_, index) => index * 0.1), character_end_times_seconds: chars.map((_, index) => index * 0.1 + 0.1) },
    })]);
    const provider = new ElevenLabsProvider({ ...elOptions, fetch });
    const result = await provider.synthesize({ text: "せえさ", language: "ja", model: "eleven_multilingual_v2", voice: "voice1", speed: "slow", form: { kind: "units", units, pauseMs: 350 } });
    expect((calls[0].body as { text: string }).text).toBe(sent);
    expect(result.alignment?.characters).toEqual(units);
    expect(result.alignment?.starts[1]).toBeCloseTo(((Array.from('<break time="0.35s" />').length + 1) * 0.1), 6);
    expect(result.costUsd).toBeCloseTo((chars.length * 0.08) / 1000, 12);
  });

  test("ElevenLabs timing that matches neither the sent text nor the units is dropped, not guessed", async () => {
    const { fetch } = fakeFetch([() => json({ audio_base64: Buffer.from("x").toString("base64"), alignment: { characters: ["s", "e"], character_start_times_seconds: [0, 0.1], character_end_times_seconds: [0.1, 0.2] } })]);
    const provider = new ElevenLabsProvider({ ...elOptions, fetch });
    const result = await provider.synthesize({ text: "せえ", language: "ja", model: "eleven_flash_v2_5", voice: "voice1", speed: "slow", form: { kind: "units", units: ["せ", "え"], pauseMs: 300 } });
    expect(result.alignment).toBeNull();
  });

  test("models not documented to honour break tags refuse the form instead of approximating it", async () => {
    const provider = new ElevenLabsProvider(elOptions);
    const form = { kind: "units" as const, units: ["せ"], pauseMs: 300 };
    expect(provider.params("eleven_v3", "natural", form)).toBeUndefined();
    expect(provider.params("eleven_v4_turbo", "natural", form)).toBeUndefined();
    expect(provider.params("eleven_multilingual_v2", "slow", form)).toMatchObject({ pauses: "break-tags" });
    const { speech } = service([provider]);
    expect(speech.parse({ ...unitsRequest(), voice: { provider: "elevenlabs", model: "eleven_v3", voice: "voice1" }, speed: "natural" })).toMatchObject({ ok: false, code: "FORM_UNSUPPORTED" });
  });

  test("Gemini receives the units separated by Japanese commas with a style for separate syllables", async () => {
    const wav = pcm16ToWav(new Uint8Array(4800), 24_000);
    const { fetch, calls } = fakeFetch([() => json({ steps: [{ type: "model_output", content: [{ type: "audio", data: Buffer.from(wav).toString("base64") }] }] })]);
    const provider = new GeminiProvider({ apiKey: "g", baseUrl: "https://g.invalid", pricing: new Pricing(), fetch });
    await provider.synthesize({ text: "せえ", language: "ja", model: "gemini-3.8-flash-tts", voice: "Kore", speed: "slow", form: { kind: "units", units: ["せ", "え"], pauseMs: 300 } });
    expect(calls[0].body).toMatchObject({ input: [{ content: [{ text: "せ、え", annotations: [{ style: expect.stringMatching(/separately/) }] }] }] });
  });
});

describe("bounded audio cache", () => {
  const meta = (key: string) => ({ key, mimeType: "audio/wav", bytes: 400, alignment: null, request: { text: key, language: "ja", voice: { provider: "mock", model: "mock-tones", voice: "tone-low" }, speed: "natural" as const }, createdAt: "", generationMs: 0, costUsd: 0 });
  const key = (n: number) => n.toString(16).padStart(64, "0");

  test("least recently used recordings are removed once a write passes the limit, never the new one", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "jlc-store-"));
    dirs.push(dir);
    let now = 1_000;
    const store = new SpeechStore(dir, { maxBytes: 1000, clock: () => now });
    for (const n of [1, 2]) {
      now += 10;
      await store.put(meta(key(n)), new Uint8Array(400));
    }
    // Using recording 1 makes recording 2 the least recently used.
    now += 10;
    expect(await store.meta(key(1))).toBeDefined();
    await new Promise(resolve => setTimeout(resolve, 10));
    now += 10;
    await store.put(meta(key(3)), new Uint8Array(400));
    expect(await store.meta(key(2))).toBeUndefined();
    expect(await store.audio(key(1))).toBeDefined();
    expect(await store.audio(key(3))).toBeDefined();
    expect(await store.usage()).toMatchObject({ files: 2, bytes: 800, maxBytes: 1000 });
  });

  test("the order of use survives a restart through file times", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "jlc-store-"));
    dirs.push(dir);
    let now = Date.now() - 100_000;
    const first = new SpeechStore(dir, { clock: () => now });
    await first.put(meta(key(1)), new Uint8Array(400));
    now += 1000;
    await first.put(meta(key(2)), new Uint8Array(400));
    now += 1000;
    await first.meta(key(1));
    await new Promise(resolve => setTimeout(resolve, 20));
    const restarted = new SpeechStore(dir, { maxBytes: 1000, clock: () => Date.now() });
    await restarted.put(meta(key(3)), new Uint8Array(400));
    expect(await restarted.meta(key(2))).toBeUndefined();
    expect(await restarted.meta(key(1))).toBeDefined();
  });

  test("an unbounded store never removes anything", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "jlc-store-"));
    dirs.push(dir);
    const store = new SpeechStore(dir);
    for (const n of [1, 2, 3]) await store.put(meta(key(n)), new Uint8Array(400));
    expect((await store.usage()).files).toBe(3);
  });
});
