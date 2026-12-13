import { Check, ChevronLeft, Minus, Play, Plus, SlidersHorizontal, Snail } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { sharedKanji } from "../../shared/learner/kanji.ts";
import type { Lexeme, Occurrence, Sense, WordEvidence } from "../../shared/learner/model.ts";
import { type Answer, answerRating, answers, type ReviewActivity, type ReviewItem, reviewQueue, scheduledRating } from "../../shared/learner/review.ts";
import type { Lesson, Sentence, Word } from "../../shared/lesson/model.ts";
import { useApp, useVoice } from "../app/context.tsx";
import { all, get } from "../app/db.ts";
import { format, type Labels, useLabels } from "../app/i18n.ts";
import { kanjiCards, learnerSnapshot, type LearnerSnapshot, recordKanjiReview, recordReview, useLearner } from "../app/learner.ts";
import { getPrefs, setPrefs, usePrefs } from "../app/prefs.ts";
import { goBack, navigate } from "../app/router.ts";
import { loadEstimator, startingLevel, trainAfterReview } from "../learner/estimator.ts";
import { prepareReview, reviewSummary } from "../learner/review-lesson.ts";
import type { ArticulationPlan } from "../lesson/articulation.ts";
import { slowWordPlan } from "../lesson/articulation.ts";
import { createLesson, retryCreation, useCreation } from "../lesson/creation.ts";
import { speedSource } from "../lesson/plan.ts";
import { Segmented, Sheet, Stepper } from "../ui/controls.tsx";
import { JapaneseText, Ruby } from "../ui/japanese-text.tsx";

// Review. The landing screen has one primary action: Start review, which prepares a personalized review lesson on the
// device and has it written, then opens it in the ordinary lesson player. Everything else (length, form, focus) has
// a remembered default behind the options button. Word exercises remain for targeted retrieval of single words, and
// as the offline path.

const recentReviewMs = 2 * 86_400_000;

type SavedLesson = Lesson & { savedAt: number };

/** The most recent review lesson not yet finished, if it is recent enough to continue. */
async function unfinishedReview(now = Date.now()): Promise<SavedLesson | undefined> {
  const lessons = (await all("lessons")).filter(lesson => lesson.source === "practice" && now - lesson.savedAt < recentReviewMs).sort((a, b) => b.savedAt - a.savedAt);
  const latest = lessons[0];
  if (!latest || await get("kv", `review-done:${latest.id}`)) return undefined;
  return latest;
}

