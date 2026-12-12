import { toHiragana } from "../../shared/lesson/kana.ts";
import type { Lesson, PracticeReport, Word } from "../../shared/lesson/model.ts";
import type { PracticeTarget } from "../../shared/lesson/settings.ts";

// Verifying how practice material covered its review words. Finding where a target's dictionary form occurs is
// structural: every token carries the lemma and lemma reading the model wrote for it, so inflected forms and variant
// spellings of one dictionary word are found without string matching on the surface. Whether each occurrence uses the
// intended sense is semantic, so a language model checks it (senseCheck* in prompts.ts). A dictionary form that merely
// appears is never counted as included on its own, except by the mock, which says so (verification "lemma-only").

export type Candidate = { readonly targetId: string; readonly tokenId: string; readonly sentence: string; readonly surface: string; readonly meaning: string };

const key = (lemma: string, reading: string) => `${lemma.normalize("NFC")}|${toHiragana(reading.normalize("NFC"))}`;

/** Every token whose dictionary form and reading are a target's. */
export function practiceCandidates(lesson: Lesson, targets: readonly PracticeTarget[]): Candidate[] {
  const byKey = new Map<string, PracticeTarget[]>();
  for (const target of targets) {
    const id = key(target.lemma, target.lemmaReading);
    byKey.set(id, [...(byKey.get(id) ?? []), target]);
  }
  const candidates: Candidate[] = [];
  for (const sentence of lesson.sentences) {
    for (const token of sentence.phrases.flatMap(phrase => phrase.tokens)) {
      if (token.kind !== "word" || !token.lemma || !token.lemmaReading) continue;
      for (const target of byKey.get(key(token.lemma, token.lemmaReading)) ?? []) {
        candidates.push({ targetId: target.id, tokenId: token.id, sentence: sentence.text, surface: token.text, meaning: token.meaning });
      }
    }
  }
  return candidates;
}

/** The input to the sense check, grouped by target. */
export function senseCheckInput(targets: readonly PracticeTarget[], candidates: readonly Candidate[]) {
  return JSON.stringify({
    review_words: targets.filter(target => candidates.some(item => item.targetId === target.id)).map(target => ({
      target_id: target.id,
      lemma: target.lemma,
      intended_meaning: target.gloss,
      ...(target.definition ? { definition_ja: target.definition } : {}),
      uses: candidates.filter(item => item.targetId === target.id).map(item => ({ token_id: item.tokenId, surface: item.surface, sentence: item.sentence, contextual_meaning: item.meaning })),
    })),
  });
}

/** Parses the sense check, keeping only verdicts about candidates that exist. */
export function parseSenseCheck(value: unknown, candidates: readonly Candidate[]): Map<string, boolean> | null {
  const checks = (value as { checks?: unknown } | null)?.checks;
  if (!Array.isArray(checks)) return null;
  const known = new Set(candidates.map(item => `${item.targetId}|${item.tokenId}`));
  const verdicts = new Map<string, boolean>();
  for (const check of checks as { target_id?: unknown; token_id?: unknown; same_sense?: unknown }[]) {
    const id = `${String(check.target_id)}|${String(check.token_id)}`;
    if (known.has(id) && typeof check.same_sense === "boolean") verdicts.set(id, check.same_sense);
  }
  return verdicts;
}

const han = /\p{Script=Han}/u;

/**
 * The coverage report. verdicts: the sense check's answer per candidate; a candidate without a verdict counts as not
 * verified. null: lemma-only matching (the mock), labelled as such.
 */
export function practiceReport(lesson: Lesson, practice: { kind: PracticeReport["kind"]; targets: readonly PracticeTarget[] }, candidates: readonly Candidate[], verdicts: Map<string, boolean> | null): PracticeReport {
  const included: { id: string; tokenIds: string[] }[] = [];
  const wrongSense: string[] = [];
  const missed: string[] = [];
  for (const target of practice.targets) {
    const uses = candidates.filter(item => item.targetId === target.id);
    if (uses.length === 0) {
      missed.push(target.id);
      continue;
    }
    const verified = uses.filter(item => (verdicts ? verdicts.get(`${item.targetId}|${item.tokenId}`) === true : true));
    if (verified.length > 0) included.push({ id: target.id, tokenIds: verified.map(item => item.tokenId) });
    else wrongSense.push(target.id);
  }
  const words = lesson.sentences.flatMap(sentence => sentence.phrases.flatMap(phrase => phrase.tokens)).filter((token): token is Word => token.kind === "word");
  const characters = lesson.sentences.flatMap(sentence => Array.from(sentence.text));
  const targetTokens = new Set(included.flatMap(item => item.tokenIds));
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return {
    kind: practice.kind,
    targets: practice.targets.map(({ id, lemma, lemmaReading, gloss }) => ({ id, lemma, lemmaReading, gloss })),
    included,
    wrongSense,
    missed,
    coverage: round(practice.targets.length > 0 ? included.length / practice.targets.length : 0),
    verification: verdicts ? "model" : "lemma-only",
    difficulty: {
      meanCharacters: round(characters.length / Math.max(1, lesson.sentences.length)),
      kanjiRatio: round(characters.filter(char => han.test(char)).length / Math.max(1, characters.length)),
      targetDensity: round(targetTokens.size / Math.max(1, words.length)),
    },
  };
}

/** Coverage below which one revision is requested, when the repair budget allows. */
export const coverageGoal = 0.8;
