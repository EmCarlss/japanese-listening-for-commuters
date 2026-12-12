// Speech-text normalization: the text sent to a speech provider, derived deterministically from the lesson text it
// speaks. The lesson text itself is never changed. Normalization only removes or replaces punctuation, symbols and
// spaces, the characters a provider may read aloud by name ("ten", "kakko") instead of treating them as prosody. Every
// spoken character (letters, kana, kanji, digits) reaches the provider unchanged and in order, so the provider's
// character timing still maps onto the lesson's words.
//
// What is spoken decides how much punctuation helps:
//
// | Utterance | Kept                                                         | Removed or replaced                        |
// | sentence  | 、。？！ (Western forms become Japanese ones), 「」『』, ・, 〜, | an opening bracket, dash or ellipsis       |
// |           | %, and punctuation inside numbers, dates, times and Latin    | becomes a pause 、; closing brackets,      |
// |           | words                                                        | decorative symbols and stray quotes go     |
// | phrase    | as sentence inside the phrase; a final ？ or ！ for intonation | everything else at either edge             |
// | word      | punctuation inside numbers and Latin words only              | all other punctuation                      |
//
// Which characters are punctuation, and whether a mark sits between digits or Latin letters, are orthographic facts
// decided here. Readings and meaning are not: an isolated word is spoken from its contextual pronunciation, which the
// lesson's language model established, never from rules applied to its written form.

import type { Utterance } from "./speech.ts";

/** Version of the rules below. Part of the cache key of every recording whose text they change. */
export const normalizationVersion = 1;

export type SpeechInput = {
  /** The text sent to the provider. */
  readonly text: string;
  /** For each code point of text, the index of the source code point it comes from. Nothing is inserted. */
  readonly source: readonly number[];
  /** Whether text differs from the source text. */
  readonly changed: boolean;
};

type Role =
  | "keep" // spoken, or punctuation that is part of a number, a date or a foreign expression
  | "pause" // a short pause: 、
  | "stop" // the end of a sentence: 。
  | "question"
  | "exclaim"
  | "quote" // Japanese quotation marks: kept in sentences, removed at the edges of shorter units
  | "separator" // middle dot, wave dash, slash: kept inside sentences and phrases, removed from words and edges
  | "remove";

type Item = { char: string; source: number; role: Role };

const digit = /[0-9０-９]/u;
const latin = /[A-Za-zＡ-Ｚａ-ｚ]/u;
const space = /[\s　]/u;
const commas = new Set([",", "，", "、", "､", "﹐", "﹑"]);
const periods = new Set([".", "．", "。", "｡", "﹒"]);
const questions = new Set(["?", "？", "⁇", "⁈"]);
const exclamations = new Set(["!", "！", "‼", "⁉"]);
const colons = new Set([":", "：", ";", "；"]);
const japaneseQuotes = new Set(["「", "」", "『", "』", "﹁", "﹂", "﹃", "﹄"]);
const otherQuotes = new Set(["\"", "“", "”", "„", "‟", "〝", "〞", "〟", "«", "»", "‹", "›", "'", "‘", "’", "‚", "‛", "＂", "＇"]);
const openingBrackets = new Set(["(", "（", "[", "［", "{", "｛", "【", "〔", "〈", "《", "〖", "〘", "〚", "｟", "⦅"]);
const closingBrackets = new Set([")", "）", "]", "］", "}", "｝", "】", "〕", "〉", "》", "〗", "〙", "〛", "｠", "⦆"]);
/** Punctuation characters that are read as words: kept wherever they are. */
const spokenMarks = new Set(["%", "％", "‰", "‱", "#", "＃", "&", "＆", "@", "＠", "′", "″", "§"]);
const middleDots = new Set(["・", "･", "·", "‧", "•"]);
const ellipses = new Set(["…", "‥", "⋯"]);
const dashes = new Set(["―", "—", "–", "‒", "─", "━", "‐", "‑", "-", "－", "⁃", "﹘"]);
const waveDashes = new Set(["〜", "～", "〰"]);
const slashes = new Set(["/", "／"]);
const decorative = /[※★☆●○◎◯◆◇■□▲△▼▽►◄→←↑↓⇒⇔⇐↔♪♫♬♩♥♡♦♣♠✓✔✗✘❖〓]|\p{Extended_Pictographic}/u;
const ignorable = /[\p{P}\p{S}\s]/u;

function at(chars: readonly string[], index: number) {
  return index >= 0 && index < chars.length ? chars[index] : "";
}

