// Character error rate between a transcription of synthesized speech and its source text. Punctuation, symbols and
// spaces are ignored and widths are unified, so the measure reflects spoken content. A transcriber may write the same
// word in kana instead of kanji, which this measure counts as an error; read it as an upper bound.

function normalize(text: string) {
  return Array.from(text.normalize("NFKC").replace(/[\p{P}\p{S}\s]/gu, ""));
}

export function characterErrorRate(hypothesis: string, reference: string) {
  const a = normalize(hypothesis);
  const b = normalize(reference);
  if (b.length === 0) return a.length === 0 ? 0 : 1;
  let previous = Array.from({ length: a.length + 1 }, (_, index) => index);
  for (let j = 1; j <= b.length; j++) {
    const current = [j];
    for (let i = 1; i <= a.length; i++) {
      current[i] = Math.min(previous[i] + 1, current[i - 1] + 1, previous[i - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return Math.min(1, previous[a.length] / b.length);
}
