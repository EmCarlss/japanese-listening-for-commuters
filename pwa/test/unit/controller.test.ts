import { describe, expect, test, vi } from "vitest";
import type { SpeechResult } from "../../shared/api.ts";
import type { SpeechRequest } from "../../shared/audio/speech.ts";
import { PlaybackController, type PlaybackState } from "../../src/audio/controller.ts";
import type { AudioEngine, PlaybackHandle, PlayOptions } from "../../src/audio/engines.ts";
import { AudioUnavailableError, type AudioLibrary, type LoadedAudio } from "../../src/audio/library.ts";
import { articulationPlan, slowWordPlan, spellPlan } from "../../src/lesson/articulation.ts";
import type { AudioPlan } from "../../src/lesson/plan.ts";
import { lesson } from "./fixtures.ts";

// The controller's guarantees, with fake engines and a fake library: only the latest request plays, nothing
// overlaps, phrases are cut from sentence recordings when timing maps and generated separately when it does not.

class FakeEngine implements AudioEngine {
  readonly kind: "webaudio" | "media";
  readonly pitchPreservingRate: boolean;
  readonly played: { key: string; options: PlayOptions }[] = [];
  stops = 0;
  unlocks = 0;
  #end?: (reason: "ended" | "stopped") => void;
  constructor(kind: "webaudio" | "media") {
    this.kind = kind;
    this.pitchPreservingRate = kind === "media";
  }
  unlock() {
    this.unlocks++;
  }
  async warm() {}
  async duration(audio: LoadedAudio) {
    return audio.meta.durationSec;
  }
  async play(audio: LoadedAudio, options: PlayOptions): Promise<PlaybackHandle> {
    this.played.push({ key: audio.key, options });
    return { position: () => options.offset, done: new Promise(resolve => (this.#end = resolve)), startedAt: performance.now(), outputLatencyMs: 0 };
  }
  stop() {
    this.stops++;
    this.#end?.("stopped");
  }
  finish() {
    this.#end?.("ended");
  }
}

function audioFor(request: SpeechRequest, alignment: boolean): LoadedAudio {
  const characters = Array.from(request.text);
  const meta: SpeechResult = {
    key: request.text,
    mimeType: "audio/wav",
    bytes: 1,
    durationSec: characters.length * 0.1 + 0.5,
    alignment: alignment ? { characters, starts: characters.map((_, index) => 0.2 + index * 0.1), ends: characters.map((_, index) => 0.3 + index * 0.1) } : null,
    request,
    cached: true,
    generationMs: 0,
    costUsd: 0,
    createdAt: "",
  };
  return { key: request.text, meta, bytes: new ArrayBuffer(1) };
}

function setup(options: { delays?: Record<string, number>; alignment?: boolean; fail?: string } = {}) {
  const loads: string[] = [];
  const library = {
    timings: [],
    async load(request: SpeechRequest) {
      loads.push(request.text);
      await new Promise(resolve => setTimeout(resolve, options.delays?.[request.text] ?? 0));
      if (options.fail === request.text) throw new AudioUnavailableError("offline", "OFFLINE", "offline");
      return audioFor(request, options.alignment ?? true);
    },
  } as unknown as AudioLibrary;
  const webaudio = new FakeEngine("webaudio");
  const media = new FakeEngine("media");
  const controller = new PlaybackController(library, { webaudio, media }, () => "webaudio");
  const states: PlaybackState["status"][] = [];
  controller.subscribe(state => states.push(state.status));
  return { controller, webaudio, media, loads, states };
}

const value = lesson(3);
const sentence = value.sentences[0];
const voice = { provider: "p", model: "m", voice: "v" };
const plan = (text: string, overrides: Partial<AudioPlan> = {}): AudioPlan => ({
  kind: "japanese",
  request: { text, language: "ja", voice, speed: "slow" },
  phrases: null,
  cut: null,
  fallback: null,
  rate: 1,
  speed: "slow",
  ...overrides,
});
const settle = () => new Promise(resolve => setTimeout(resolve, 40));

describe("playback controller", () => {
  test("rapid requests play only the most recent one, even when earlier audio arrives later", async () => {
    const { controller, webaudio } = setup({ delays: { first: 30, second: 10, third: 0 } });
    void controller.play(plan("first"));
    void controller.play(plan("second"));
    void controller.play(plan("third"));
    await settle();
    expect(webaudio.played.map(item => item.key)).toEqual(["third"]);
  });

  test("every request unlocks the engine synchronously and stops what is playing", async () => {
    const { controller, webaudio } = setup();
    void controller.play(plan("a"));
    expect(webaudio.unlocks).toBe(1);
    await settle();
    const stopsBefore = webaudio.stops;
    void controller.play(plan("b"));
    expect(webaudio.stops).toBeGreaterThan(stopsBefore);
  });

  test("stop during loading cancels playback", async () => {
    const { controller, webaudio } = setup({ delays: { slow: 30 } });
    void controller.play(plan("slow"));
    controller.stop();
    await settle();
    expect(webaudio.played).toHaveLength(0);
    expect(controller.state.status).toBe("idle");
  });

  test("a phrase is cut from the sentence recording at the computed boundaries, with its words timed", async () => {
    const { controller, webaudio } = setup();
    void controller.play(plan(sentence.text, { phrases: sentence.phrases, cut: 1, fallback: { text: sentence.phrases[1].text, language: "ja", voice, speed: "slow" } }));
    await settle();
    const [played] = webaudio.played;
    expect(played.key).toBe(sentence.text);
    expect(played.options.offset).toBeGreaterThan(0);
    expect(played.options.duration).toBeGreaterThan(0);
    const state = controller.state;
    expect(state.status === "playing" && state.tokens?.map(token => token.tokenId)).toEqual(sentence.phrases[1].tokens.filter(token => token.kind === "word").map(token => token.id));
  });

  test("without timing the separately generated phrase plays instead, and timing is reported as missing", async () => {
    const { controller, webaudio } = setup({ alignment: false });
    const phrase = sentence.phrases[1];
    void controller.play(plan(sentence.text, { phrases: sentence.phrases, cut: 1, fallback: { text: phrase.text, language: "ja", voice, speed: "slow" } }));
    await settle();
    expect(webaudio.played.map(item => item.key)).toEqual([phrase.text]);
    expect(webaudio.played[0].options.offset).toBe(0);
    const state = controller.state;
    expect(state.status === "playing" && state.tokens).toBeNull();
  });

  test("slowed playback uses the pitch-preserving media engine", async () => {
    const { controller, webaudio, media } = setup();
    void controller.play(plan("slowed", { rate: 0.8 }));
    await settle();
    expect(media.played).toHaveLength(1);
    expect(media.played[0].options.rate).toBe(0.8);
    expect(webaudio.played).toHaveLength(0);
  });

  test("audio that is not on the device while offline is reported, not skipped", async () => {
    const { controller } = setup({ fail: "missing" });
    void controller.play(plan("missing"));
    await settle();
    expect(controller.state).toMatchObject({ status: "error", reason: "offline" });
  });

  test("playback returns to idle when the audio ends and records start latency", async () => {
    const { controller, webaudio, states } = setup();
    void controller.play(plan("done"));
    await settle();
    webaudio.finish();
    await settle();
    expect(states).toEqual(["loading", "playing", "idle"]);
    expect(controller.latency).toHaveLength(1);
  });
});

describe("word articulation playback", () => {
  const timed = { id: "m", label: "m", generatedSpeeds: ["natural", "slow", "very-slow"] as const, alignment: true, unitPauses: true, estimatedUsdPer1kChars: 0 };
  const settings = { technique: "mora-clips" as const, slowWord: "context" as const, units: "mora" as const, unitPauseMs: 1, naturalPauseMs: 1, natural: "cut" as const };
  const prefs = { speed: "slow", slowing: "generated", phraseAudio: "auto" } as const;
  const words = sentence.phrases.flatMap(phrase => phrase.tokens).filter(token => token.kind === "word");
  const word = (text: string) => words.find(token => token.text === text) as Extract<typeof words[number], { kind: "word" }>;
  const articulation = (text: string, overrides: Partial<Parameters<typeof articulationPlan>[0]> = {}) => {
    const outcome = articulationPlan({ word: word(text), sentence, voice, model: { ...timed, generatedSpeeds: [...timed.generatedSpeeds] }, settings, prefs, ...overrides });
    if (!outcome.ok) throw new Error(outcome.reason);
    return outcome.plan;
  };
  /** Ends each sound as soon as it starts, until the controller is idle. */
  async function drive(engine: FakeEngine, controller: PlaybackController) {
    for (let index = 0; index < 200 && controller.state.status !== "idle"; index++) {
      await new Promise(resolve => setTimeout(resolve, 3));
      if (controller.state.status === "articulating" && controller.state.handle) engine.finish();
    }
  }

  test("plays the units in order with pauses, then the natural word cut from the sentence recording", async () => {
    const { controller, webaudio, states } = setup();
    const done = controller.articulate(articulation("政策金利"));
    await drive(webaudio, controller);
    await done;
    expect(webaudio.played.map(item => item.key)).toEqual(["せ", "え", "さ", "く", "き", "ん", "り", sentence.text]);
    const cut = webaudio.played.at(-1)?.options;
    expect(cut?.offset).toBeGreaterThan(0);
    expect(cut?.duration).toBeGreaterThan(0);
    // Every unit is played from its own timing, without the recording's leading silence.
    expect(webaudio.played[0].options.offset).toBeCloseTo(0.16, 5);
    expect(states).toContain("articulating");
    expect(controller.state.status).toBe("idle");
  });

  test("a new request supersedes an articulation midway: nothing from it plays afterwards", async () => {
    const { controller, webaudio } = setup();
    void controller.articulate(articulation("政策金利"));
    for (let index = 0; index < 20 && webaudio.played.length < 2; index++) {
      await new Promise(resolve => setTimeout(resolve, 3));
      if (controller.state.status === "articulating" && controller.state.handle) webaudio.finish();
    }
    void controller.play(plan("next sentence"));
    await settle();
    webaudio.finish();
    await settle();
    const after = webaudio.played.slice(webaudio.played.findIndex(item => item.key === "next sentence"));
    expect(after.map(item => item.key)).toEqual(["next sentence"]);
  });

  test("rapid taps on different words play only the last word", async () => {
    const { controller, webaudio } = setup({ delays: { せ: 20 } });
    void controller.articulate(articulation("政策金利"));
    void controller.articulate(articulation("方針"));
    await drive(webaudio, controller);
    expect(webaudio.played.map(item => item.key)).toEqual(["ほ", "お", "し", "ん", sentence.text]);
  });

  test("without timing the separately generated natural word is played instead of a guessed cut", async () => {
    const { controller, webaudio } = setup({ alignment: false });
    void controller.articulate(articulation("政策金利"));
    await drive(webaudio, controller);
    expect(webaudio.played.at(-1)?.key).toBe("せーさくきんり");
  });

  test("the stretched technique plays through the pitch-preserving media engine", async () => {
    const { controller, webaudio, media } = setup();
    void controller.articulate(articulation("政策金利", { technique: "slow-word-stretched" }));
    await drive(media, controller);
    expect(media.played[0]).toMatchObject({ key: "せーさくきんり", options: { rate: 0.75 } });
    expect(webaudio.played).toHaveLength(0);
  });

  test("continuing after a word starts the unit at that word", async () => {
    const { controller, webaudio } = setup();
    const target = word("政策金利");
    void controller.play({ ...plan(sentence.text, { phrases: sentence.phrases }), startAtToken: target.id });
    await settle();
    const offset = sentence.text.indexOf("政策金利");
    expect(webaudio.played[0].options.offset).toBeCloseTo(0.2 + offset * 0.1 - 0.12, 5);
  });

  test("Slow word plays the word's span of the very slow sentence recording, with a little air and no neighbours", async () => {
    const { controller, webaudio } = setup();
    const outcome = slowWordPlan({ word: word("政策金利"), sentence, voice, model: { ...timed, generatedSpeeds: [...timed.generatedSpeeds] }, settings, prefs });
    if (!outcome.ok) throw new Error(outcome.reason);
    void controller.articulate(outcome.plan);
    await drive(webaudio, controller);
    expect(webaudio.played).toHaveLength(1);
    const offset = sentence.text.indexOf("政策金利");
    expect(webaudio.played[0].key).toBe(sentence.text);
    expect(webaudio.played[0].options.offset).toBeGreaterThan(0.2 + (offset - 1) * 0.1);
    expect(webaudio.played[0].options.offset).toBeLessThan(0.2 + offset * 0.1);
    expect((webaudio.played[0].options.offset ?? 0) + (webaudio.played[0].options.duration ?? 0)).toBeLessThan(0.3 + (offset + 4) * 0.1 + 0.15);
  });

  test("Slow word slowed by playback rate goes through the pitch-preserving engine, and falls back to the word alone", async () => {
    const naturalOnly = { ...timed, generatedSpeeds: ["natural" as const] };
    const { controller, media } = setup({ alignment: false });
    const outcome = slowWordPlan({ word: word("政策金利"), sentence, voice, model: naturalOnly, settings, prefs });
    if (!outcome.ok) throw new Error(outcome.reason);
    void controller.articulate(outcome.plan);
    await drive(media, controller);
    // No timing in the recording: the cut is impossible, so the generated word plays, at the same slow rate.
    expect(media.played).toHaveLength(1);
    expect(media.played[0].key).toBe("せーさくきんり");
    expect(media.played[0].options.rate).toBeLessThan(1);
  });

  test("Spell right after Slow word: only the spelling plays", async () => {
    const { controller, webaudio } = setup({ delays: { [sentence.text]: 15 } });
    const options = { word: word("方針"), sentence, voice, model: { ...timed, generatedSpeeds: [...timed.generatedSpeeds] }, settings, prefs };
    const slow = slowWordPlan(options);
    const spelled = spellPlan(options);
    if (!slow.ok || !spelled.ok) throw new Error("plan");
    void controller.articulate(slow.plan);
    void controller.articulate(spelled.plan);
    await drive(webaudio, controller);
    expect(webaudio.played.map(item => item.key)).toEqual(["ほ", "お", "し", "ん", sentence.text]);
  });
});

describe("same-unit repetition", () => {
  test.each([1, 2, 3, 5])("%i total plays use one recording, identical cuts and exact pauses", async playCount => {
    vi.useFakeTimers();
    try {
      const { controller, webaudio, loads } = setup();
      const unit = plan(sentence.text, { phrases: sentence.phrases, cut: 1 });
      const done = controller.play(unit, 0, { playCount, pauseSeconds: 3 });
      await vi.advanceTimersByTimeAsync(1);
      for (let iteration = 1; iteration <= playCount; iteration++) {
        expect(controller.state).toMatchObject({ status: "playing", iteration });
        expect(webaudio.played[iteration - 1]).toEqual(webaudio.played[0]);
        webaudio.finish();
        await vi.advanceTimersByTimeAsync(2999);
        expect(webaudio.played).toHaveLength(iteration);
        if (iteration < playCount) expect(controller.state.status).toBe("waiting");
        await vi.advanceTimersByTimeAsync(1);
      }
      await done;
      expect(controller.state).toEqual({ status: "idle", completed: true });
      expect(loads).toEqual([sentence.text]);
      expect(controller.latency).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a new plan cancels a pending infinite replay and translations never loop", async () => {
    const { controller, webaudio } = setup();
    const repeat = { playCount: 0, pauseSeconds: 5 };
    const loop = controller.play(plan("old"), 0, repeat);
    await settle();
    webaudio.finish();
    await settle();
    expect(controller.state.status).toBe("waiting");
    const translation = controller.play(plan("new", { kind: "translation" }), 0, repeat);
    await loop;
    await settle();
    webaudio.finish();
    await translation;
    expect(webaudio.played.map(item => item.key)).toEqual(["old", "new"]);
    expect(controller.state.status).toBe("idle");
  });
});