/** The role of the character at index, from the character and its neighbours. */
function roleOf(chars: readonly string[], index: number): Role {
  const char = chars[index];
  const before = at(chars, index - 1);
  const after = at(chars, index + 1);
  const betweenDigits = digit.test(before) && digit.test(after);
  if (space.test(char)) {
    // Spaces separate Latin words ("New York", "Apple, Google"); between Japanese words they are not spoken.
    const western = latin.test(before) || digit.test(before) || before === "," || before === ".";
    return western && (latin.test(after) || digit.test(after)) ? "keep" : "remove";
  }
  if (commas.has(char)) {
    if ((char === "," || char === "，") && (betweenDigits || latin.test(before))) return "keep";
    return "pause";
  }
  if (periods.has(char)) {
    // A run of periods is an ellipsis: a pause, never read as "dot dot dot".
    if ((char === "." || char === "．") && (at(chars, index - 1) === char || after === char)) return "pause";
    if ((char === "." || char === "．") && (betweenDigits || latin.test(before))) return "keep";
    return "stop";
  }
  if (questions.has(char)) return "question";
  if (exclamations.has(char)) return "exclaim";
  if (colons.has(char)) return (char === ":" || char === "：") && betweenDigits ? "keep" : "pause";
  if (japaneseQuotes.has(char)) return "quote";
  if (otherQuotes.has(char)) return (char === "'" || char === "’") && latin.test(before) && latin.test(after) ? "keep" : "remove";
  // A parenthetical is set off by a pause before it; after it, speech continues (日本銀行（日銀）は → 日本銀行、日銀は).
  if (openingBrackets.has(char)) return "pause";
  if (closingBrackets.has(char)) return "remove";
  if (spokenMarks.has(char)) return "keep";
  if (middleDots.has(char)) {
    // A run of middle dots is an ellipsis.
    if (middleDots.has(before) || middleDots.has(after)) return "pause";
    return "separator";
  }
  if (ellipses.has(char)) return "pause";
  if (dashes.has(char)) {
    if ((latin.test(before) || digit.test(before)) && (latin.test(after) || digit.test(after))) return "keep";
    if ((char === "-" || char === "－") && digit.test(after) && !digit.test(before)) return "keep"; // a minus sign
    return "pause";
  }
  if (waveDashes.has(char)) return "separator";
  // Between digits or Latin letters a slash is part of a date, fraction or unit (2026/12/12, km/h).
  if (slashes.has(char)) return (digit.test(before) || latin.test(before)) && (digit.test(after) || latin.test(after)) ? "keep" : "separator";
  if (decorative.test(char)) return "remove";
  // Other punctuation is not part of what is said; other symbols (%, ℃, ¥, +) are, and the provider reads them.
  if (/\p{P}/u.test(char)) return "remove";
  return "keep";
}

const canonical: Partial<Record<Role, string>> = { pause: "、", stop: "。", question: "？", exclaim: "！" };
const prosodic = new Set<Role>(["pause", "stop", "question", "exclaim"]);
const strength: Partial<Record<Role, number>> = { pause: 1, stop: 2, exclaim: 3, question: 4 };

/**
 * The provider text for a lesson text. Text in other languages than Japanese (translations) is sent unchanged:
 * its punctuation follows that language's conventions, which providers handle.
 */
export function speechInput(text: string, language: string, utterance: Utterance = "sentence"): SpeechInput {
  const chars = Array.from(text);
  if (utterance === "verbatim" || !language.toLowerCase().startsWith("ja")) {
    return { text, source: chars.map((_, index) => index), changed: false };
  }
  let items: Item[] = chars.map((char, index) => ({ char, source: index, role: roleOf(chars, index) }));

  if (utterance === "word") {
    items = items.filter(item => item.role === "keep");
  } else {
    if (utterance === "phrase") items = items.filter(item => item.role !== "quote");
    items = items.filter(item => item.role !== "remove");
    // One mark per pause: the strongest of adjacent marks, so "」。" or "）、" never produce two pauses.
    const collapsed: Item[] = [];
    for (const item of items) {
      const last = collapsed.at(-1);
      if (prosodic.has(item.role) && last && prosodic.has(last.role)) {
        if ((strength[item.role] ?? 0) > (strength[last.role] ?? 0)) collapsed[collapsed.length - 1] = item;
        continue;
      }
      collapsed.push(item);
    }
    items = collapsed;
    const edge = (item: Item) => item.role !== "keep" && (utterance === "phrase" || prosodic.has(item.role));
    while (items.length > 0 && edge(items[0])) items.shift();
    // The end: a sentence keeps its final 。？！ and drops a trailing pause. A phrase keeps only a final ？ or ！,
    // which carry intonation; anything else at its end would at best be silent and at worst read aloud.
    for (;;) {
      const last = items.at(-1);
      if (!last || last.role === "keep") break;
      if (last.role === "question" || last.role === "exclaim") break;
      if (utterance === "sentence" && (last.role === "stop" || last.role === "quote")) break;
      if (utterance === "sentence" && last.role === "separator") break;
      items.pop();
    }
    if (utterance === "phrase") {
      // A final ？ or ！ after edge marks that were removed is still the phrase's end; marks before it are not.
      while (items.length > 1 && prosodic.has(items[items.length - 1].role) && items[items.length - 2].role !== "keep") items.splice(items.length - 2, 1);
    }
  }
  const output = items.map(item => canonical[item.role] ?? item.char);
  const normalized = output.join("");
  return { text: normalized, source: items.map(item => item.source), changed: normalized !== text };
}

/**
 * Whether two texts have the same spoken characters in the same order, ignoring punctuation, symbols and spaces.
 * Normalization must preserve this, because it is what lets the provider's timing of its input map to the lesson.
 */
export function sameSpokenCharacters(a: string, b: string) {
  const spoken = (text: string) => Array.from(text).filter(char => !ignorable.test(char)).join("");
  return spoken(a) === spoken(b);
}
