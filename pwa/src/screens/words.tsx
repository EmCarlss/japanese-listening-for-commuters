import { ChevronDown, ChevronLeft, Download, GitCompareArrows, HardDrive, ScanSearch, Snail, Trash2, Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { languageName } from "../../shared/languages.ts";
import { type DimensionView, matchesFilter, type VocabularyFilter, vocabularyFilters } from "../../shared/learner/evidence.ts";
import { kanjiIn, sharedKanji } from "../../shared/learner/kanji.ts";
import { type Cell, intervals, rate, retentionOutcomes } from "../../shared/learner/outcomes.ts";
import { type Dimension, dimensions, type Occurrence } from "../../shared/learner/model.ts";
import type { SenseAssessmentRequest } from "../../shared/learner/senses.ts";
import type { Word } from "../../shared/lesson/model.ts";
import { ApiError } from "../app/api.ts";
import { useApp, useVoice } from "../app/context.tsx";
import { get } from "../app/db.ts";
import { format, type Labels, useLabels } from "../app/i18n.ts";
import { assessSenses, exportFile, forgetLexeme, importFile, observeWord, pendingAssessment, type SenseView, setSenseMarked, useLearner } from "../app/learner.ts";
import { getPrefs } from "../app/prefs.ts";
import { goBack } from "../app/router.ts";
import { slowWordPlan } from "../lesson/articulation.ts";
import { Sheet } from "../ui/controls.tsx";
import { Ruby } from "../ui/japanese-text.tsx";
import { KanjiPanel } from "../ui/kanji.tsx";

// The learner's words: one entry per sense, filtered by what kind of difficulty the evidence suggests. Simple by
// default (the difficult list); the filters and the evidence behind each state are there for whoever wants them.
// States are words, not percentages: nothing here is calibrated against real retention. Everything stays in this
// browser; the only network request is a meaning comparison the learner asks for.

const filterLabel = (labels: Labels, filter: VocabularyFilter) => ({
  difficult: labels.filterDifficult,
  listening: labels.filterListening,
  reading: labels.filterReading,
  pronunciation: labels.filterPronunciation,
  meaning: labels.filterMeaning,
  due: labels.filterDue,
  recent: labels.filterRecent,
  repeated: labels.filterRepeated,
})[filter];

export const dimensionLabel = (labels: Labels, dimension: Dimension) => ({
  listening: labels.dimListening,
  connected: labels.dimConnected,
  reading: labels.dimReading,
  pronunciation: labels.dimPronunciation,
  meaning: labels.dimMeaning,
})[dimension];

const stateLabel = (labels: Labels, view: DimensionView) =>
  view.state === "possible" ? labels.statePossible : view.state === "confirmed" ? labels.stateConfirmed : view.state === "learning" ? labels.stateLearning : view.state === "recalled" ? labels.stateRecalled : "";

export function WordsScreen() {
  const labels = useLabels();
  const snapshot = useLearner();
  const { online } = useApp();
  const [filter, setFilter] = useState<VocabularyFilter>("difficult");
  const [message, setMessage] = useState<{ text: string; undo?: { lexemeId: string; senseId: string } } | null>(null);
  const [pending, setPending] = useState<SenseAssessmentRequest | null>(null);
  const [comparing, setComparing] = useState(false);
  const [kanji, setKanji] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const now = useMemo(() => new Date(), [snapshot]);

  useEffect(() => {
    void pendingAssessment().then(setPending);
  }, [snapshot]);

  const counts = useMemo(() => {
    const result = {} as Record<VocabularyFilter, number>;
    for (const item of vocabularyFilters) result[item] = snapshot?.senses.filter(view => matchesFilter(item, view.sense, view.knowledge, view.lexeme.lastSeenAt, now)).length ?? 0;
    return result;
  }, [snapshot, now]);
  const shown = useMemo(() => (snapshot?.senses ?? [])
    .filter(view => matchesFilter(filter, view.sense, view.knowledge, view.lexeme.lastSeenAt, now))
    .sort((a, b) => (a.sense.occurrences[0]?.at ?? a.lexeme.lastSeenAt) < (b.sense.occurrences[0]?.at ?? b.lexeme.lastSeenAt) ? 1 : -1), [snapshot, filter, now]);
  const sources = useMemo(() => sharedKanji(snapshot?.senses ?? []), [snapshot]);

  async function compare() {
    setComparing(true);
    try {
      const result = await assessSenses();
      setMessage({ text: result.mock ? labels.comparedMock : format(labels.compared, { count: result.applied }) });
    } catch (error) {
      setMessage({ text: error instanceof ApiError ? error.message : String(error) });
    } finally {
      setComparing(false);
    }
  }

  return (
    <div className="screen words-screen">
      <header className="page-header">
        <h1 className="page-title">{labels.words}</h1>
      </header>

      <p className="notice words-local"><HardDrive aria-hidden />{labels.localOnly}</p>

      <div className="words-tools">
        <button type="button" className="button quiet" disabled={!snapshot} onClick={async () => {
          const blob = await exportFile();
          const link = document.createElement("a");
          link.href = URL.createObjectURL(blob);
          link.download = `japanese-listening-learner-${new Date().toISOString().slice(0, 10)}.json`;
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        }}><Download aria-hidden />{labels.exportWords}</button>
        <button type="button" className="button quiet" onClick={() => fileInput.current?.click()}><Upload aria-hidden />{labels.importWords}</button>
        <input ref={fileInput} type="file" accept="application/json,.json" hidden aria-label={labels.importWords} onChange={async event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          const result = await importFile(await file.text());
          const summary = result.ok ? format(labels.importedWords, { count: result.count, lessons: result.lessons })
            : format(labels.importFailed, { reason: result.reason });
          setMessage({ text: result.ok && result.kanjiCount !== undefined
            ? summary + " · " + format(labels.courseImported, { count: result.kanjiCount }) : summary });
        }} />
      </div>

      {pending && (
        <div className="card compare-card">
          <p>{format(labels.compareHint, { count: pending.lexemes.length })}</p>
          <button type="button" className="button" disabled={!online || comparing} onClick={() => void compare()}><GitCompareArrows aria-hidden />{labels.compareMeanings}</button>
        </div>
      )}

      {message && (
        <p className="notice words-message" role="status">
          <span>{message.text}</span>
          {message.undo && (
            <button type="button" className="button quiet" onClick={() => {
              const undo = message.undo;
              if (undo) void setSenseMarked(undo.lexemeId, undo.senseId, true).then(() => setMessage(null));
            }}>{labels.undo}</button>
          )}
        </p>
      )}

      <div className="filter-chips" role="tablist" aria-label={labels.words}>
        {vocabularyFilters.map(item => (
          <button key={item} type="button" role="tab" className="chip" aria-selected={filter === item} onClick={() => setFilter(item)}>
            {filterLabel(labels, item)}<span className="chip-count">{counts[item]}</span>
          </button>
        ))}
      </div>

      {sources.length > 0 && (filter === "difficult" || filter === "reading" || filter === "pronunciation") && (
        <div className="card kanji-sources">
          <span className="field-label">{labels.kanjiSources}</span>
          {sources.slice(0, 3).map(source => (
            <button key={source.char} type="button" className="kanji-source" onClick={() => setKanji(source.char)}>
              <span lang="ja" className="kanji-source-char">{source.char}</span>
              <span>{format(labels.kanjiSourceLine, { char: source.char, count: source.words.length })} <span lang="ja">{source.words.map(item => item.lemma).join("、")}</span></span>
            </button>
          ))}
        </div>
      )}

      {snapshot && snapshot.lexemes.length === 0 && <p className="notice">{labels.noWords}</p>}
      {snapshot && snapshot.lexemes.length > 0 && shown.length === 0 && <p className="notice">{labels.filterEmpty}</p>}
      <ul className="word-list">
        {shown.map(view => (
          <SenseRow
            key={view.sense.id}
            view={view}
            labels={labels}
            lexemes={snapshot?.lexemes ?? []}
            onUnmark={() => {
              void setSenseMarked(view.lexeme.id, view.sense.id, false);
              setMessage({ text: labels.removedWord, undo: { lexemeId: view.lexeme.id, senseId: view.sense.id } });
            }}
            onForget={() => {
              void forgetLexeme(view.lexeme.id);
              setMessage({ text: labels.forgotWord });
            }}
          />
        ))}
      </ul>

      {snapshot && snapshot.lexemes.length > 0 && <Retention snapshot={snapshot} labels={labels} />}

      {kanji && (
        <Sheet title={format(labels.kanjiIn, { word: kanji })} onClose={() => setKanji(null)} closeLabel={labels.close}>
          <KanjiPanel text={kanji} lexemes={snapshot?.lexemes ?? []} labels={labels} />
        </Sheet>
      )}
    </div>
  );
}