export function ReviewHome() {
  const labels = useLabels();
  const prefs = usePrefs();
  const { catalog, online } = useApp();
  const creation = useCreation();
  const learner = useLearner();
  const summary = useMemo(() => (learner ? reviewSummary(learner, prefs.review.focus) : null), [learner, prefs.review.focus]);
  const [open, setOpen] = useState<SavedLesson | null | undefined>(undefined);
  const [preparing, setPreparing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [options, setOptions] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    void unfinishedReview().then(lesson => setOpen(lesson ?? null));
  }, [creation.status]);

  // The lesson this screen asked for opens as soon as it is ready.
  useEffect(() => {
    if (started.current && creation.status === "ready" && creation.settings.source === "practice") {
      started.current = false;
      navigate({ name: "lesson", id: creation.lessonId });
    }
  }, [creation]);

  const ownCreation = creation.status !== "idle" && creation.settings.source === "practice";
  const running = creation.status === "running";
  const generator = online && !!catalog?.ai.enabled && !!catalog.lessonGenerator;
  const unavailable = !online ? labels.reviewNeedsConnection : catalog && !catalog.ai.enabled ? (catalog.ai.reason ?? labels.aiDisabled) : null;

  async function start() {
    if (running || preparing) return;
    setProblem(null);
    setPreparing(true);
    try {
      const prepared = await prepareReview(getPrefs());
      if (!prepared.ok) {
        setProblem(labels.reviewNoWordsYet);
        return;
      }
      started.current = true;
      createLesson(prepared.settings, { review: prepared.plan });
    } finally {
      setPreparing(false);
    }
  }

  const exercises = summary?.exercises ?? 0;
  const words = summary?.words ?? 0;
  const known = summary?.known ?? 0;
  type Action = { label: string; run: () => void; disabled?: boolean };
  let primary: Action | null = null;
  let message: string | null = null;
  let secondary: Action | null = null;
  if (running && ownCreation) {
    primary = { label: creation.stage === "repairing" ? labels.reviewAlmostReady : labels.reviewPreparing, run: () => undefined, disabled: true };
  } else if (creation.status === "failed" && ownCreation) {
    message = creation.message || labels.reviewFailed;
    primary = { label: labels.retry, run: () => {
      started.current = true;
      retryCreation();
    } };
  } else if (open) {
    primary = { label: labels.continueReview, run: () => navigate({ name: "lesson", id: open.id }) };
    if (generator) secondary = { label: labels.newReview, run: () => void start() };
  } else if (!generator) {
    message = unavailable;
    if (exercises > 0) primary = { label: labels.wordExercises, run: () => navigate({ name: "review", mode: "words" }) };
  } else if (words > 0) {
    primary = { label: preparing ? labels.reviewPreparing : labels.startReview, run: () => void start(), disabled: preparing || running };
  } else if (known > 0) {
    message = labels.nothingDue;
    primary = { label: preparing ? labels.reviewPreparing : labels.practiseAnyway, run: () => void start(), disabled: preparing || running };
  } else if (summary) {
    message = labels.reviewNoWordsYet;
    primary = { label: labels.newLesson, run: () => navigate({ name: "new" }) };
  }
  if (problem) message = problem;
  if (!secondary && exercises > 0 && primary?.label !== labels.wordExercises) {
    secondary = { label: `${labels.wordExercises} · ${exercises}`, run: () => navigate({ name: "review", mode: "words" }) };
  }

  return (
    <div className="screen review-home">
      <div className="topbar">
        <button type="button" className="icon-button" aria-label={labels.back} onClick={goBack}><ChevronLeft aria-hidden /></button>
        <div className="topbar-title"><h1>{labels.review}</h1></div>
        <button type="button" className="icon-button" aria-label={labels.reviewOptions} onClick={() => setOptions(true)}><SlidersHorizontal aria-hidden /></button>
      </div>

      <div className="review-home-body">
        {summary && !open && words > 0 && !(running && ownCreation) && (
          <p className="review-home-count"><strong>{words}</strong><span>{words === 1 ? labels.wordReady : labels.wordsReady}</span></p>
        )}
        {open && !(running && ownCreation) && <p className="review-home-count"><span>{labels.reviewInProgress}</span></p>}
        {running && ownCreation && <p className="review-home-count" role="status"><span className="spinner" aria-hidden="true" /><span>{labels.reviewWriting}</span></p>}
        {message && <p className="review-home-message" role={problem || creation.status === "failed" ? "alert" : undefined}>{message}</p>}
      </div>

      <div className="review-home-actions">
        {primary && <button type="button" className="button primary block large" disabled={primary.disabled} onClick={primary.run}>{primary.label}</button>}
        {secondary && <button type="button" className="link-button" onClick={secondary.run}>{secondary.label}</button>}
      </div>

      {options && <ReviewOptions labels={labels} onClose={() => setOptions(false)} />}
    </div>
  );
}

