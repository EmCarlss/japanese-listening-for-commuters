import { kanaOnly, morae, moraVowel, toHiragana } from "../lesson/kana.ts";

// Extremely slow word articulation: the word's morae spoken slowly and separately, a pause, then the whole word at
// natural speed. The morae come from the word's contextual pronunciation, which the language model established
// (katakana with ー for long vowels, the particle は as ワ). This module only segments that pronunciation by fixed
// orthographic rules and decides what each unit sounds like when spoken on its own.
//
// Special morae cannot be spoken in isolation, so each policy handles them explicitly:
//
// | Mora           | mora policy (one unit per beat)            | syllable policy (heavy syllables)      |
// | combined きょ  | one unit                                   | one unit                               |
// | long vowel ー  | the previous vowel spoken again (セ・エ)   | joined to its syllable, held (セー)    |
// | geminate ッ    | a silent beat: the closure is a silence    | joined to the syllable before (ガッ)   |
// | moraic ン      | spoken as ン                               | joined to the syllable before (キン)   |
//
// Which of these sounds correct and helps learners is a listening question for the speech lab and a native
// speaker. Nothing here is approved for production by itself.

/**
 * How the slow part is produced. See docs/standalone-pwa/articulation.md. The two mora techniques are what the Spell
 * control plays; the two slow-word techniques remain for comparison in the speech lab, while the Slow word control
 * has its own source setting (SlowWordSource).
 */
export type ArticulationTechnique = "mora-clips" | "mora-chant" | "slow-word" | "slow-word-stretched";
export const articulationTechniques = ["mora-clips", "mora-chant", "slow-word", "slow-word-stretched"] as const satisfies readonly ArticulationTechnique[];

export type SpellTechnique = "mora-clips" | "mora-chant";
export const spellTechniques = ["mora-clips", "mora-chant"] as const satisfies readonly SpellTechnique[];

/**
 * Where the Slow word control's audio comes from. context: the word cut from the very slow recording of its own
 * sentence, which keeps its contextual reading, accent and connection to its neighbours; it falls back to generated
 * when the recording's timing cannot locate the word. generated: the word's pronunciation generated on its own.
 */
export type SlowWordSource = "context" | "generated";
export const slowWordSources = ["context", "generated"] as const satisfies readonly SlowWordSource[];

export type UnitPolicy = "mora" | "syllable";
export const unitPolicies = ["mora", "syllable"] as const satisfies readonly UnitPolicy[];

export type ArticulationSettings = {
  /** The Spell control's technique. */
  readonly technique: SpellTechnique;
  readonly slowWord: SlowWordSource;
  readonly units: UnitPolicy;
  /** Silence between units of the slow part, in milliseconds. */
  readonly unitPauseMs: number;
  /** Silence between the slow part and the natural word, in milliseconds. */
  readonly naturalPauseMs: number;
  /** cut: the word as spoken in the sentence recording, when timing allows. generated: the word on its own. */
  readonly natural: "cut" | "generated";
};

export const defaultArticulation: ArticulationSettings = {
  technique: "mora-clips",
  slowWord: "context",
  units: "mora",
  unitPauseMs: 260,
  naturalPauseMs: 700,
  natural: "cut",
};

/** Extra pitch-preserving slowing applied by slow-word-stretched on top of the slowest generated speed. */
/**
 * Settings saved before Slow word and Spell were separate controls. A continuous slow-word technique chosen then is
 * kept as the Slow word source; Spell takes the default mora technique.
 */
export function migrateArticulation(stored: Record<string, unknown> | undefined): ArticulationSettings {
  const value = { ...defaultArticulation, ...(stored ?? {}) } as Record<string, unknown>;
  const technique = value.technique;
  if (technique === "slow-word" || technique === "slow-word-stretched") {
    return { ...(value as unknown as ArticulationSettings), technique: defaultArticulation.technique, slowWord: stored?.slowWord === "context" ? "context" : "generated" };
  }
  if (!spellTechniques.includes(technique as SpellTechnique)) value.technique = defaultArticulation.technique;
  if (!slowWordSources.includes(value.slowWord as SlowWordSource)) value.slowWord = defaultArticulation.slowWord;
  return value as unknown as ArticulationSettings;
}

export const stretchRate = 0.75;

export type ArticulationUnit = {
  /** What is spoken for this unit, in kana. Empty for a silent beat. */
  readonly spoken: string;
  /** The morae of the pronunciation this unit covers, in order. */
  readonly morae: readonly string[];
  readonly silent: boolean;
};

/** Segments a katakana pronunciation into articulation units under a policy. */
export function articulationUnits(pronunciation: string, policy: UnitPolicy): ArticulationUnit[] {
  const list = morae(pronunciation);
  const units: { spoken: string; morae: string[]; silent: boolean }[] = [];
  for (const mora of list) {
    const last = units.at(-1);
    if (policy === "syllable") {
      if ((mora === "ー" || mora === "ッ" || mora === "ン") && last && !last.silent) {
        last.spoken += mora;
        last.morae.push(mora);
      } else {
        units.push({ spoken: mora, morae: [mora], silent: false });
      }
      continue;
    }
    if (mora === "ッ") {
      units.push({ spoken: "", morae: [mora], silent: true });
    } else if (mora === "ー") {
      // A long vowel's second beat, spoken on its own, is its vowel.
      const vowel = last && !last.silent ? moraVowel(last.morae.at(-1) === "ー" ? last.spoken : last.morae.at(-1) ?? "") : undefined;
      units.push(vowel ? { spoken: vowel, morae: [mora], silent: false } : { spoken: "", morae: [mora], silent: true });
    } else {
      units.push({ spoken: mora, morae: [mora], silent: false });
    }
  }
  return units;
}

/**
 * The kana a speech provider receives for a word or unit: hiragana for words not written in katakana, so that one
 * recording of a mora serves every word, and katakana kept for loanwords written in katakana.
 */
export function speechKana(pronunciation: string, surface?: string) {
  if (surface !== undefined && kanaOnly.test(surface) && !/[ぁ-ゖ]/u.test(surface)) return pronunciation;
  return toHiragana(pronunciation);
}

/** Character ranges of each mora in a kana string, for mapping provider timing onto beats. */
export function moraRanges(kana: string): { from: number; to: number }[] {
  const ranges: { from: number; to: number }[] = [];
  let offset = 0;
  for (const mora of morae(kana)) {
    const length = Array.from(mora).length;
    ranges.push({ from: offset, to: offset + length });
    offset += length;
  }
  return ranges;
}