function SenseRow({ view, labels, lexemes, onUnmark, onForget }: {
  view: SenseView;
  labels: Labels & { lang: string };
  lexemes: readonly SenseView["lexeme"][];
  onUnmark: () => void;
  onForget: () => void;
}) {
  const { lexeme, sense, knowledge } = view;
  const [open, setOpen] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const { controller } = useApp();
  const { voice, model } = useVoice();
  const latest = sense.occurrences[0];
  const date = (value: string) => new Date(value).toLocaleDateString(labels.lang, { day: "numeric", month: "short" });
  const reading = lexeme.lemmaReading !== lexeme.lemma ? lexeme.lemmaReading : undefined;
  const index = lexeme.senses.findIndex(item => item.id === sense.id);
  const badges = dimensions.filter(dimension => knowledge[dimension].state !== "unknown");
  const due = dimensions.some(dimension => knowledge[dimension].due);

  async function hear(occurrence: Occurrence) {
    if (!voice) return;
    const lesson = await get("lessons", occurrence.lessonId);
    const sentence = lesson?.sentences.find(entry => entry.id === occurrence.sentenceId);
    const word = sentence?.phrases.flatMap(phrase => phrase.tokens).find((token): token is Word => token.kind === "word" && token.id === occurrence.wordId);
    if (!lesson || !sentence || !word) return;
    const outcome = slowWordPlan({ word, sentence, voice, model, settings: getPrefs().articulation, prefs: getPrefs() });
    if (!outcome.ok) return;
    void controller.articulate(outcome.plan);
    void observeWord(lesson, sentence, word, "slow-word", "read");
  }

  return (
    <li className="card word-item" data-open={open}>
      <button type="button" className="word-item-main" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="word-item-head">
          <strong lang="ja">{reading ? <ruby>{lexeme.lemma}<rt>{reading}</rt></ruby> : lexeme.lemma}</strong>
          <span className="word-item-meaning" lang={sense.language} dir="auto">{sense.gloss}</span>
        </span>
        {sense.definition && <span className="word-item-definition" lang="ja"><Ruby segments={sense.definition} /></span>}
        {(badges.length > 0 || due) && (
          <span className="state-badges">
            {badges.map(dimension => (
              <span key={dimension} className="state-badge" data-state={knowledge[dimension].state}>{dimensionLabel(labels, dimension)} · {stateLabel(labels, knowledge[dimension])}</span>
            ))}
            {due && <span className="state-badge" data-state="due">{labels.stateDue}</span>}
          </span>
        )}
        <span className="word-item-meta">
          {lexeme.senses.length > 1 ? `${format(labels.senseOf, { current: index + 1, total: lexeme.senses.length })} · ` : ""}
          {sense.encounters === 1 ? labels.contextsOne : format(labels.contexts, { count: sense.encounters })} · {format(labels.lastSeen, { date: date(latest?.at ?? lexeme.lastSeenAt) })}
          {latest ? ` · ${languageName(latest.language, labels.lang)}` : ""}
        </span>
        <ChevronDown aria-hidden className="word-item-chevron" />
      </button>
      {open && (
        <div className="word-item-detail">
          {sense.status === "provisional" && <p className="hint">{labels.senseProvisional}</p>}
          <div className="evidence-summary">
            <span className="field-label">{labels.evidenceTitle}</span>
            {dimensions.every(dimension => knowledge[dimension].observed === 0 && !knowledge[dimension].lastReview) && !lexeme.legacy && <p className="hint">{labels.evidenceNone}</p>}
            <ul>
              {dimensions.filter(dimension => knowledge[dimension].observed > 0).map(dimension => (
                <li key={`o-${dimension}`}>{format(knowledge[dimension].observed === 1 ? labels.evidenceObservedOne : labels.evidenceObserved, { dimension: dimensionLabel(labels, dimension), count: knowledge[dimension].observed })}</li>
              ))}
              {dimensions.filter(dimension => knowledge[dimension].lastReview).map(dimension => (
                <li key={`r-${dimension}`}>{format(labels.evidenceReview, { dimension: dimensionLabel(labels, dimension), date: date(knowledge[dimension].lastReview as string), rating: sense.reviews[dimension]?.lastRating ?? "" })}</li>
              ))}
              {lexeme.legacy && <li>{format(labels.legacyCounts, { p: lexeme.legacy.counts.pronunciation, d: lexeme.legacy.counts.definition, t: lexeme.legacy.counts.translation })}</li>}
            </ul>
          </div>
          <ul className="word-contexts">
            {sense.occurrences.map(occurrence => (
              <li key={`${occurrence.lessonId}/${occurrence.wordId}`}>
                <p className="context-sentence" lang="ja">{highlight(occurrence)}</p>
                <p className="context-translation" lang={occurrence.language} dir="auto">{occurrence.sentenceTranslation}</p>
                <span className="context-source">
                  <span dir="auto">{occurrence.lessonTitle}</span>
                  <button type="button" className="icon-button" aria-label={labels.slowWord} disabled={!voice} onClick={() => void hear(occurrence)}><Snail aria-hidden /></button>
                </span>
              </li>
            ))}
          </ul>
          {analyzing && <KanjiPanel text={lexeme.lemma} lexemeId={lexeme.id} lexemes={lexemes} labels={labels} />}
          <div className="word-item-actions">
            {kanjiIn(lexeme.lemma).length > 0 && <button type="button" className="button quiet" aria-pressed={analyzing} onClick={() => setAnalyzing(!analyzing)}><ScanSearch aria-hidden />{labels.analyzeKanji}</button>}
            {sense.marked && <button type="button" className="button quiet" onClick={onUnmark}><X aria-hidden />{labels.removeWord}</button>}
            <button type="button" className="button quiet danger" onClick={onForget}><Trash2 aria-hidden />{labels.forgetWord}</button>
          </div>
        </div>
      )}
    </li>
  );
}