function ReviewOptions({ labels, onClose }: { labels: Labels; onClose: () => void }) {
  const prefs = usePrefs();
  const set = (change: Partial<typeof prefs.review>) => setPrefs({ review: { ...getPrefs().review, ...change } });
  return (
    <Sheet title={labels.reviewOptions} onClose={onClose} closeLabel={labels.close}>
      <div className="sheet-section row">
        <span className="row-label">{labels.length}</span>
        <Stepper
          value={prefs.review.sentences}
          min={3}
          max={20}
          onChange={sentences => set({ sentences })}
          label={labels.length}
          decrementLabel="−"
          incrementLabel="+"
          icons={{ minus: <Minus aria-hidden />, plus: <Plus aria-hidden /> }}
        />
      </div>
      <div className="sheet-section">
        <span className="field-label">{labels.reviewForm}</span>
        <Segmented
          label={labels.reviewForm}
          value={prefs.review.style}
          onChange={style => set({ style })}
          options={[{ value: "auto", label: labels.automatic }, { value: "story", label: labels.formStory }, { value: "sentences", label: labels.formSentences }]}
        />
      </div>
      <div className="sheet-section">
        <span className="field-label">{labels.reviewFocus}</span>
        <Segmented
          label={labels.reviewFocus}
          value={prefs.review.focus}
          onChange={focus => set({ focus })}
          options={[{ value: "auto", label: labels.automatic }, { value: "listening", label: labels.focusListening }, { value: "reading", label: labels.focusReading }]}
        />
      </div>
      <div className="sheet-section">
        <button type="button" className="link-button" onClick={() => {
          onClose();
          navigate({ name: "review", mode: "words" });
        }}>{labels.wordExercises}</button>
      </div>
    </Sheet>
  );
}

// --- Word exercises ----------------------------------------------------------------------------------------------

// Silent retrieval of single words, then one of three answers. No speaking, no typing. Each item tests one dimension
// of one sense, says exactly what is being asked, and reveals nothing before the attempt. The hints offered stay in the
// tested modality; Knew it after a hint is scheduled as Hard and never counted as unaided recall.

type Step = { readonly kind: "word"; readonly item: ReviewItem; readonly lexeme: Lexeme; readonly sense: Sense; readonly occurrence: Occurrence; readonly novel: boolean; readonly context: { lesson: Lesson; sentence: Sentence; word: Word } | null }
  | { readonly kind: "kanji"; readonly char: string; readonly words: readonly { lemma: string; reading: string }[] };

const limits = { words: { limit: 20, newLimit: 8 }, quick: { limit: 3, newLimit: 2 } } as const;

/** For connected speech, a sentence where no difficulty was observed if there is one (transfer). */
function chooseOccurrence(sense: Sense, events: readonly WordEvidence[], activity: ReviewActivity): { occurrence: Occurrence; novel: boolean } | undefined {
  if (sense.occurrences.length === 0) return undefined;
  if (activity !== "connected") return { occurrence: sense.occurrences[0], novel: false };
  const troubled = new Set(events.filter(event => event.source === "observed").map(event => `${event.lessonId}|${event.wordId}`));
  const fresh = sense.occurrences.find(item => !troubled.has(`${item.lessonId}|${item.wordId}`));
  return fresh ? { occurrence: fresh, novel: true } : { occurrence: sense.occurrences[0], novel: false };
}

async function contextOf(occurrence: Occurrence) {
  const lesson = await get("lessons", occurrence.lessonId);
  const sentence = lesson?.sentences.find(item => item.id === occurrence.sentenceId);
  const word = sentence?.phrases.flatMap(phrase => phrase.tokens).find((token): token is Word => token.kind === "word" && token.id === occurrence.wordId);
  return lesson && sentence && word ? { lesson, sentence, word } : null;
}

async function buildSteps(snapshot: LearnerSnapshot, mode: "words" | "quick", now: Date): Promise<Step[]> {
  const viewBySense = new Map(snapshot.senses.map(view => [view.sense.id, view]));
  const queue = reviewQueue(snapshot.senses, now, limits[mode]);
  const steps: Step[] = [];
  for (const item of queue) {
    const view = viewBySense.get(item.senseId);
    if (!view) continue;
    const chosen = chooseOccurrence(view.sense, view.evidence, item.activity);
    if (!chosen) continue;
    const context = await contextOf(chosen.occurrence);
    // A word in connected speech can only be asked about in its sentence, with that word marked.
    if (item.activity === "connected" && !context) continue;
    steps.push({ kind: "word", item, lexeme: view.lexeme, sense: view.sense, ...chosen, context });
  }
  if (mode === "words") {
    // A kanji shared by several words with reading difficulties, when its own check is due or has never been made.
    const cards = await kanjiCards();
    for (const shared of sharedKanji(snapshot.senses).slice(0, 2)) {
      const card = cards[shared.char];
      if (card && Date.parse(card.due) > now.getTime()) continue;
      const words = shared.words.map(word => snapshot.lexemes.find(lexeme => lexeme.id === word.lexemeId)).filter((lexeme): lexeme is Lexeme => !!lexeme).map(lexeme => ({ lemma: lexeme.lemma, reading: lexeme.lemmaReading }));
      steps.push({ kind: "kanji", char: shared.char, words });
    }
  }
  return steps;
}

