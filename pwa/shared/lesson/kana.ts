// Deterministic operations on kana that the language model has already established: character classes, script
// conversion and mora segmentation. Nothing here decides how a word is read or pronounced. Readings and contextual
// pronunciations come from the lesson; this module only splits and converts them by fixed orthographic rules.

/** Hiragana and katakana, including the long-vowel mark. Small ヵ and ヶ count as kanji-like: they need a reading. */
export const kanaCharacter = /[ぁ-ゖァ-ヴー]/u;
const markCharacter = /[\p{P}\p{S}\s]/u;

export type CharacterRun = { kind: "kana" | "mark" | "other"; text: string };

/** Splits text into runs of kana, punctuation and everything else (kanji, digits, Latin letters). */
export function characterRuns(text: string): CharacterRun[] {
  const result: CharacterRun[] = [];
  for (const character of text) {
    const kind = kanaCharacter.test(character) ? "kana" : markCharacter.test(character) ? "mark" : "other";
    const last = result.at(-1);
    if (last?.kind === kind) last.text += character;
    else result.push({ kind, text: character });
  }
  return result;
}

/** Whether a written form contains characters whose reading is not written in kana. */
export function needsReading(text: string) {
  return characterRuns(text).some(run => run.kind === "other");
}

export function toHiragana(text: string) {
  return text.replace(/[ァ-ヴ]/gu, character => String.fromCharCode(character.charCodeAt(0) - 0x60));
}

export function toKatakana(text: string) {
  return text.replace(/[ぁ-ゔ]/gu, character => String.fromCharCode(character.charCodeAt(0) + 0x60));
}

export const hiraganaReading = /^[ぁ-ゖー]+$/u;
export const katakanaPronunciation = /^[ァ-ヴー]+$/u;
export const kanaOnly = /^[ぁ-ゖァ-ヴー]+$/u;

/** Small kana that join the preceding kana into one mora (きょ, シャ, ティ, ファ). っ/ッ is a mora of its own. */
const joining = new Set(Array.from("ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ"));
const special = new Set(Array.from("っッんンー"));

/**
 * The morae of a kana string: combined kana such as きょ stay one mora, while the geminate っ, the moraic ん and the
 * long-vowel mark ー are each a mora. Returns the morae in the script they were written in.
 */
export function morae(kana: string): string[] {
  const result: string[] = [];
  for (const character of kana) {
    const last = result.at(-1);
    if (joining.has(character) && last !== undefined && !special.has(last)) result[result.length - 1] = last + character;
    else result.push(character);
  }
  return result;
}

export function moraCount(kana: string) {
  return morae(kana).length;
}

// The vowel of each katakana mora, read from its final kana. A fixed table of the syllabary, not a linguistic rule.
const vowelRows: Record<string, string> = {
  ア: "アカサタナハマヤラワガザダバパァャヮ",
  イ: "イキシチニヒミリギジヂビピィ",
  ウ: "ウクスツヌフムユルグズヅブプゥュヴ",
  エ: "エケセテネヘメレゲゼデベペェ",
  オ: "オコソトノホモヨロヲゴゾドボポォョ",
};
const vowelOf = new Map<string, string>();
for (const [vowel, row] of Object.entries(vowelRows)) for (const character of row) vowelOf.set(character, vowel);

/** The vowel kana (ア, イ, ウ, エ, オ) a katakana mora ends in, or undefined for ン, ッ and ー. */
export function moraVowel(mora: string) {
  const last = Array.from(mora).at(-1);
  return last === undefined ? undefined : vowelOf.get(last);
}
