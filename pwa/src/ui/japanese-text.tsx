import { Fragment, memo } from "react";
import type { Phrase, ReadingGuide, Segment, Token, Word } from "../../shared/lesson/model.ts";

// The sentence as one stable layout, the same in listening and in reading, in phrase and in sentence mode, so that
// no word ever moves when the learner switches between them or reveals a reading.
//
// Listening: each word's glyphs are present but transparent and drawn as a word-shaped silhouette (or a heavy blur),
// so the learner sees the sentence's length, its words and where speech is, but cannot read it. The spoken word is
// highlighted and stays obscured. Obscured glyphs are hidden from assistive technology, never shown in a tooltip,
// and cannot be selected or looked up; a hidden word is announced only by its position ("Word 3 of 9").
//
// Investigating one word while listening: only that word becomes visible, in place, optionally with its reading;
// everything else stays obscured.
//
// Reading: words in revealed phrases are visible. A word's reading guide (furigana by default, romaji if preferred,
// never both) appears directly above it once the learner asks for help with it, positioned inside the line's reserved
// half-leading so that nothing moves. Furigana sits over the kanji its reading belongs to.

export type SpokenState = {
  /** Word token ids in spoken order. */
  readonly order: readonly string[];
  /** Index into order of the word being spoken, -1 before the first. */
  readonly active: number;
};

type Props = {
  phrases: readonly Phrase[];
  /** Phrases of the current unit; the others are shown quieter. */
  unitPhraseIds: ReadonlySet<string>;
  /** Phrases whose text is revealed. */
  visiblePhraseIds: ReadonlySet<string>;
  /** Assistance level reached per word: from 1 the reading guide shows above it. */
  assist: Readonly<Record<string, number>>;
  selectedId: string | undefined;
  guide: ReadingGuide;
  spoken: SpokenState | null;
  /** The word being articulated slowly. */
  articulatingId?: string;
  /** The one word shown while listening, and whether its reading guide shows above it. */
  peek?: { readonly wordId: string; readonly reading: boolean } | undefined;
  veil: "silhouette" | "blur";
  onWord: (word: Word, visible: boolean, clickCount?: number) => void;
  /** Accessible name of an obscured word, from its position. */
  wordLabel: (position: number, total: number) => string;
  /** Accessible description of the sentence while any of it is obscured. */
  hiddenLabel: string;
  /** Review words, marked only once their text is visible: marking a hidden word would reveal which word is tested. */
  targetIds?: ReadonlySet<string>;
  /**
   * A hidden word outlined as the one a question is about ("the marked word"): its position and length only, never
   * its text.
   */
  markedId?: string;
};

const opening = /^[\p{Ps}\p{Pi}]+$/u;

/**
 * Tokens grouped so that a line never starts with closing punctuation (、。」) or ends with opening punctuation (「):
 * each group is kept on one line. Pure presentation of the established token order.
 */
export function glueGroups(tokens: readonly Token[]): Token[][] {
  const groups: Token[][] = [];
  let pendingOpen: Token[] = [];
  for (const token of tokens) {
    if (token.kind === "punctuation" && opening.test(token.text)) {
      pendingOpen.push(token);
    } else if (token.kind === "punctuation" && groups.length > 0 && pendingOpen.length === 0) {
      groups[groups.length - 1].push(token);
    } else {
      groups.push([...pendingOpen, token]);
      pendingOpen = [];
    }
  }
  if (pendingOpen.length > 0) groups.push(pendingOpen);
  return groups;
}

/** Typographic size class from the sentence length, so that short sentences are large and long ones still fit. */
export function sizeClass(characters: number) {
  return characters <= 14 ? "l" : characters <= 30 ? "m" : characters <= 52 ? "s" : "xs";
}

function Glyphs({ segments, furigana }: { segments: readonly Segment[]; furigana: boolean }) {
  return (
    <>
      {segments.map(([text, reading], index) => (
        <span key={index} className="segment">
          {text}
          {furigana && reading && <span className="annotation" aria-hidden="true">{reading}</span>}
        </span>
      ))}
    </>
  );
}

