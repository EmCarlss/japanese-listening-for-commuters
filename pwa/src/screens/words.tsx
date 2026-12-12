import { ChevronDown, ChevronLeft, Download, HardDrive, Snail, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { languageName } from "../../shared/languages.ts";
import type { Word } from "../../shared/lesson/model.ts";
import type { VocabularyContext, VocabularyItem } from "../../shared/vocabulary.ts";
import { useApp, useVoice } from "../app/context.tsx";
import { format, type Labels, useLabels } from "../app/i18n.ts";
import { getPrefs } from "../app/prefs.ts";
import { goBack } from "../app/router.ts";
import { exportFile, importFile, recordWord, removeDifficult, restoreDifficult, useDifficultWords } from "../app/vocabulary.ts";
import { get } from "../app/db.ts";
import { articulationPlan } from "../lesson/articulation.ts";
import { Ruby } from "../ui/japanese-text.tsx";

// The difficult-word collection: words whose meaning the learner deliberately revealed while reading. Each entry is
// one lexical item, with the sentences it was met in. It lives in this browser only. A word can be heard slowly again
// here, from the context it was collected in; nothing is generated that the lesson did not already establish.

export function WordsScreen() {
  const labels = useLabels();
  const items = useDifficultWords();
  const [message, setMessage] = useState<{ text: string; undo?: VocabularyItem } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function remove(item: VocabularyItem) {
    await removeDifficult(item.id);
    setMessage({ text: labels.removedWord, undo: item });
  }

  async function undo(item: VocabularyItem) {
    await restoreDifficult(item);
    setMessage(null);
  }

  return (
    <div className="screen words-screen">
      <div className="topbar">
        <button type="button" className="icon-button" aria-label={labels.back} onClick={goBack}><ChevronLeft aria-hidden /></button>
        <div className="topbar-title"><h1>{labels.words}</h1></div>
        <span />
      </div>

      <p className="notice words-local"><HardDrive aria-hidden />{labels.localOnly}</p>

      <div className="words-tools">
        <button type="button" className="button quiet" disabled={!items || items.length === 0} onClick={async () => {
          const blob = await exportFile();
          const link = document.createElement("a");
          link.href = URL.createObjectURL(blob);
          link.download = `japanese-listening-words-${new Date().toISOString().slice(0, 10)}.json`;
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        }}><Download aria-hidden />{labels.exportWords}</button>
        <button type="button" className="button quiet" onClick={() => fileInput.current?.click()}><Upload aria-hidden />{labels.importWords}</button>
        <input ref={fileInput} type="file" accept="application/json,.json" hidden aria-label={labels.importWords} onChange={async event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          const result = await importFile(await file.text());
          setMessage({ text: result.ok ? format(labels.importedWords, { count: result.count }) : format(labels.importFailed, { reason: result.reason }) });
        }} />
      </div>

      {message && (
        <p className="notice words-message" role="status">
          {message.text}
          {message.undo && <button type="button" className="button quiet" onClick={() => message.undo && void undo(message.undo)}>{labels.undo}</button>}
        </p>
      )}

      {items && items.length === 0 && <p className="notice">{labels.noWords}</p>}
      <ul className="word-list">
        {items?.map(item => <WordRow key={item.id} item={item} labels={labels} onRemove={() => void remove(item)} />)}
      </ul>
    </div>
  );
}

function WordRow({ item, labels, onRemove }: { item: VocabularyItem; labels: Labels & { lang: string }; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const latest = item.contexts[0];
  const { controller } = useApp();
  const { voice, model } = useVoice();
  const date = new Date(item.lastSeenAt).toLocaleDateString(labels.lang, { day: "numeric", month: "short" });
  const reading = item.lemmaReading !== item.lemma ? item.lemmaReading : undefined;

  async function hear(context: VocabularyContext) {
    if (!voice) return;
    const lesson = await get("lessons", context.lessonId);
    const sentence = lesson?.sentences.find(entry => entry.id === context.sentenceId);
    const word = sentence?.phrases.flatMap(phrase => phrase.tokens).find((token): token is Word => token.kind === "word" && token.id === context.wordId);
    if (!lesson || !sentence || !word) return;
    const outcome = articulationPlan({ word, sentence, voice, model, settings: getPrefs().articulation, prefs: getPrefs() });
    if (!outcome.ok) return;
    void controller.articulate(outcome.plan);
    void recordWord(lesson, sentence, word, "pronunciation");
  }

  return (
    <li className="card word-item" data-open={open}>
      <button type="button" className="word-item-main" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="word-item-head">
          <strong lang="ja">{reading ? <ruby>{item.lemma}<rt>{reading}</rt></ruby> : item.lemma}</strong>
          {latest && <span className="word-item-meaning" lang={latest.language} dir="auto">{latest.translation}</span>}
        </span>
        {latest?.definition && <span className="word-item-definition" lang="ja"><Ruby segments={latest.definition} /></span>}
        <span className="word-item-meta">
          {item.encounters === 1 ? labels.contextsOne : format(labels.contexts, { count: item.encounters })} · {format(labels.lastSeen, { date })}
          {latest ? ` · ${languageName(latest.language, labels.lang)}` : ""}
        </span>
        <ChevronDown aria-hidden className="word-item-chevron" />
      </button>
      {open && (
        <div className="word-item-detail">
          <p className="word-item-counts">{format(labels.requests, { p: item.counts.pronunciation, d: item.counts.definition, t: item.counts.translation })}</p>
          <ul className="word-contexts">
            {item.contexts.map(context => (
              <li key={`${context.lessonId}/${context.wordId}`}>
                <p className="context-sentence" lang="ja">{highlight(context)}</p>
                <p className="context-translation" lang={context.language} dir="auto">{context.sentenceTranslation}</p>
                <span className="context-source">
                  <span dir="auto">{context.lessonTitle}</span>
                  <button type="button" className="icon-button" aria-label={labels.wordSlowly} disabled={!voice} onClick={() => void hear(context)}><Snail aria-hidden /></button>
                </span>
              </li>
            ))}
          </ul>
          <button type="button" className="button quiet danger" onClick={onRemove}><Trash2 aria-hidden />{labels.removeWord}</button>
        </div>
      )}
    </li>
  );
}

/** The sentence with the collected occurrence marked, at its recorded offset. */
function highlight(context: VocabularyContext) {
  const characters = Array.from(context.sentence);
  const length = Array.from(context.surface).length;
  if (context.offset < 0 || characters.slice(context.offset, context.offset + length).join("") !== context.surface) return context.sentence;
  return <>{characters.slice(0, context.offset).join("")}<mark>{context.surface}</mark>{characters.slice(context.offset + length).join("")}</>;
}
