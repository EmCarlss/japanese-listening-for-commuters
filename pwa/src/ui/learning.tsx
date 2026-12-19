import { BookmarkCheck, Captions, Ear, Keyboard, Languages, ScanSearch, X } from "lucide-react";
import { kanaDefinition } from "../../shared/lesson/annotated.ts";
import type { Word } from "../../shared/lesson/model.ts";
import type { Peek, PeekAid } from "../lesson/session.ts";
import { format, type Labels } from "../app/i18n.ts";
import { Ruby } from "./japanese-text.tsx";

// The learning cycle's supporting views: the explanation of a word, the quiet indicator of where the learner is in
// Listen → Read → Listen again → Next, and the beats of a word heard slowly.

/**
 * The explanation of the selected word while reading. Level 1 is Japanese only: the simple definition, with readings
 * for its kanji (the word's own reading is above the word in the sentence). Level 2 adds the meaning in the support
 * language, which only a deliberate second request reveals.
 */
export function WordPanel({ word, level, labels, languageName, onRevealMeaning, onSpell, onAnalyze, onClose }: {
  word: Word;
  level: 1 | 2;
  labels: Labels;
  languageName: string;
  onRevealMeaning: () => void;
  onSpell: (() => void) | undefined;
  /** Opens the optional kanji analysis; absent for words without kanji. */
  onAnalyze?: () => void;
  onClose: () => void;
}) {
  const lemmaDiffers = word.lemma !== undefined && word.lemma !== word.text;
  // The word itself and its reading are already in the sentence, directly above the word; the panel explains it.
  return (
    <section className="word-panel" aria-label={labels.explanation} data-level={level}>
      <div className="word-panel-head">
        <strong className="word-panel-word" lang="ja">{word.text}</strong>
        {lemmaDiffers && (
          <span className="word-panel-lemma">
            <span className="field-label">{labels.dictionaryForm}</span>
            <span lang="ja">{word.lemma}</span>
          </span>
        )}
        <span className="word-panel-actions">
          {onAnalyze && <button type="button" className="icon-button" aria-label={labels.analyzeKanji} onClick={onAnalyze}><ScanSearch aria-hidden /></button>}
          <button type="button" className="icon-button" aria-label={labels.close} onClick={onClose}><X aria-hidden /></button>
        </span>
      </div>
      {word.definition
        ? <p className="word-panel-definition" lang="ja"><Ruby segments={word.definition} /></p>
        : <p className="word-panel-note">{labels.noJapaneseAids}</p>}
      {level === 2 && (
        <div className="word-panel-meaning">
          <p dir="auto">{word.meaning}</p>
          <span className="saved"><BookmarkCheck aria-hidden />{labels.savedDifficult}</span>
        </div>
      )}
      <div className="read-actions">
        <button type="button" className="peek-button spell-button" onClick={onSpell} disabled={!onSpell}>{labels.spell}</button>
        {level === 1 && (
          <button type="button" className="meaning-button" onClick={onRevealMeaning}>
            <Languages aria-hidden />
            {format(labels.meaningIn, { language: languageName })}
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * Investigating the selected word while listening. The tap reveals its written form in place and the established
 * Japanese definition. Reading and support-language meaning remain deliberate requests. Nothing else is shown.
 */
export function ListenWordPanel({ word, position, total, peek, labels, languageName, onAid, onSpell, onAnalyze, onClose }: {
  word: Word;
  position: number;
  total: number;
  peek: Peek | undefined;
  labels: Labels;
  languageName: string;
  onAid: (aid: PeekAid) => void;
  onSpell: (() => void) | undefined;
  onAnalyze?: () => void;
  onClose: () => void;
}) {
  const shown = (aid: PeekAid) => peek?.wordId === word.id && peek[aid];
  const kana = (word.definition && kanaDefinition(word.definition)) ||
    (word.definitionKana && kanaDefinition([[word.definitionKana]]));
  return (
    <section className="word-panel listen-panel" aria-label={format(labels.wordPosition, { current: position, total })}>
      <div className="word-panel-head">
        <strong className="word-panel-position">{format(labels.wordTarget, { current: position, total })}</strong>
        <span className="word-panel-actions">
          {onAnalyze && <button type="button" className="icon-button" aria-label={labels.analyzeKanji} onClick={onAnalyze}><ScanSearch aria-hidden /></button>}
          <button type="button" className="icon-button" aria-label={labels.close} onClick={onClose}><X aria-hidden /></button>
        </span>
      </div>
      <div className="peek-actions" role="group" aria-label={labels.explanation}>
        <button type="button" className="peek-button spell-button" aria-label={format(labels.spellOf, { current: position, total })} onClick={onSpell} disabled={!onSpell}>{labels.spell}</button>
        <button type="button" className="peek-button" aria-pressed={shown("reading")} disabled={!word.reading} onClick={() => onAid("reading")}>
          <Captions aria-hidden />{labels.readingRequest}
        </button>
        <button type="button" className="peek-button" aria-pressed={shown("meaning")} onClick={() => onAid("meaning")}>
          <Languages aria-hidden />{languageName}
        </button>
      </div>
      {kana ? <p className="word-panel-definition" lang="ja">{kana}</p>
        : word.definition ? <p className="word-panel-definition" lang="ja"><Ruby segments={word.definition} /></p>
        : <p className="word-panel-note">{labels.noJapaneseAids}</p>}
      {shown("meaning") && <p className="word-panel-meaning-line" dir="auto">{word.meaning}</p>}
    </section>
  );
}

export type CycleStep = 0 | 1 | 2 | 3;

/** A calm indicator of the learning cycle. It encourages the sequence without enforcing it. */
export function StageCycle({ step, labels, onStage }: { step: CycleStep; labels: Labels; onStage: (stage: "first" | "read" | "again") => void }) {
  const current = Math.min(step, 2);
  const steps = [labels.cycleListen, labels.cycleRead, labels.cycleAgain];
  return (
    <ol className="stage-cycle" aria-label={labels.cycleHint}>
      {steps.map((label, index) => (
        <li key={label} data-state={index < current ? "done" : index === current ? "current" : "next"} aria-current={index === current ? "step" : undefined}>
          <button type="button" aria-pressed={index === current} disabled={index === 2 && step < 1} onClick={() => onStage(index === 0 ? "first" : index === 1 ? "read" : "again")}>{label}</button>
        </li>
      ))}
    </ol>
  );
}

/** One dot per mora of the word being articulated; the sounding beats are lit. No kana are shown. */
export function Beats({ count, active, label }: { count: number; active: readonly number[]; label: string }) {
  const lit = new Set(active);
  return (
    <div className="beats" role="status" aria-label={label}>
      {Array.from({ length: count }, (_, index) => <span key={index} data-active={lit.has(index)} />)}
    </div>
  );
}

/** The assistance column's content when no word is open: what to do next, without revealing anything. */
export function AssistGuide({ listening, labels, languageName }: { listening: boolean; labels: Labels; languageName: string }) {
  return (
    <div className="assist-guide">
      <p className="assist-guide-lead">{listening ? <Ear aria-hidden /> : null}{listening ? labels.assistListening : format(labels.assistEmpty, { language: languageName })}</p>
      <p className="assist-guide-keys"><Keyboard aria-hidden /><span>{labels.shortcutList}</span></p>
    </div>
  );
}
