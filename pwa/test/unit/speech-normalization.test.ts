import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { openDatabase } from "../../server/db.ts";
import { ElevenLabsProvider } from "../../server/speech/elevenlabs.ts";
import { MockSpeechProvider } from "../../server/speech/mock.ts";
import type { Synthesis, SynthesisRequest } from "../../server/speech/provider.ts";
import { SpeechService } from "../../server/speech/service.ts";
import { SpeechStore } from "../../server/speech/store.ts";
import { UsageLedger } from "../../server/usage/ledger.ts";
import { Pricing } from "../../server/usage/pricing.ts";
import { normalizationVersion, sameSpokenCharacters, speechInput } from "../../shared/audio/normalize.ts";
import { canonicalJson, requestIdentity, sha256Hex, type SpeechRequest, speechKey, speechKeyVersion } from "../../shared/audio/speech.ts";
import { unitTiming } from "../../shared/audio/timing.ts";
import { labMaterial, materialText } from "../../shared/lab/material.ts";
import { planFor, prefetchRequests } from "../../src/lesson/plan.ts";
import { lesson } from "./fixtures.ts";

// Speech-text normalization: what reaches the provider is the lesson text without punctuation it could read aloud,
// chosen by what is spoken (sentence, phrase or word), with every spoken character unchanged and in order.

const ja = (text: string, utterance?: "sentence" | "phrase" | "word" | "verbatim") => speechInput(text, "ja", utterance).text;

describe("punctuation by utterance", () => {
  test("a phrase generated on its own loses the punctuation at its edges", () => {
    expect(ja("日本銀行は、", "phrase")).toBe("日本銀行は");
    expect(ja("「金融緩和」を", "phrase")).toBe("金融緩和を");
    expect(ja("続けると述べた。", "phrase")).toBe("続けると述べた");
    expect(ja("（日銀）", "phrase")).toBe("日銀");
    expect(ja("待って――", "phrase")).toBe("待って");
    expect(ja("・・・", "phrase")).toBe("");
  });

  test("questions and exclamations keep their intonation mark in phrases and sentences", () => {
    expect(ja("本当ですか？", "phrase")).toBe("本当ですか？");
    expect(ja("本当ですか?", "sentence")).toBe("本当ですか？");
    expect(ja("すごい!", "phrase")).toBe("すごい！");
    expect(ja("彼は「いいえ」と言った！？", "sentence")).toBe("彼は「いいえ」と言った？");
  });

  test("a complete sentence keeps the punctuation that shapes its prosody", () => {
    const sentence = "日銀は、「金融緩和」を続けると述べた。";
    expect(ja(sentence)).toBe(sentence);
    expect(speechInput(sentence, "ja").changed).toBe(false);
    // Western forms become the Japanese ones providers treat as pauses.
    expect(ja("しかし,物価は上がった.")).toBe("しかし、物価は上がった。");
    // A trailing pause is dropped; a final full stop or question mark is kept.
    expect(ja("日本銀行は、")).toBe("日本銀行は");
  });

  test("brackets, dashes and ellipses become pauses, never names of symbols", () => {
    expect(ja("日本銀行（日銀）は利上げした。")).toBe("日本銀行、日銀は利上げした。");
    expect(ja("しかし……物価は")).toBe("しかし、物価は");
    expect(ja("結論――利上げ")).toBe("結論、利上げ");
    expect(ja("結果：成功")).toBe("結果、成功");
    expect(ja("※注意。")).toBe("注意。");
    expect(ja("“AI”という言葉")).toBe("AIという言葉");
    expect(ja("日本 経済")).toBe("日本経済");
  });

  test("punctuation that is part of what is said is preserved in every utterance", () => {
    for (const utterance of ["sentence", "phrase", "word"] as const) {
      expect(ja("金利は0.5%", utterance)).toBe("金利は0.5%");
      expect(ja("午前10:30", utterance)).toBe("午前10:30");
      expect(ja("2026/12/12", utterance)).toBe("2026/12/12");
      expect(ja("1,000円", utterance)).toBe("1,000円");
      expect(ja("U.S.の経済", utterance)).toBe("U.S.の経済");
      expect(ja("COVID-19", utterance)).toBe("COVID-19");
      expect(ja("−5度", utterance)).toBe("−5度");
      expect(ja("気温は-5度", utterance)).toBe("気温は-5度");
    }
    expect(ja("3〜5%")).toBe("3〜5%");
    expect(ja("ドナルド・トランプ氏は")).toBe("ドナルド・トランプ氏は");
    expect(ja("米・中・日の首脳", "phrase")).toBe("米・中・日の首脳");
    expect(ja("Apple, Googleなど")).toBe("Apple, Googleなど");
    expect(ja("It's")).toBe("It's");
  });

  test("an isolated word keeps only what belongs to it", () => {
    expect(ja("ニッポン", "word")).toBe("ニッポン");
    expect(ja("（笑）", "word")).toBe("笑");
    expect(ja("ドナルド・トランプ", "word")).toBe("ドナルドトランプ");
    expect(ja("、は。", "word")).toBe("は");
  });

  test("the long-vowel mark and iteration marks are letters, never punctuation", () => {
    expect(ja("エネルギー、", "phrase")).toBe("エネルギー");
    expect(ja("セーサクキンリ", "word")).toBe("セーサクキンリ");
    expect(ja("人々は", "phrase")).toBe("人々は");
  });

  test("verbatim and other languages are sent exactly as written", () => {
    expect(ja("日本銀行は、", "verbatim")).toBe("日本銀行は、");
    expect(speechInput("Hello, world. (Really?)", "en", "phrase")).toMatchObject({ text: "Hello, world. (Really?)", changed: false });
    expect(speechInput("Hej, världen.", "sv").changed).toBe(false);
  });
});

