import { Fragment, memo } from "react";
import type { ListeningMode, ReadingAid, TextDisplay, Token, Word } from "../../shared/lesson/model.ts";

// Japanese text with tappable words, on-demand reading aids and spoken-word state.
//
// Reading aids follow the established behaviour: one selector (none, furigana, romaji); tapping a word shows its
// meaning in every mode, and in furigana or romaji mode its reading appears directly above it at about half size.
// Only the selected word is annotated. The annotation is absolutely positioned inside the line's reserved
// half-leading, so revealing or hiding it never moves a word, a line or the controls, while words keep natural
// Japanese spacing. Furigana sits over the kanji segments the reading belongs to.

export type SpokenState = {
  /** Word token ids in spoken order. */
  readonly order: readonly string[];
  /** Index into order of the word being spoken, -1 before the first. Infinity after the end. */
  readonly active: number;
};

type Props = {
  tokens: readonly Token[];
  /** Token ids that end a phrase, where a line may break. */
  phraseEnds?: ReadonlySet<string>;
  unit: ListeningMode;
  display: TextDisplay;
  aid: ReadingAid;
  selectedId: string | undefined;
  onSelect: (id: string | undefined) => void;
  spoken: SpokenState | null;
  label: string;
};

function WordView({ word, selected, aid, state, onSelect }: {
  word: Word;
  selected: boolean;
  aid: ReadingAid;
  state: string | undefined;
  onSelect: (id: string | undefined) => void;
}) {
  const toggle = () => onSelect(selected ? undefined : word.id);
  const showFurigana = selected && aid === "furigana" && word.reading !== undefined;
  const showRomaji = selected && aid === "romaji";
  return (
    <span
      className="word"
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      data-spoken={state}
      lang="ja"
      onClick={toggle}
      onKeyDown={event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          toggle();
        }
      }}
    >
      {word.segments.map(([text, reading], index) => (
        <span key={index} className="segment">
          {text}
          {showFurigana && reading && <span className="annotation" aria-hidden="true">{reading}</span>}
        </span>
      ))}
      {showRomaji && <span className="annotation romaji" lang="ja-Latn" aria-hidden="true">{word.romaji}</span>}
    </span>
  );
}

function stateOf(display: TextDisplay, spoken: SpokenState | null, index: number) {
  if (!spoken || (display !== "progressive" && display !== "highlight")) return undefined;
  if (index < 0) return undefined;
  if (index < spoken.active) return "past";
  if (index === spoken.active) return "current";
  return display === "progressive" ? "pending" : undefined;
}

export const JapaneseText = memo(function JapaneseText({ tokens, phraseEnds, unit, display, aid, selectedId, onSelect, spoken, label }: Props) {
  const position = new Map(spoken?.order.map((id, index) => [id, index]));
  let previousState: string | undefined;
  return (
    <p className="japanese" data-unit={unit} data-display={display} lang="ja" aria-label={label}>
      {tokens.map(token => {
        const breakAfter = phraseEnds?.has(token.id) ? <wbr /> : null;
        if (token.kind === "punctuation") {
          return (
            <Fragment key={token.id}>
              <span className="punct" data-spoken={previousState === "pending" ? "pending" : undefined}>{token.text}</span>
              {breakAfter}
            </Fragment>
          );
        }
        const state = stateOf(display, spoken, position.get(token.id) ?? -1);
        previousState = state;
        return (
          <Fragment key={token.id}>
            <WordView word={token} selected={token.id === selectedId} aid={aid} state={state} onSelect={onSelect} />
            {breakAfter}
          </Fragment>
        );
      })}
    </p>
  );
});
