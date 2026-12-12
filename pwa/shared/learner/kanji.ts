import { toHiragana, toKatakana } from "../lesson/kana.ts";
import type { Word } from "../lesson/model.ts";
import type { Knowledge } from "./evidence.ts";
import type { Lexeme, Sense } from "./model.ts";

// Kanji analysis, built on the bundled KANJIDIC2 and KRADFILE data (© EDRDG, CC BY-SA 4.0; see
// docs/standalone-pwa/kanji.md). The word stays the unit of learning: a kanji is analysed only in the context of a word
// the learner met, and nothing here derives a word's reading or meaning from its kanji.
//
// What the data can and cannot say:
// - Meanings, on and kun readings, stroke count, grade, JLPT level, frequency: KANJIDIC2.
// - The official (classical, Kangxi) radical: KANJIDIC2's radical number.
// - Visible graphical components: KRADFILE. These are shapes found in the glyph for lookup, not an etymology, and
//   they are not semantic or phonetic components.
// - Semantic and phonetic components and historical etymology: not in the bundled data, so never shown as fact.

export type KanjiEntry = {
  readonly m: readonly string[];
  readonly on: readonly string[];
  readonly kun: readonly string[];
  readonly r: number;
  readonly s: number;
  readonly g: number;
  readonly j?: number;
  readonly f?: number;
  readonly c?: readonly string[];
};

export type KanjiData = {
  readonly format: "japanese-listening-kanji";
  readonly version: 1;
  readonly source: { readonly kanjidic2: { readonly databaseVersion: string; readonly created: string }; readonly attribution: string; readonly licenceUrl: string; readonly projectUrl: string };
  readonly count: number;
  readonly entries: Readonly<Record<string, KanjiEntry>>;
};

const han = /\p{Script=Han}/u;

/** The distinct kanji of a text, in order. */
export function kanjiIn(text: string): string[] {
  return [...new Set(Array.from(text).filter(char => han.test(char) && char !== "々"))];
}

/** The classical radical's character, from its number (the Kangxi Radicals block, normalized to the ideograph). */
export function radicalGlyph(number: number) {
  if (!Number.isInteger(number) || number < 1 || number > 214) return "";
  return String.fromCodePoint(0x2f00 + number - 1).normalize("NFKC");
}

/**
 * The reading each kanji of a word has in its sentence, from the lesson's segmentation, which places each reading
 * over the characters it belongs to. A reading is known for one kanji only when its segment is that kanji alone;
 * a segment of several kanji (金融 きんゆう) gives the reading of the group, never a guessed split.
 */
export function contextualReadings(word: Word): { char: string; reading?: string; group?: { text: string; reading: string } }[] {
  const result: { char: string; reading?: string; group?: { text: string; reading: string } }[] = [];
  for (const [text, reading] of word.segments) {
    const chars = kanjiIn(text);
    for (const char of chars) {
      if (!reading) result.push({ char });
      else if (Array.from(text).length === 1) result.push({ char, reading });
      else result.push({ char, group: { text, reading } });
    }
  }
  return result;
}

/**
 * Whether a contextual reading is one of the kanji's dictionary readings: on (katakana in KANJIDIC2), kun (the stem
 * before the okurigana dot), or neither, as with sound changes (日 as にっ, 金 as がね) and special readings.
 */
export function readingType(entry: KanjiEntry, reading: string): "on" | "kun" | "other" {
  const katakana = toKatakana(reading);
  if (entry.on.some(item => item === katakana)) return "on";
  const hiragana = toHiragana(reading);
  if (entry.kun.some(item => item.replace(/^-|-$/gu, "").split(".")[0] === hiragana)) return "kun";
  return "other";
}

export type SharedKanji = { readonly char: string; readonly words: readonly { readonly lexemeId: string; readonly lemma: string; readonly senseId: string }[] };

/**
 * Kanji that occur in two or more different words with a possible or confirmed reading or pronunciation difficulty.
 * A hypothesis to test, not a conclusion: the words may be hard for unrelated reasons (different readings, rare
 * vocabulary), so the kanji is offered for a closer look and a targeted check, never marked difficult by itself.
 */
export function sharedKanji(views: readonly { lexeme: Lexeme; sense: Sense; knowledge: Knowledge }[], minimum = 2): SharedKanji[] {
  const byChar = new Map<string, Map<string, { lexemeId: string; lemma: string; senseId: string }>>();
  for (const { lexeme, sense, knowledge } of views) {
    const troubled = ["possible", "confirmed"].includes(knowledge.reading.state) || ["possible", "confirmed"].includes(knowledge.pronunciation.state);
    if (!troubled) continue;
    for (const char of kanjiIn(lexeme.lemma)) {
      const words = byChar.get(char) ?? new Map();
      if (!words.has(lexeme.id)) words.set(lexeme.id, { lexemeId: lexeme.id, lemma: lexeme.lemma, senseId: sense.id });
      byChar.set(char, words);
    }
  }
  return [...byChar.entries()]
    .filter(([, words]) => words.size >= minimum)
    .map(([char, words]) => ({ char, words: [...words.values()] }))
    .sort((a, b) => b.words.length - a.words.length || (a.char < b.char ? -1 : 1));
}

/** Other words the learner has met that contain the kanji, for the analysis panel. */
export function wordsWithKanji(lexemes: readonly Lexeme[], char: string, except?: string) {
  return lexemes.filter(lexeme => lexeme.id !== except && lexeme.lemma.includes(char)).map(lexeme => ({ id: lexeme.id, lemma: lexeme.lemma, reading: lexeme.lemmaReading, gloss: lexeme.senses[0]?.gloss ?? "" }));
}
