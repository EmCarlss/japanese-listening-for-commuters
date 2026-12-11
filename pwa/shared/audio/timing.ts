import type { Token } from "../lesson/model.ts";

// Deterministic mapping from speech-provider timing metadata to the lesson's own tokens. The provider reports when
// each character of the synthesized text is spoken. The lesson already knows which characters form each word and
// phrase, so word and phrase timings follow from character offsets. Nothing linguistic is inferred here.
//
// The mapping refuses rather than estimates: when the provider's characters do not cover every spoken character of
// the text, the result is "unavailable" with a reason, never interpolated timings presented as exact.

/** Character timing as returned by a provider, in seconds from the start of the audio. */
export type CharAlignment = {
  readonly characters: readonly string[];
  readonly starts: readonly number[];
  readonly ends: readonly number[];
};

export type TokenTiming = { readonly tokenId: string; readonly start: number; readonly end: number };

/** A phrase's spoken span, and the points where it is cut from the sentence recording. */
export type PhraseTiming = {
  readonly phraseId: string;
  readonly start: number;
  readonly end: number;
  readonly cutStart: number;
  readonly cutEnd: number;
};

export type UnitTiming = {
  /** exact: the provider's characters are the text. mapped: they differ only in spacing or punctuation. */
  readonly status: "exact" | "mapped";
  readonly duration: number;
  readonly tokens: readonly TokenTiming[];
  readonly phrases: readonly PhraseTiming[];
};

export type TimingResult = { readonly ok: true; readonly timing: UnitTiming } | { readonly ok: false; readonly reason: string };

type TimedPhrase = { readonly id: string; readonly tokens: readonly Token[] };

const ignorable = /[\p{P}\p{S}\s]/u;
/** Silence kept before the first spoken character of a recording cut, in seconds. */
export const leadIn = 0.12;
/** Silence kept after the last spoken character of a recording cut, in seconds. */
export const tail = 0.28;

function chars(text: string) {
  return Array.from(text.normalize("NFC"));
}

/** Checks that an alignment is internally consistent before it is trusted. */
export function checkAlignment(alignment: CharAlignment): string | undefined {
  const { characters, starts, ends } = alignment;
  if (characters.length === 0) return "the alignment is empty";
  if (starts.length !== characters.length || ends.length !== characters.length) {
    return "the alignment's character and time lists have different lengths";
  }
  for (let index = 0; index < characters.length; index++) {
    const start = starts[index];
    const end = ends[index];
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) {
      return `character ${index} has an invalid time span`;
    }
    if (index > 0 && start + 0.05 < starts[index - 1]) return `character ${index} starts before the previous character`;
  }
  return undefined;
}

/**
 * Times for every character of `text`, taken from the alignment. Characters are matched in order with a
 * longest-common-subsequence alignment that only skips punctuation, symbols and spaces on either side. A spoken
 * character of the text that the alignment does not contain makes the mapping fail.
 */
export function characterTimes(text: string, alignment: CharAlignment):
  | { ok: true; exact: boolean; times: ({ start: number; end: number } | undefined)[] }
  | { ok: false; reason: string } {
  const problem = checkAlignment(alignment);
  if (problem) return { ok: false, reason: problem };
  const target = chars(text);
  const source = alignment.characters.map(character => character.normalize("NFC"));
  // Providers may report one entry per code point or occasionally a multi-character entry. Expand to code points,
  // sharing the entry's time span.
  const expanded: { char: string; start: number; end: number }[] = [];
  source.forEach((entry, index) => {
    for (const char of Array.from(entry)) expanded.push({ char, start: alignment.starts[index], end: alignment.ends[index] });
  });
  if (expanded.map(item => item.char).join("") === target.join("")) {
    return { ok: true, exact: true, times: expanded.map(({ start, end }) => ({ start, end })) };
  }

  // Edit alignment where only ignorable characters may be inserted or deleted, and equal characters match.
  const n = target.length;
  const m = expanded.length;
  if (n * m > 1_000_000) return { ok: false, reason: "the text is too long to align" };
  const infinity = Number.MAX_SAFE_INTEGER;
  const cost = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(infinity));
  cost[0][0] = 0;
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      const current = cost[i][j];
      if (current === infinity) continue;
      if (i < n && j < m && target[i] === expanded[j].char && current < cost[i + 1][j + 1]) cost[i + 1][j + 1] = current;
      if (i < n && ignorable.test(target[i]) && current + 1 < cost[i + 1][j]) cost[i + 1][j] = current + 1;
      if (j < m && ignorable.test(expanded[j].char) && current + 1 < cost[i][j + 1]) cost[i][j + 1] = current + 1;
    }
  }
  if (cost[n][m] === infinity) {
    return { ok: false, reason: "the spoken characters differ from the text, for example after number or kanji normalization" };
  }
  const times: ({ start: number; end: number } | undefined)[] = new Array(n).fill(undefined);
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && target[i - 1] === expanded[j - 1].char && cost[i - 1][j - 1] === cost[i][j]) {
      times[i - 1] = { start: expanded[j - 1].start, end: expanded[j - 1].end };
      i--;
      j--;
    } else if (i > 0 && ignorable.test(target[i - 1]) && cost[i - 1][j] === cost[i][j] - 1) {
      i--;
    } else {
      j--;
    }
  }
  return { ok: true, exact: false, times };
}