function WordView({ word, position, total, visible, peeked, peekReading, inUnit, selected, level, guide, state, articulating, target, marked, onWord, wordLabel }: {
  word: Word;
  position: number;
  total: number;
  visible: boolean;
  peeked: boolean;
  peekReading: boolean;
  inUnit: boolean;
  selected: boolean;
  level: number | undefined;
  guide: ReadingGuide;
  state: "past" | "current" | undefined;
  articulating: boolean;
  target: boolean;
  marked: boolean;
  onWord: Props["onWord"];
  wordLabel: Props["wordLabel"];
}) {
  const guided = (visible && level !== undefined && level >= 1) || (peeked && peekReading);
  const furigana = guided && guide === "furigana" && word.reading !== undefined;
  const romaji = guided && guide === "romaji";
  const readable = visible || peeked;
  return (
    <span
      className="word"
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={readable ? undefined : wordLabel(position, total)}
      data-visible={readable}
      data-peek={peeked || undefined}
      data-unit={inUnit}
      data-spoken={state}
      data-assist={visible ? level : peeked && peekReading ? 1 : undefined}
      data-articulating={articulating || undefined}
      data-target={(target && readable) || undefined}
      data-marked={marked || undefined}
      lang={readable ? "ja" : undefined}
      onClick={event => {
        event.stopPropagation();
        onWord(word, visible, event.detail);
      }}
      onKeyDown={event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          onWord(word, visible);
        }
      }}
    >
      <span className="glyphs" aria-hidden={readable ? undefined : true}>
        <Glyphs segments={word.segments} furigana={furigana} />
      </span>
      {romaji && <span className="annotation romaji" lang="ja-Latn" aria-hidden="true">{word.romaji}</span>}
    </span>
  );
}

export const JapaneseText = memo(function JapaneseText(props: Props) {
  const { phrases, unitPhraseIds, visiblePhraseIds, assist, selectedId, guide, spoken, articulatingId, peek, veil, onWord, wordLabel, hiddenLabel, targetIds, markedId } = props;
  const position = new Map(spoken?.order.map((id, index) => [id, index]));
  const words = phrases.flatMap(phrase => phrase.tokens.filter((token): token is Word => token.kind === "word"));
  const order = new Map(words.map((word, index) => [word.id, index + 1]));
  const characters = phrases.reduce((sum, phrase) => sum + Array.from(phrase.text).length, 0);
  const anyHidden = phrases.some(phrase => !visiblePhraseIds.has(phrase.id));
  const stateOf = (token: Token): "past" | "current" | undefined => {
    const index = position.get(token.id);
    if (!spoken || index === undefined) return undefined;
    return index < spoken.active ? "past" : index === spoken.active ? "current" : undefined;
  };
  return (
    <p
      className="japanese"
      data-size={sizeClass(characters)}
      data-veil={veil}
      lang={anyHidden ? undefined : "ja"}
      aria-label={anyHidden ? hiddenLabel : undefined}
    >
      {phrases.map(phrase => {
        const visible = visiblePhraseIds.has(phrase.id);
        const inUnit = unitPhraseIds.has(phrase.id);
        return (
          <Fragment key={phrase.id}>
            <span className="phrase" data-visible={visible} data-unit={inUnit}>
              {glueGroups(phrase.tokens).map(group => (
                <span key={group[0].id} className="glue">
                  {group.map(token =>
                    token.kind === "punctuation"
                      ? <span key={token.id} className="punct" data-visible={visible} aria-hidden={visible ? undefined : true}>{token.text}</span>
                      : (
                        <WordView
                          key={token.id}
                          word={token}
                          position={order.get(token.id) ?? 0}
                          total={words.length}
                          visible={visible}
                          peeked={!visible && peek?.wordId === token.id}
                          peekReading={!visible && peek?.wordId === token.id && peek.reading}
                          inUnit={inUnit}
                          selected={token.id === selectedId}
                          level={assist[token.id]}
                          guide={guide}
                          state={stateOf(token)}
                          articulating={token.id === articulatingId}
                          target={targetIds?.has(token.id) ?? false}
                          marked={token.id === markedId}
                          onWord={onWord}
                          wordLabel={wordLabel}
                        />
                      )
                  )}
                </span>
              ))}
            </span>
            <wbr />
          </Fragment>
        );
      })}
    </p>
  );
});

/** Segments as native ruby, for explanations outside the sentence, where the text may reflow. */
export function Ruby({ segments }: { segments: readonly Segment[] }) {
  return (
    <>
      {segments.map(([text, reading], index) =>
        reading ? <ruby key={index}>{text}<rt>{reading}</rt></ruby> : <Fragment key={index}>{text}</Fragment>
      )}
    </>
  );
}