describe("the mapping between lesson text and provider text", () => {
  const corpus = [
    ...labMaterial.flatMap(sentence => [materialText(sentence)]),
    "日本銀行（日銀）は、「金融緩和」を続ける――と述べた……。",
    "金利は0.5%に、U.S.は3〜5%に。本当？",
    "“AI”・「IoT」【速報】※注意、Apple, Googleなど",
  ];

  test("normalization never adds, removes or reorders a spoken character", () => {
    for (const text of corpus) {
      for (const utterance of ["sentence", "phrase", "word"] as const) {
        const input = speechInput(text, "ja", utterance);
        expect(sameSpokenCharacters(text, input.text), `${utterance}: ${text}`).toBe(true);
      }
    }
  });

  test("every provider character points to the lesson character it came from, in order", () => {
    for (const text of corpus) {
      for (const utterance of ["sentence", "phrase", "word"] as const) {
        const input = speechInput(text, "ja", utterance);
        const source = Array.from(text);
        const output = Array.from(input.text);
        expect(input.source).toHaveLength(output.length);
        input.source.forEach((index, position) => {
          if (position > 0) expect(index).toBeGreaterThan(input.source[position - 1]);
          // Unchanged, or one punctuation mark replaced by its canonical form.
          if (source[index] !== output[position]) expect(output[position]).toMatch(/^[、。？！]$/u);
        });
      }
    }
  });

  test("timing of the provider text maps onto the lesson's words, with removed punctuation simply untimed", () => {
    const value = lesson(1);
    const phrase = value.sentences[0].phrases[0];
    const text = `「${phrase.text}」、`;
    const tokens = [{ id: "open", kind: "punctuation" as const, text: "「" }, ...phrase.tokens, { id: "close", kind: "punctuation" as const, text: "」、" }];
    const input = speechInput(text, "ja", "phrase");
    expect(input.text).not.toContain("「");
    const characters = Array.from(input.text);
    const alignment = { characters, starts: characters.map((_, index) => index * 0.1), ends: characters.map((_, index) => index * 0.1 + 0.08) };
    const timing = unitTiming([{ id: "p", tokens }], alignment, 5);
    expect(timing.ok).toBe(true);
    if (!timing.ok) return;
    expect(timing.timing.tokens.map(token => token.tokenId)).toEqual(phrase.tokens.filter(token => token.kind === "word").map(token => token.id));
    expect(timing.timing.tokens[0].start).toBe(0);
  });
});