/** The sentence with the occurrence marked, at its recorded offset. */
function highlight(occurrence: Occurrence) {
  const characters = Array.from(occurrence.sentence);
  const length = Array.from(occurrence.surface).length;
  if (occurrence.offset < 0 || characters.slice(occurrence.offset, occurrence.offset + length).join("") !== occurrence.surface) return occurrence.sentence;
  return <>{characters.slice(0, occurrence.offset).join("")}<mark>{occurrence.surface}</mark>{characters.slice(occurrence.offset + length).join("")}</>;
}

/** Observational retention figures from the learner's own reviews, with their limits stated. */
function Retention({ snapshot, labels }: { snapshot: { lexemes: readonly SenseView["lexeme"][]; evidence: Parameters<typeof retentionOutcomes>[1] }; labels: Labels }) {
  const outcomes = useMemo(() => retentionOutcomes(snapshot.lexemes, snapshot.evidence), [snapshot]);
  const value = (cell: Cell) => {
    const share = rate(cell);
    return share === null ? `${labels.retentionTooFew} (n=${cell.n})` : `${Math.round(share * 100)}% (n=${cell.n})`;
  };
  const any = intervals.some(interval => outcomes.byInterval[interval].n > 0) || outcomes.novel.n + outcomes.familiar.n > 0;
  return (
    <details className="card retention">
      <summary>{labels.retentionTitle}</summary>
      <p className="hint">{labels.retentionHint}</p>
      {!any && <p className="hint">{labels.retentionNone}</p>}
      {any && (
        <table className="results">
          <tbody>
            {intervals.map(interval => <tr key={interval}><th>{labels.retentionInterval} {labels[`retention_${interval}` as const]}</th><td>{value(outcomes.byInterval[interval])}</td></tr>)}
            <tr><th>{labels.retentionNovel}</th><td>{value(outcomes.novel)}</td></tr>
            <tr><th>{labels.retentionFamiliar}</th><td>{value(outcomes.familiar)}</td></tr>
            {outcomes.withImage.n + outcomes.withoutImage.n > 0 && (
              <>
                <tr><th>{labels.retentionWithImage}</th><td>{value(outcomes.withImage)}</td></tr>
                <tr><th>{labels.retentionWithoutImage}</th><td>{value(outcomes.withoutImage)}</td></tr>
              </>
            )}
          </tbody>
        </table>
      )}
      <p className="hint">{format(labels.retentionTranslation, { count: outcomes.translations })}</p>
    </details>
  );
}