export function WordExercises({ mode = "words" }: { mode?: "words" | "quick" }) {
  const labels = useLabels();
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState(0);

  useEffect(() => {
    let active = true;
    void learnerSnapshot().then(snapshot => buildSteps(snapshot, mode, new Date())).then(value => active && setSteps(value));
    return () => {
      active = false;
    };
  }, [mode]);

  const step = steps?.[index];
  const finished = steps !== null && steps.length > 0 && index >= steps.length;
  useEffect(() => {
    if (finished && done > 0) trainAfterReview(startingLevel(getPrefs().level, getPrefs().register));
  }, [finished, done]);

  return (
    <div className="screen review-screen">
      <div className="topbar">
        <button type="button" className="icon-button" aria-label={labels.back} onClick={goBack}><ChevronLeft aria-hidden /></button>
        <div className="topbar-title">
          <h1>{labels.wordExercises}</h1>
          {steps && steps.length > 0 && !finished && <p>{format(labels.reviewProgress, { current: index + 1, total: steps.length })}</p>}
        </div>
        {step && !finished
          ? <button type="button" className="text-button" onClick={() => setSteps([...steps.slice(0, index), ...steps.slice(index + 1), step])}>{labels.skip}</button>
          : <span />}
      </div>
      {steps && steps.length === 0 && (
        <div className="review-done">
          <p>{labels.exercisesEmpty}</p>
          <button type="button" className="button primary block large" onClick={goBack}>{labels.done}</button>
        </div>
      )}
      {finished && (
        <div className="review-done" role="status">
          <span className="review-complete-mark" aria-hidden="true"><Check /></span>
          <strong>{labels.reviewComplete}</strong>
          <span>{done === 1 ? labels.wordsPractisedOne : format(labels.wordsPractised, { count: done })}</span>
          <button type="button" className="button primary block large" onClick={goBack}>{labels.done}</button>
        </div>
      )}
      {step && (
        <Exercise
          key={`${index}-${step.kind === "word" ? `${step.item.senseId}-${step.item.dimension}` : step.char}`}
          step={step}
          labels={labels}
          onAnswered={() => {
            setDone(current => current + 1);
            setIndex(index + 1);
          }}
        />
      )}
    </div>
  );
}

const promptLabel = (labels: Labels, activity: ReviewActivity) => ({
  auditory: labels.promptAuditory,
  connected: labels.promptConnected,
  orthographic: labels.promptOrthographic,
  pronunciation: labels.promptPronunciation,
  meaning: labels.promptMeaning,
  "lesson-check": labels.promptConnected,
})[activity];

