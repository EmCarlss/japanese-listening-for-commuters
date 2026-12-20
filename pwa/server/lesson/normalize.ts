import { katakanaPronunciation, toKatakana } from "../../shared/lesson/kana.ts";
import { lessonOutputSchema, type LessonOutput } from "./validate.ts";

type Phrase = LessonOutput["sentences"][number]["phrases"][number];
export type Correction = { kind: "punctuation" | "whitespace" | "script"; path: string };

// Only redundant, standalone Japanese separators. Never infer a missing digit, word,
// decimal point, quotation mark or even a pause from the neighbouring words.
function restoreSeparator(phrase: Phrase) {
  const tokens = phrase.tokens;
  const last = tokens.at(-1);
  if (!last || !/^(?:、+|。+)$/u.test(last.text)) return false;
  const mark = last.text[0];
  const plain = (token: typeof last) => Object.entries(token).every(([key, value]) =>
    key === "text" || value == null || (key === "romaji" && /^[,.、。]+$/u.test(value)));
  if (!plain(last) || !phrase.text.endsWith(mark) || phrase.text.endsWith(mark + mark)) return false;
  const before = tokens.slice(0, -1).map(token => token.text).join("");
  if (before === phrase.text && last.text === mark && tokens.at(-2)?.text === mark) {
    tokens.pop();
    return true;
  }
  if (last.text.length === 2 && before + mark === phrase.text) {
    last.text = mark;
    last.romaji = undefined;
    return true;
  }
  return false;
}

/** Zod returns a separate draft. Keep top-level source and plot metadata unchanged.
 * The caller validates the entire result again before it can become a lesson. */
export function normalizeDraft(raw: unknown) {
  const parsed = lessonOutputSchema.safeParse(raw);
  const corrections: Correction[] = [];
  if (!parsed.success) return { output: raw, corrections, draft: undefined };
  const draft = parsed.data;
  for (const [s, sentence] of draft.sentences.entries()) {
    const aligned = sentence.phrases.map(p => p.text).join("") === sentence.text;
    for (const [p, phrase] of sentence.phrases.entries()) {
      const prefix = `sentences[${s}].phrases[${p}].tokens`;
      if (aligned && restoreSeparator(phrase)) corrections.push({ kind: "punctuation", path: prefix });
      for (const [t, token] of phrase.tokens.entries()) {
        for (const field of ["reading", "meaning", "romaji", "pronunciation", "lemma", "lemma_reading", "definition_ja", "pos"] as const) {
          const value = token[field];
          if (value && value !== value.trim()) {
            token[field] = value.trim();
            corrections.push({ kind: "whitespace", path: `${prefix}[${t}].${field}` });
          }
        }
        // Convert only a pronunciation the model supplied. Never substitute its dictionary reading.
        const spoken = token.pronunciation;
        if (spoken && /[ぁ-ゔ]/u.test(spoken) && katakanaPronunciation.test(toKatakana(spoken))) {
          token.pronunciation = toKatakana(spoken);
          corrections.push({ kind: "script", path: `${prefix}[${t}].pronunciation` });
        }
      }
    }
  }
  return { output: { ...raw as object, ...draft }, draft, corrections };
}
