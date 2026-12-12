import { characterRuns, hiraganaReading } from "./kana.ts";
import type { Segment } from "./model.ts";

// Simple Japanese definitions arrive from the language model as text with the reading of every kanji run in square
// brackets directly after it: 中央[ちゅうおう]銀行[ぎんこう]が決[き]める金利[きんり]。 This module turns that notation
// into segments, the same [text, reading] shape the lesson uses for furigana, and refuses text that leaves any kanji,
// digit or Latin run without a reading. It checks form only; whether a reading is correct is the model's judgment.

export type AnnotatedResult = { readonly ok: true; readonly segments: Segment[]; readonly plain: string } | { readonly ok: false; readonly reason: string };

export function parseAnnotated(input: string): AnnotatedResult {
  const segments: Segment[] = [];
  let plain = "";
  let buffer = "";
  const characters = Array.from(input);
  for (let index = 0; index < characters.length; index++) {
    const character = characters[index];
    if (character === "]") return { ok: false, reason: "has a ] without a matching [" };
    if (character !== "[") {
      buffer += character;
      continue;
    }
    const close = characters.indexOf("]", index + 1);
    if (close === -1) return { ok: false, reason: "has a [ without a matching ]" };
    const reading = characters.slice(index + 1, close).join("");
    if (reading.includes("[")) return { ok: false, reason: "has nested brackets" };
    if (!hiraganaReading.test(reading)) return { ok: false, reason: `has the reading [${reading}], which is not hiragana` };
    const runs = characterRuns(buffer);
    const base = runs.at(-1);
    if (!base || base.kind !== "other") {
      return { ok: false, reason: `has the reading [${reading}] after ${JSON.stringify(buffer.slice(-4))}; put each reading directly after the kanji it belongs to` };
    }
    const before = buffer.slice(0, buffer.length - base.text.length);
    if (before) segments.push([before]);
    segments.push([base.text, reading]);
    plain += buffer;
    buffer = "";
    index = close;
  }
  if (buffer) segments.push([buffer]);
  plain += buffer;
  for (const segment of segments) {
    if (segment[1] !== undefined) continue;
    const missing = characterRuns(segment[0]).find(run => run.kind === "other");
    if (missing) return { ok: false, reason: `gives no reading for ${JSON.stringify(missing.text)}` };
  }
  return { ok: true, segments: merge(segments), plain };
}

function merge(segments: Segment[]) {
  const merged: Segment[] = [];
  for (const segment of segments) {
    const last = merged.at(-1);
    if (last && last[1] === undefined && segment[1] === undefined) merged[merged.length - 1] = [last[0] + segment[0]];
    else merged.push(segment);
  }
  return merged;
}

/** The annotated notation for segments, the inverse of parseAnnotated. */
export function formatAnnotated(segments: readonly Segment[]) {
  return segments.map(([text, reading]) => (reading ? `${text}[${reading}]` : text)).join("");
}

/** The plain written text of segments, without readings. */
export function segmentsText(segments: readonly Segment[]) {
  return segments.map(([text]) => text).join("");
}

/** Use only the model's established readings. Never infer a reading for an unannotated character. */
export function kanaDefinition(segments: readonly Segment[]): string | undefined {
  const kana = segments.map(([written, reading]) => reading ?? written).join("");
  return /[ぁ-ゖァ-ヴ]/u.test(kana) && /^[ぁ-ゖァ-ヴー\p{P}\s〜～]+$/u.test(kana) ? kana : undefined;
}