describe("cache identity", () => {
  const voice = { provider: "mock", model: "mock-tones", voice: "tone-low" };
  const base: SpeechRequest = { text: "議論はまだ続いています。", language: "ja", voice, speed: "slow" };
  const params = { a: 1 };
  // The key derivation as it was before normalization existed.
  const legacyKey = (request: SpeechRequest) => sha256Hex(canonicalJson({
    v: speechKeyVersion, text: request.text.normalize("NFC"), language: request.language, provider: request.voice.provider,
    model: request.voice.model, voice: request.voice.voice, speed: request.speed, form: request.form, params,
  }));

  test("audio whose text normalization leaves alone keeps its key, on the server and on devices", async () => {
    expect(await speechKey(base, params)).toBe(await legacyKey(base));
    expect(await speechKey({ ...base, text: "日本銀行は", utterance: "phrase" }, params)).toBe(await legacyKey({ ...base, text: "日本銀行は" }));
    expect(await requestIdentity({ ...base, text: "日本銀行は", utterance: "phrase" }, "c")).toBe(await requestIdentity({ ...base, text: "日本銀行は" }, "c"));
  });

  test("audio whose text normalization changes gets a new key, so audio made from the raw text is never served", async () => {
    const phrase: SpeechRequest = { ...base, text: "日本銀行は、", utterance: "phrase" };
    expect(await speechKey(phrase, params)).not.toBe(await legacyKey(phrase));
    expect(await requestIdentity(phrase, "c")).not.toBe(await requestIdentity({ ...phrase, utterance: "verbatim" }, "c"));
    // A sentence and a phrase that send the same provider text are the same recording.
    expect(await requestIdentity(phrase, "c")).toBe(await requestIdentity({ ...phrase, utterance: undefined }, "c"));
    // Different texts that normalize to the same provider text are still different requests (the text differs).
    expect(await speechKey(phrase, params)).not.toBe(await speechKey({ ...phrase, text: "日本銀行は。" }, params));
    expect(normalizationVersion).toBe(1);
  });

  test("verbatim requests keep the key of the raw text, for comparisons in the speech lab", async () => {
    const raw: SpeechRequest = { ...base, text: "日本銀行は、", utterance: "verbatim" };
    expect(await speechKey(raw, params)).toBe(await legacyKey(raw));
  });
});

