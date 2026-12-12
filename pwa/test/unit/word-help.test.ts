import { describe, expect, test } from "vitest";
import { defaultArticulation } from "../../shared/audio/articulation.ts";
import type { Word } from "../../shared/lesson/model.ts";
import { slowWordPlan, spellPlan } from "../../src/lesson/articulation.ts";
import { initialSession, peeking, reduceSession, type SessionAction, type SessionState } from "../../src/lesson/session.ts";
import { lesson } from "./fixtures.ts";

// Investigating one word while listening, and the three slowing controls: Very slow (the unit), Slow word (the word,
// continuously) and Spell (the word mora by mora, then whole).

const value = lesson(3);
const sentence = value.sentences[0];
const words = sentence.phrases.flatMap(phrase => phrase.tokens).filter((token): token is Word => token.kind === "word");
const voice = { provider: "p", model: "m", voice: "v" };
const timed = { id: "m", label: "m", generatedSpeeds: ["natural", "slow", "very-slow"] as ("natural" | "slow" | "very-slow")[], alignment: true, unitPauses: true, estimatedUsdPer1kChars: 0 };
const naturalOnly = { ...timed, generatedSpeeds: ["natural"] as ("natural" | "slow" | "very-slow")[] };
const prefs = { speed: "slow", slowing: "generated", phraseAudio: "auto" } as const;
const withPronunciation = words.find(word => word.pronunciation) as Word;

describe("Slow word", () => {
  test("is cut from the very slow recording of its own sentence when the voice gives timing", () => {
    const outcome = slowWordPlan({ word: withPronunciation, sentence, voice, model: timed, settings: defaultArticulation, prefs });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.plan).toMatchObject({ purpose: "slow-word", technique: "context", wordId: withPronunciation.id });
    expect(outcome.plan.parts).toHaveLength(1);
    const part = outcome.plan.parts[0];
    expect(part.kind).toBe("cut");
    if (part.kind !== "cut") return;
    // The same recording the Very slow control plays: the whole sentence, generated very slow, not normalized as a phrase.
    expect(part.sentence).toEqual({ text: sentence.text, language: "ja", voice, speed: "very-slow" });
    expect(part).toMatchObject({ role: "slow", rate: 1, tokenId: withPronunciation.id });
    expect(part.fallback).toMatchObject({ utterance: "word", speed: "very-slow" });
  });

  test("a voice without generated slow speech is slowed by pitch-preserving playback rate", () => {
    const outcome = slowWordPlan({ word: withPronunciation, sentence, voice, model: naturalOnly, settings: defaultArticulation, prefs });
    if (!outcome.ok) throw new Error(outcome.reason);
    const part = outcome.plan.parts[0];
    expect(part.kind === "cut" && part.sentence.speed).toBe("natural");
    expect(part.kind === "cut" && part.rate).toBeLessThan(1);
  });

  test("without timing, or when the learner prefers it, the word is generated on its own", () => {
    for (const [model, settings] of [[{ ...timed, alignment: false }, defaultArticulation], [timed, { ...defaultArticulation, slowWord: "generated" as const }]] as const) {
      const outcome = slowWordPlan({ word: withPronunciation, sentence, voice, model, settings, prefs });
      if (!outcome.ok) throw new Error(outcome.reason);
      expect(outcome.plan.technique).toBe("slow-word");
      const part = outcome.plan.parts[0];
      expect(part.kind === "clip" && part.request.utterance).toBe("word");
    }
  });

  test("works for older lessons without a pronunciation, from the sentence or from the reading", () => {
    const legacy = { ...withPronunciation, pronunciation: undefined, definition: undefined };
    const fromSentence = slowWordPlan({ word: legacy, sentence, voice, model: timed, settings: defaultArticulation, prefs });
    expect(fromSentence.ok && fromSentence.plan.basis).toBe("reading");
    const generated = slowWordPlan({ word: legacy, sentence, voice, model: { ...timed, alignment: false }, settings: defaultArticulation, prefs });
    expect(generated.ok && generated.plan.parts[0].kind === "clip" && generated.plan.parts[0].request.text).toBe(legacy.reading ?? legacy.text);
  });
});