function Exercise({ step, labels, onAnswered }: { step: Step; labels: Labels; onAnswered: () => void }) {
  const { controller } = useApp();
  const { voice, model } = useVoice();
  const [revealed, setRevealed] = useState(false);
  const [assisted, setAssisted] = useState(false);
  const [showSentence, setShowSentence] = useState(false);
  const answered = useRef(false);

  useEffect(() => () => controller.stop(), [controller]);

  const activity = step.kind === "word" ? step.item.activity : null;
  const audioFirst = activity === "auditory" || activity === "connected";
  const context = step.kind === "word" ? step.context : null;

  /** The word as said in its sentence (cut from the recording), or generated from its pronunciation without a lesson. */
  function playWord(slow: boolean) {
    if (step.kind !== "word" || !voice) return;
    if (slow && context) {
      const outcome = slowWordPlan({ word: context.word, sentence: context.sentence, voice, model, settings: getPrefs().articulation, prefs: getPrefs() });
      if (outcome.ok) void controller.articulate(outcome.plan);
      return;
    }
    const kana = step.occurrence.pronunciation ?? step.occurrence.reading ?? step.occurrence.surface;
    const fallback = { text: kana, language: "ja", voice, speed: slow ? "very-slow" as const : "natural" as const, utterance: "word" as const };
    const plan: ArticulationPlan = context && model?.alignment && !slow
      ? { kind: "articulation", purpose: "slow-word", wordId: context.word.id, technique: "context", beats: 0, basis: "pronunciation", parts: [{ kind: "cut", role: "natural", sentence: { text: context.sentence.text, language: "ja", voice, speed: "natural" }, phrases: context.sentence.phrases, tokenId: context.word.id, rate: 1, fallback, fallbackRate: 1 }] }
      : { kind: "articulation", purpose: "slow-word", wordId: step.occurrence.wordId, technique: "slow-word", beats: 0, basis: "pronunciation", parts: [{ kind: "clip", role: "natural", request: fallback, rate: 1, beats: [], trim: true }] };
    void controller.articulate(plan);
  }

  function playSentence() {
    if (step.kind !== "word" || !voice) return;
    const { requestSpeed, rate } = speedSource(model, getPrefs().speed, getPrefs().slowing);
    void controller.play({
      kind: "japanese",
      request: { text: context?.sentence.text ?? step.occurrence.sentence, language: "ja", voice, speed: requestSpeed },
      phrases: context?.sentence.phrases ?? null,
      cut: null,
      fallback: null,
      rate,
      speed: getPrefs().speed,
    });
  }

  async function answer(choice: Answer) {
    if (answered.current) return;
    answered.current = true;
    controller.stop();
    const rating = answerRating[choice];
    if (step.kind === "word") {
      const estimator = await loadEstimator(startingLevel(getPrefs().level, getPrefs().register)).catch(() => undefined);
      await recordReview(step.item, rating, assisted, { activity: step.item.activity, novelContext: step.novel, lessonId: step.occurrence.lessonId, sentenceId: step.occurrence.sentenceId, wordId: step.occurrence.wordId, selectedAs: step.item.reason }, new Date(), estimator);
    } else {
      await recordKanjiReview(step.char, rating, assisted);
    }
    onAnswered();
  }

  const written = step.kind === "word" ? (step.occurrence.surface || step.lexeme.lemma) : step.char;
  const reading = step.kind === "word" ? step.occurrence.reading : undefined;
  const sentenceWords = context ? context.sentence.phrases.flatMap(phrase => phrase.tokens.filter((token): token is Word => token.kind === "word")) : [];

  return (
    <section className="exercise" aria-live="polite">
      <p className="exercise-prompt">{step.kind === "word" && activity ? promptLabel(labels, activity) : format(labels.promptKanji, { char: step.kind === "kanji" ? step.char : "" })}</p>

      <div className="exercise-stage">
        {step.kind === "kanji" && (
          <>
            <span className="review-written kanji" lang="ja">{step.char}</span>
            <p className="review-words" lang="ja">{step.words.map(word => word.lemma).join("　")}</p>
          </>
        )}
        {step.kind === "word" && activity === "connected" && context && (
          <JapaneseText
            phrases={context.sentence.phrases}
            unitPhraseIds={new Set(context.sentence.phrases.map(phrase => phrase.id))}
            visiblePhraseIds={revealed ? new Set(context.sentence.phrases.map(phrase => phrase.id)) : new Set()}
            assist={{}}
            selectedId={undefined}
            guide={getPrefs().readingGuide}
            spoken={null}
            veil={getPrefs().veil}
            onWord={() => undefined}
            wordLabel={(position, total) => format(labels.wordPosition, { current: position, total })}
            hiddenLabel={format(labels.markedSentence, { position: sentenceWords.findIndex(word => word.id === context.word.id) + 1, total: sentenceWords.length })}
            markedId={context.word.id}
            targetIds={new Set([context.word.id])}
          />
        )}
        {step.kind === "word" && audioFirst && !revealed && (
          <button type="button" className="review-play" disabled={!voice} onClick={() => (activity === "auditory" ? playWord(false) : playSentence())}>
            <Play aria-hidden />{activity === "auditory" ? labels.playWord : labels.playSentence}
          </button>
        )}
        {step.kind === "word" && !audioFirst && (
          <span className="review-written" lang="ja">
            {(revealed || activity === "meaning") && reading ? <ruby>{written}<rt>{reading}</rt></ruby> : written}
          </span>
        )}
        {step.kind === "word" && showSentence && !revealed && <p className="review-sentence" lang="ja">{step.occurrence.sentence}</p>}
      </div>

      {revealed && step.kind === "word" && (
        <div className="exercise-answer">
          {audioFirst && activity === "auditory" && (
            <p className="review-answer-word" lang="ja">{reading ? <ruby>{written}<rt>{reading}</rt></ruby> : written}</p>
          )}
          <p className="review-answer-meaning" lang={step.sense.language} dir="auto">{step.sense.gloss}</p>
          {step.sense.definition && <p className="word-panel-definition" lang="ja"><Ruby segments={step.sense.definition} /></p>}
          {activity !== "connected" && <p className="context-sentence" lang="ja">{step.occurrence.sentence}</p>}
          <p className="context-translation" lang={step.occurrence.language} dir="auto">{step.occurrence.sentenceTranslation}</p>
        </div>
      )}
      {revealed && step.kind === "kanji" && (
        <ul className="review-kanji-words exercise-answer">
          {step.words.map(word => <li key={word.lemma} lang="ja"><ruby>{word.lemma}<rt>{word.reading}</rt></ruby></li>)}
        </ul>
      )}

      <div className="exercise-actions">
        {!revealed && (
          <>
            {step.kind === "word" && activity === "auditory" && <button type="button" className="link-button" onClick={() => { setAssisted(true); playWord(true); }}><Snail aria-hidden />{labels.playSlowly}</button>}
            {step.kind === "word" && activity === "connected" && <button type="button" className="link-button" onClick={() => { setAssisted(true); playWord(true); }}><Snail aria-hidden />{labels.markedSlowly}</button>}
            {step.kind === "word" && (activity === "orthographic" || activity === "meaning") && !showSentence && <button type="button" className="link-button" onClick={() => { setAssisted(true); setShowSentence(true); }}>{labels.showInSentence}</button>}
            <button type="button" className="button primary block large" onClick={() => {
              setRevealed(true);
              if (step.kind === "word" && activity === "pronunciation") playWord(false);
            }}>{labels.showAnswer}</button>
          </>
        )}
        {revealed && (
          <>
            {step.kind === "word" && <button type="button" className="link-button" disabled={!voice} onClick={() => playWord(false)}><Play aria-hidden />{labels.playWord}</button>}
            <div className="answer-buttons" role="group" aria-label={labels.howWell}>
              {answers.map(choice => (
                <button key={choice} type="button" className="answer-button" data-answer={choice} onClick={() => void answer(choice)}>
                  <strong>{labels[`answer_${choice}` as const]}</strong>
                  {assisted && scheduledRating(answerRating[choice], true) !== answerRating[choice] && <span>{labels.countsAsUnsure}</span>}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/** How many word exercises are waiting now, for the library, the review screen and the brief review moments. */
export function useReviewCount(snapshot: LearnerSnapshot | null) {
  return useMemo(() => (snapshot ? reviewQueue(snapshot.senses, new Date(), limits.words).length : 0), [snapshot]);
}

/** The review words waiting for a review lesson, for the library's entry. */
export function useReviewWords() {
  const learner = useLearner();
  const prefs = usePrefs();
  return useMemo(() => (learner ? reviewSummary(learner, prefs.review.focus).words : 0), [learner, prefs.review.focus]);
}
