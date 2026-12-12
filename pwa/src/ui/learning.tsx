import { BookmarkCheck, Ear, Keyboard, Languages, Snail, X } from "lucide-react";
import type { Word } from "../../shared/lesson/model.ts";
import { format, type Labels } from "../app/i18n.ts";
import { Ruby } from "./japanese-text.tsx";

// The learning cycle's supporting views: the explanation of a word, the quiet indicator of where the learner is in
// Listen → Read → Listen again → Next, and the beats of a word heard slowly.

/**
 * The explanation of the selected word while reading. Level 1 is Japanese only: the simple definition, with readings
 * for its kanji (the word's own reading is above the word in the sentence). Level 2 adds the meaning in the support
 * language, which only a deliberate second request reveals.
 */
export function WordPanel({ word, level, labels, languageName, onRevealMeaning, onHear, onClose }: {
  word: Word;
  level: 1 | 2;
  labels: Labels;
  languageName: string;
  onRevealMeaning: () => void;
  onHear: () => void;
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
      <div className="word-panel-foot">
        {level === 1 && (
          <button type="button" className="meaning-button" onClick={onRevealMeaning}>
            <Languages aria-hidden />
            {format(labels.meaningIn, { language: languageName })}
          </button>
        )}
        <span className="word-panel-actions">
          <button type="button" className="icon-button" aria-label={labels.wordSlowly} onClick={onHear}><Snail aria-hidden /></button>
          <button type="button" className="icon-button" aria-label={labels.close} onClick={onClose}><X aria-hidden /></button>
        </span>
      </div>
    </section>
  );
}

export type CycleStep = 0 | 1 | 2 | 3;

/** A calm indicator of the learning cycle. It encourages the sequence without enforcing it. */
export function StageCycle({ step, labels }: { step: CycleStep; labels: Labels }) {
  const steps = [labels.cycleListen, labels.cycleRead, labels.cycleAgain, labels.cycleNext];
  return (
    <ol className="stage-cycle" aria-label={labels.cycleHint}>
      {steps.map((label, index) => (
        <li key={label} data-state={index < step ? "done" : index === step ? "current" : "next"} aria-current={index === step ? "step" : undefined}>
          {label}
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