function spoken(token: Token) {
  return token.kind === "word";
}

/**
 * Word and phrase timings for a recording of `phrases`, whose texts join to the recorded text. `duration` is the
 * recording's length; without it the last cut ends a short tail after the last spoken character.
 */
export function unitTiming(phrases: readonly TimedPhrase[], alignment: CharAlignment, duration?: number): TimingResult {
  const text = phrases.map(phrase => phrase.tokens.map(token => token.text).join("")).join("");
  const mapped = characterTimes(text, alignment);
  if (!mapped.ok) return mapped;

  const tokens: TokenTiming[] = [];
  const spans: { id: string; start: number; end: number }[] = [];
  let offset = 0;
  for (const phrase of phrases) {
    let phraseStart = Infinity;
    let phraseEnd = -Infinity;
    for (const token of phrase.tokens) {
      const length = chars(token.text).length;
      const times = mapped.times.slice(offset, offset + length);
      offset += length;
      if (!spoken(token)) continue;
      const known = times.filter((time): time is { start: number; end: number } => time !== undefined);
      if (known.length === 0) return { ok: false, reason: `no timing for ${JSON.stringify(token.text)}` };
      const start = Math.min(...known.map(time => time.start));
      const end = Math.max(...known.map(time => time.end));
      tokens.push({ tokenId: token.id, start, end });
      phraseStart = Math.min(phraseStart, start);
      phraseEnd = Math.max(phraseEnd, end);
    }
    if (phraseStart === Infinity) return { ok: false, reason: `phrase ${phrase.id} has no spoken words` };
    spans.push({ id: phrase.id, start: phraseStart, end: phraseEnd });
  }

  const lastEnd = spans[spans.length - 1].end;
  const total = duration !== undefined && Number.isFinite(duration) && duration > 0 ? Math.max(duration, lastEnd) : lastEnd + tail;
  const cuts: number[] = [];
  for (let index = 0; index < spans.length - 1; index++) {
    const gapStart = spans[index].end;
    const gapEnd = spans[index + 1].start;
    cuts.push(gapEnd > gapStart ? (gapStart + gapEnd) / 2 : gapEnd);
  }
  const phraseTimings = spans.map((span, index): PhraseTiming => ({
    phraseId: span.id,
    start: span.start,
    end: span.end,
    cutStart: index === 0 ? Math.max(0, span.start - leadIn) : cuts[index - 1],
    cutEnd: index === spans.length - 1 ? Math.min(total, span.end + tail) : cuts[index],
  }));
  return { ok: true, timing: { status: mapped.exact ? "exact" : "mapped", duration: total, tokens, phrases: phraseTimings } };
}

/** Timings shifted so that `origin` becomes zero, for playing a cut of a longer recording. */
export function shiftTimings(tokens: readonly TokenTiming[], origin: number): TokenTiming[] {
  return tokens.map(token => ({ tokenId: token.tokenId, start: token.start - origin, end: token.end - origin }));
}

/**
 * Index of the word being spoken at time `t`: the last word that has started. A word stays current through the
 * pause after it, until the next word starts. Returns -1 before the first word.
 */
export function activeTokenIndex(tokens: readonly TokenTiming[], t: number) {
  let low = 0;
  let high = tokens.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (tokens[middle].start <= t) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}