describe("the speech service speaks the normalized text", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  class RecordingProvider extends MockSpeechProvider {
    readonly texts: string[] = [];
    override async synthesize(value: SynthesisRequest): Promise<Synthesis> {
      this.texts.push(value.text);
      return super.synthesize(value);
    }
  }

  function service(provider: RecordingProvider) {
    const dir = mkdtempSync(path.join(tmpdir(), "jlc-normalize-"));
    dirs.push(dir);
    const ledger = new UsageLedger(openDatabase(":memory:"), { dailyUsd: 1, monthlyUsd: 5, dailyLessons: 5, concurrentLessons: 1, concurrentSpeech: 3 });
    return new SpeechService({ providers: [provider], store: new SpeechStore(dir), ledger, aiEnabled: () => ({ enabled: true }) });
  }
  const request = (overrides: Partial<SpeechRequest> = {}) => ({ text: "日本銀行は、", language: "ja", voice: { provider: "mock", model: "mock-tones", voice: "tone-low" }, speed: "slow", ...overrides });

  test("a phrase is sent without its trailing comma; the stored request keeps the lesson text and records the input", async () => {
    const provider = new RecordingProvider();
    const outcome = await service(provider).synthesize("owner", request({ utterance: "phrase" }));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(provider.texts).toEqual(["日本銀行は"]);
    expect(outcome.result.request.text).toBe("日本銀行は、");
    expect(outcome.result.input).toEqual({ text: "日本銀行は", normalization: normalizationVersion });
    expect(outcome.result.alignment?.characters.join("")).toBe("日本銀行は");
  });

  test("text that normalization leaves alone is sent as it is and records no input", async () => {
    const provider = new RecordingProvider();
    const outcome = await service(provider).synthesize("owner", request({ text: "日銀は、利上げを決めた。" }));
    expect(provider.texts).toEqual(["日銀は、利上げを決めた。"]);
    expect(outcome.ok && outcome.result.input).toBe(undefined);
  });

  test("an unknown utterance and text with nothing to speak are refused", async () => {
    const speech = service(new RecordingProvider());
    expect(await speech.synthesize("owner", request({ utterance: "shout" as never }))).toMatchObject({ ok: false, code: "BAD_REQUEST" });
    expect(await speech.synthesize("owner", request({ text: "。", utterance: "phrase" }))).toMatchObject({ ok: false, code: "BAD_REQUEST" });
  });

  test("lesson text never reaches ElevenLabs as markup: angle brackets are sent in full-width form", () => {
    const sent = ElevenLabsProvider.input({ text: '危険<break time="3s" />です' });
    expect(sent.text).not.toContain("<");
    expect(sent.text).toBe("危険＜break time=\"3s\" /＞です");
    // Only the server's own unit form produces break tags, from validated kana.
    expect(ElevenLabsProvider.input({ text: "せえ", form: { kind: "units", units: ["せ", "え"], pauseMs: 300 } }).text).toBe('せ<break time="0.30s" />え');
    const provider = new ElevenLabsProvider({ apiKey: "k", baseUrl: "https://example.invalid", outputFormat: "mp3_44100_128", voices: [{ id: "v", label: "V" }], pricing: new Pricing({}) });
    expect(provider.params("eleven_v4_turbo", "natural")).toBeDefined();
  });
});

describe("what the player asks for", () => {
  const value = lesson(3);
  const voice = { provider: "p", model: "m", voice: "v" };
  const untimed = { id: "m", label: "m", generatedSpeeds: ["natural", "slow", "very-slow"] as const, alignment: false, estimatedUsdPer1kChars: 0 };
  const prefs = { speed: "slow", slowing: "generated", phraseAudio: "auto" } as const;

  test("a phrase generated on its own is requested as a phrase, so its edge punctuation is not spoken", () => {
    const step = value.sentences[0].phrases.length > 1 ? 0 : 0;
    const plan = planFor({ lesson: value, step, mode: "phrase", action: "play", prefs, voice, model: { ...untimed, generatedSpeeds: [...untimed.generatedSpeeds] } });
    if (value.sentences[0].phrases.length > 1) expect(plan.request.utterance).toBe("phrase");
    const requests = prefetchRequests({ lesson: value, step, mode: "phrase", prefs, voice, model: { ...untimed, generatedSpeeds: [...untimed.generatedSpeeds] }, sentencesAhead: 0 });
    for (const request of requests) expect(request.utterance === "phrase" || value.sentences[0].phrases.length === 1).toBe(true);
  });

  test("sentences and translations are requested as complete sentences", () => {
    const sentence = planFor({ lesson: value, step: 0, mode: "sentence", action: "play", prefs, voice, model: undefined });
    expect(sentence.request.utterance).toBeUndefined();
    const translation = planFor({ lesson: value, step: 0, mode: "sentence", action: "translation", prefs, voice, model: undefined });
    expect(translation.request.utterance).toBeUndefined();
  });
});