describe("Spell", () => {
  test("plays the configured mora technique, then the whole word", () => {
    const outcome = spellPlan({ word: withPronunciation, sentence, voice, model: timed, settings: defaultArticulation, prefs });
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.plan).toMatchObject({ purpose: "spell", technique: "mora-clips" });
    expect(outcome.plan.parts.at(-1)).toMatchObject({ kind: "cut", role: "natural", rate: 1 });
    for (const part of outcome.plan.parts) if (part.kind === "clip") expect(part.request.utterance).toBe("word");
  });

  test("refuses a word without a contextual pronunciation instead of guessing one from the spelling", () => {
    const legacy = { ...withPronunciation, pronunciation: undefined };
    expect(spellPlan({ word: legacy, sentence, voice, model: timed, settings: defaultArticulation, prefs })).toEqual({ ok: false, reason: "NO_PRONUNCIATION" });
  });
});

describe("investigating one word while listening", () => {
  const run = (state: SessionState, ...actions: SessionAction[]) => actions.reduce((current, action) => reduceSession(value, current, action), state);
  const start = run(initialSession(value), { type: "mode", mode: "sentence" });
  const [first, second] = words;

  test("one tap reveals the selected word and Japanese definition; selecting another or closing conceals it", () => {
    const selected = run(start, { type: "select-hidden", wordId: first.id, hasDefinition: true });
    expect(selected.peek).toMatchObject({ wordId: first.id, written: true, definition: true, reading: false, meaning: false });
    const other = run(selected, { type: "select-hidden", wordId: second.id, hasDefinition: true });
    expect(other.peek?.wordId).toBe(second.id);
    expect(run(other, { type: "clearSelection" }).peek).toBeUndefined();
  });

  test("selecting a word reveals nothing; each aid is a separate request", () => {
    const selected = run(start, { type: "target", wordId: first.id });
    expect(selected.selectedWordId).toBe(first.id);
    expect(selected.peek).toBeUndefined();
    const defined = run(selected, { type: "peek", wordId: first.id, aid: "definition" });
    // The definition without the written form: the word itself stays hidden.
    expect(peeking(defined, first.id, "definition")).toBe(true);
    expect(peeking(defined, first.id, "written")).toBe(false);
    const meaning = run(selected, { type: "peek", wordId: first.id, aid: "meaning" });
    expect(meaning.peek).toMatchObject({ meaning: true, written: false, definition: false });
  });

  test("the reading implies the written form; hiding the written form hides its reading", () => {
    const read = run(start, { type: "target", wordId: first.id }, { type: "peek", wordId: first.id, aid: "reading" });
    expect(read.peek).toMatchObject({ written: true, reading: true });
    const hidden = run(read, { type: "peek", wordId: first.id, aid: "written" });
    expect(hidden.peek).toBeUndefined();
    expect(hidden.selectedWordId).toBe(first.id);
  });

  test("only the selected word is ever readable: choosing another word conceals the first", () => {
    const shown = run(start, { type: "target", wordId: first.id }, { type: "peek", wordId: first.id, aid: "written" });
    const other = run(shown, { type: "target", wordId: second.id });
    expect(other.peek).toBeUndefined();
    const peekOther = run(shown, { type: "peek", wordId: second.id, aid: "written" });
    expect(peekOther.peek).toMatchObject({ wordId: second.id, written: true });
    expect(peekOther.selectedWordId).toBe(second.id);
  });

  test("closing, moving on, changing the stage or the unit conceals the word", () => {
    const shown = run(start, { type: "target", wordId: first.id }, { type: "peek", wordId: first.id, aid: "written" });
    expect(run(shown, { type: "clearSelection" }).peek).toBeUndefined();
    expect(run(shown, { type: "conceal" })).toMatchObject({ peek: undefined, selectedWordId: first.id });
    expect(run(shown, { type: "stage", stage: "read" }).peek).toBeUndefined();
    expect(run(shown, { type: "move", direction: 1 }).peek).toBeUndefined();
    expect(run(shown, { type: "mode", mode: "phrase" }).peek).toBeUndefined();
  });

  test("aids are only for listening: while reading everything is already visible", () => {
    const reading = run(start, { type: "stage", stage: "read" });
    expect(run(reading, { type: "peek", wordId: first.id, aid: "written" })).toBe(reading);
  });

  test("the position is kept throughout", () => {
    const moved = run(start, { type: "move", direction: 1 });
    const investigated = run(moved, { type: "target", wordId: words[0].id }, { type: "peek", wordId: words[0].id, aid: "reading" }, { type: "peek", wordId: words[0].id, aid: "meaning" }, { type: "conceal" });
    expect(investigated.step).toBe(moved.step);
    expect(investigated.mode).toBe("sentence");
  });
});
