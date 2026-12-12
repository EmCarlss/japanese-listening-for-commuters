import { ExternalLink } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { contextualReadings, type KanjiData, type KanjiEntry, kanjiIn, radicalGlyph, readingType, wordsWithKanji } from "../../shared/learner/kanji.ts";
import type { Lexeme } from "../../shared/learner/model.ts";
import type { Word } from "../../shared/lesson/model.ts";
import { format, type Labels } from "../app/i18n.ts";
import { observeKanji } from "../app/learner.ts";
import { loadKanjiData } from "../kanji/data.ts";

// Optional analysis of the kanji in a word the learner met. The word stays the unit: its own reading and meaning come
// from the lesson, and the panel adds what reliable data says about each kanji, prioritizing its role in this word.
// Graphical components are labelled as such; semantic and phonetic components and etymology are absent from the data
// and so never shown. The EDRDG attribution is on every display of the data, as its licence requires.

export function KanjiPanel({ text, word, lexemeId, lexemes, labels }: {
  /** The word's written form or lemma. */
  text: string;
  /** The occurrence, when known, for the reading each kanji has in it. */
  word?: Word;
  lexemeId?: string;
  lexemes: readonly Lexeme[];
  labels: Labels;
}) {
  const chars = useMemo(() => kanjiIn(text), [text]);
  const [data, setData] = useState<KanjiData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(chars[0]);

  useEffect(() => {
    let active = true;
    loadKanjiData().then(value => active && setData(value), failure => active && setError(failure instanceof Error ? failure.message : String(failure)));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (selected) void observeKanji(selected, lexemeId);
  }, [selected, lexemeId]);

  if (chars.length === 0) return null;
  const contextual = word ? contextualReadings(word).find(item => item.char === selected) : undefined;
  const entry = data?.entries[selected];

  return (
    <div className="kanji-panel">
      {chars.length > 1 && (
        <div className="kanji-tabs" role="tablist" aria-label={format(labels.kanjiIn, { word: text })}>
          {chars.map(char => (
            <button key={char} type="button" role="tab" aria-selected={char === selected} lang="ja" onClick={() => setSelected(char)}>{char}</button>
          ))}
        </div>
      )}
      {error && <p className="notice">{error}</p>}
      {!data && !error && <p className="hint">{labels.kanjiLoading}</p>}
      {data && !entry && <p className="notice">{format(labels.kanjiNoData, { char: selected })}</p>}
      {data && entry && <KanjiDetail char={selected} entry={entry} contextual={contextual} labels={labels} others={wordsWithKanji(lexemes, selected, lexemeId)} />}
      {data && (
        <p className="kanji-attribution">
          {labels.kanjiAttribution}{" "}
          <a href={data.source.licenceUrl} target="_blank" rel="noreferrer">EDRDG <ExternalLink aria-hidden /></a>
        </p>
      )}
    </div>
  );
}

function KanjiDetail({ char, entry, contextual, labels, others }: {
  char: string;
  entry: KanjiEntry;
  contextual: ReturnType<typeof contextualReadings>[number] | undefined;
  labels: Labels;
  others: ReturnType<typeof wordsWithKanji>;
}) {
  const grade = entry.g <= 6 ? format(labels.kanjiGrade, { grade: entry.g }) : entry.g === 8 ? labels.kanjiJoyo : labels.kanjiJinmeiyo;
  const facts = [format(labels.kanjiStrokes, { count: entry.s }), grade, entry.j ? format(labels.kanjiJlpt, { level: entry.j }) : null, entry.f ? format(labels.kanjiFrequency, { rank: entry.f }) : null].filter(Boolean);
  const type = contextual?.reading ? readingType(entry, contextual.reading) : undefined;
  return (
    <div className="kanji-detail">
      <div className="kanji-head">
        <span className="kanji-glyph" lang="ja">{char}</span>
        <div>
          <p className="kanji-meanings" lang="en">{entry.m.join(", ")}</p>
          <p className="kanji-facts">{facts.join(" · ")}</p>
        </div>
      </div>
      {contextual && (contextual.reading || contextual.group) && (
        <p className="kanji-in-word">
          <span className="field-label">{labels.kanjiInWord}</span>
          {contextual.reading
            ? <span><span lang="ja">{contextual.reading}</span> · {type === "on" ? labels.readingOn : type === "kun" ? labels.readingKun : labels.readingOther}</span>
            : contextual.group && <span lang="ja">{format(labels.kanjiGroupReading, { text: contextual.group.text, reading: contextual.group.reading })}</span>}
        </p>
      )}
      <dl className="kanji-readings">
        {entry.on.length > 0 && <><dt>{labels.kanjiOn}</dt><dd lang="ja">{entry.on.join("、")}</dd></>}
        {entry.kun.length > 0 && <><dt>{labels.kanjiKun}</dt><dd lang="ja">{entry.kun.join("、")}</dd></>}
        <dt>{labels.kanjiRadical}</dt>
        <dd><span><span lang="ja">{radicalGlyph(entry.r)}</span> · {format(labels.kanjiRadicalNumber, { number: entry.r })}</span></dd>
        {entry.c && entry.c.length > 0 && <><dt>{labels.kanjiComponents}</dt><dd><span lang="ja">{entry.c.join(" ")}</span><span className="kanji-note">{labels.kanjiComponentsHint}</span></dd></>}
      </dl>
      {others.length > 0 && (
        <div className="kanji-others">
          <span className="field-label">{format(labels.kanjiOtherWords, { char })}</span>
          <ul>
            {others.slice(0, 8).map(item => (
              <li key={item.id}><span lang="ja">{item.reading !== item.lemma ? <ruby>{item.lemma}<rt>{item.reading}</rt></ruby> : item.lemma}</span> <span className="hint" dir="auto">{item.gloss}</span></li>
            ))}
          </ul>
        </div>
      )}
      <p className="kanji-note">{labels.kanjiNotAvailable}</p>
    </div>
  );
}
