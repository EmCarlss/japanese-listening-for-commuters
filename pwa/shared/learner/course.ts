import { lexemeIdentity } from "./identity.ts";
import type { KanjiData } from "./kanji.ts";

// Edition 1. Milestones, not JLPT levels. Position and stage are never evidence keys.
export const courseMilestones = [100, 300, 600, 1000, 1500, 2136, 2999] as const;
export const coreSize = 2136;

type Example = {
  readonly form: string;
  /** One attested reading of the whole word. Never the only accepted answer for the isolated form. */
  readonly reading: string;
  readonly definition: string;
  readonly gloss: Readonly<Record<string, string>>;
};
export type CourseWord = Example & { readonly lexemeId: string };
export type CourseEntry = {
  readonly char: string;
  readonly position: number;
  readonly stage: number;
  readonly examples: readonly CourseWord[];
};

export type CourseData = {
  readonly format: "japanese-listening-course";
  readonly version: 1;
  readonly source: { readonly attribution: string; readonly licenceUrl: string; readonly projectUrl: string; readonly jmdict: string };
  readonly rows: readonly (readonly [string, ...Example[]])[];
};

export type KanjiCourse = {
  readonly source: CourseData["source"];
  readonly reference: KanjiData["source"];
  readonly entries: readonly CourseEntry[];
  /** Only entries with authored examples can start a study session. */
  readonly study: readonly CourseEntry[];
};

export function courseGloss(word: CourseWord, supportLanguage: string): string | undefined {
  const tag = supportLanguage.trim().toLowerCase();
  for (const key of [tag, tag.split("-")[0]]) {
    if (Object.hasOwn(word.gloss, key)) return word.gloss[key];
  }
  return undefined;
}

function courseWord(char: string, example: Example): CourseWord {
  const { form, reading, definition, gloss } = example;
  if (typeof form !== "string" || !form.includes(char) || form.includes("|") || form !== form.trim() ||
      typeof reading !== "string" || !/^[ぁ-ゖー]+$/u.test(reading) ||
      typeof definition !== "string" || !definition.trim() ||
      !gloss || typeof gloss !== "object" || Array.isArray(gloss) ||
      Object.entries(gloss).some(([key, value]) => !/^[a-z]{2,3}(-[a-z0-9]+)*$/u.test(key) || typeof value !== "string" || !value.trim())) {
    throw new Error(`Invalid course example for ${char}.`);
  }
  // Same dictionary form and reading as in lessons. No automatic sense links or synthetic occurrences.
  const { id } = lexemeIdentity({ text: form, lemma: form, lemmaReading: reading });
  return { ...example, lexemeId: id };
}

export function buildKanjiCourse(kanji: KanjiData, data: CourseData): KanjiCourse {
  if (kanji?.format !== "japanese-listening-kanji" || kanji.version !== 1 ||
      data?.format !== "japanese-listening-course" || data.version !== 1 || !Array.isArray(data.rows) ||
      !data.source?.attribution || !data.source.licenceUrl || !data.source.jmdict) {
    throw new Error("Unsupported kanji course data.");
  }
  const chars = Object.keys(kanji.entries);
  const core = (char: string) => kanji.entries[char].g <= 8;
  if (chars.length !== courseMilestones.at(-1) || chars.length !== kanji.count ||
      chars.some(char => !/^\p{Script=Han}$/u.test(char) || ![1, 2, 3, 4, 5, 6, 8, 9, 10].includes(kanji.entries[char].g)) ||
      chars.filter(core).length !== coreSize) throw new Error("Check course milestones against the kanji reference.");

  const examples = new Map<string, CourseWord[]>();
  for (const [char, ...items] of data.rows) {
    if (!Object.hasOwn(kanji.entries, char) || !core(char) || examples.has(char) || items.length < 2) {
      throw new Error(`Invalid or duplicate foundation entry: ${char}.`);
    }
    const words: CourseWord[] = items.map((item: Example) => courseWord(char, item));
    if (new Set(words.map(word => word.form)).size !== words.length) throw new Error(`Duplicate form for ${char}.`);
    examples.set(char, words);
  }
  if (examples.size !== courseMilestones[0]) throw new Error("Incomplete foundation stage.");

  // The authored sequence comes first. Follow with ranked core characters, then the extension.
  // Missing ranks sort last within each group. Unicode code point makes ties reproducible across locales.
  const rank = (char: string) => kanji.entries[char].f ?? Number.MAX_SAFE_INTEGER;
  const rest = chars.filter(char => !examples.has(char)).sort((a, b) =>
    Number(core(b)) - Number(core(a)) || rank(a) - rank(b) || a.codePointAt(0)! - b.codePointAt(0)!);
  const entries = [...examples.keys(), ...rest].map((char, i) => ({
    char, position: i + 1, stage: courseMilestones.findIndex(end => i < end) + 1, examples: examples.get(char) ?? [],
  }));
  return { source: data.source, reference: kanji.source, entries, study: entries.filter(entry => entry.examples.length > 0) };
}

/** A definition narrows the sense, but valid variants may remain (e.g. 毎年).
 * Reveal an example for self-assessment; never reject a different reading automatically. */
export function courseReadingPrompt(word: CourseWord) {
  return {
    prompt: { text: word.form, definition: word.definition },
    reveal: { exampleReading: word.reading, assessment: "self" as const },
  };
}
