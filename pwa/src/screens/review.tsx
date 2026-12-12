import { ChevronLeft, Eye, Play, Snail, SkipForward, Clock } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { sharedKanji } from "../../shared/learner/kanji.ts";
import type { Rating, Sense, Lexeme, Occurrence, WordEvidence } from "../../shared/learner/model.ts";
import { type ReviewActivity, type ReviewItem, activityFor, reviewQueue, scheduledRating } from "../../shared/learner/review.ts";
import type { Lesson, Sentence, Word } from "../../shared/lesson/model.ts";
import { useApp, useVoice } from "../app/context.tsx";
import { get } from "../app/db.ts";
import { format, type Labels, useLabels } from "../app/i18n.ts";
import { kanjiCards, learnerSnapshot, type LearnerSnapshot, postponeReview, recordKanjiReview, recordReview } from "../app/learner.ts";
import { getPrefs } from "../app/prefs.ts";
import { goBack, navigate } from "../app/router.ts";
import type { ArticulationPlan } from "../lesson/articulation.ts";
import { slowWordPlan } from "../lesson/articulation.ts";
import { speedSource } from "../lesson/plan.ts";
import { Ruby } from "../ui/japanese-text.tsx";

// Brief retrieval practice: silent recall, then self-assessment. No speaking, no typing. Each item tests one dimension
// of one sense with the activity for it, and reveals help only after the attempt; help used before the answer is
// recorded, and a success with help is scheduled as Hard and never counted as unaided recall. Skipping keeps the item
// for later in the session; Later postpones it to tomorrow without recording anything.

type Step = { readonly kind: "word"; readonly item: ReviewItem; readonly lexeme: Lexeme; readonly sense: Sense; readonly occurrence: Occurrence; readonly novel: boolean }
  | { readonly kind: "kanji"; readonly char: string; readonly words: readonly { lemma: string; reading: string }[] };

const limits = { full: { limit: 20, newLimit: 8 }, quick: { limit: 3, newLimit: 2 } } as const;

/** The occurrence to test with: for connected speech, a sentence where no difficulty was observed if there is one. */
function chooseOccurrence(sense: Sense, events: readonly WordEvidence[], activity: ReviewActivity): { occurrence: Occurrence; novel: boolean } | undefined {
  if (sense.occurrences.length === 0) return undefined;
  if (activity !== "connected") return { occurrence: sense.occurrences[0], novel: false };
  const troubled = new Set(events.filter(event => event.source === "observed").map(event => `${event.lessonId}|${event.wordId}`));
  const fresh = sense.occurrences.find(item => !troubled.has(`${item.lessonId}|${item.wordId}`));
  return fresh ? { occurrence: fresh, novel: true } : { occurrence: sense.occurrences[0], novel: false };
}

async function buildSteps(snapshot: LearnerSnapshot, mode: "full" | "quick" | "lesson", lessonId: string | undefined, now: Date): Promise<Step[]> {
  const viewBySense = new Map(snapshot.senses.map(view => [view.sense.id, view]));
  if (mode === "lesson" && lessonId) {
    // Checking a practice lesson's review words in the new sentences the lesson just used: transfer to new contexts.
    const lesson = await get("lessons", lessonId);
    const steps: Step[] = [];
    for (const included of lesson?.practice?.included ?? []) {
      const view = viewBySense.get(included.id) ?? snapshot.senses.find(item => item.lexeme.aliases?.[included.id] === item.sense.id);
      const sentence = lesson?.sentences.find(item => item.phrases.some(phrase => phrase.tokens.some(token => token.id === included.tokenIds[0])));
      const word = sentence?.phrases.flatMap(phrase => phrase.tokens).find((token): token is Word => token.kind === "word" && token.id === included.tokenIds[0]);
      if (!view || !lesson || !sentence || !word) continue;
      const occurrence: Occurrence = {
        lessonId: lesson.id, lessonTitle: lesson.title, lessonKind: "practice", sentenceId: sentence.id, wordId: word.id, surface: word.text, offset: -1,
        ...(word.reading ? { reading: word.reading } : {}), ...(word.pronunciation ? { pronunciation: word.pronunciation } : {}),
        translation: word.meaning, language: lesson.supportLanguage, sentence: sentence.text, sentenceTranslation: sentence.translation, at: now.toISOString(),
      };
      steps.push({ kind: "word", item: { lexemeId: view.lexeme.id, senseId: view.sense.id, dimension: "connected", activity: "connected", reason: "confirm" }, lexeme: view.lexeme, sense: view.sense, occurrence, novel: true });
    }
    return steps;
  }
  const queue = reviewQueue(snapshot.senses, now, limits[mode === "quick" ? "quick" : "full"]);
  const steps: Step[] = [];
  for (const item of queue) {
    const view = viewBySense.get(item.senseId);
    if (!view) continue;
    const chosen = chooseOccurrence(view.sense, view.evidence, item.activity);
    if (!chosen) continue;
    steps.push({ kind: "word", item, lexeme: view.lexeme, sense: view.sense, ...chosen });
  }
  if (mode === "full") {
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

export function ReviewScreen({ mode = "full", lessonId }: { mode?: "full" | "quick" | "lesson"; lessonId?: string }) {
  const labels = useLabels();
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState<{ again: number; total: number }>({ again: 0, total: 0 });

  useEffect(() => {
    let active = true;
    void learnerSnapshot().then(snapshot => buildSteps(snapshot, mode, lessonId, new Date())).then(value => active && setSteps(value));
    return () => {
      active = false;
    };
  }, [mode, lessonId]);

  const step = steps?.[index];
  const finished = steps !== null && index >= steps.length;

  return (
    <div className="screen review-screen">
      <div className="topbar">
        <button type="button" className="icon-button" aria-label={labels.back} onClick={goBack}><ChevronLeft aria-hidden /></button>
        <div className="topbar-title">
          <h1>{mode === "lesson" ? labels.practiceCheck : labels.review}</h1>
          {steps && steps.length > 0 && !finished && <p>{format(labels.reviewProgress, { current: index + 1, total: steps.length })}</p>}
        </div>
        <span />
      </div>
      {steps && steps.length === 0 && (
        <div className="card review-empty">
          <p>{labels.reviewEmpty}</p>
          <button type="button" className="button quiet" onClick={() => navigate({ name: "words" })}>{labels.words}</button>
        </div>
      )}
      {finished && steps.length > 0 && (
        <div className="card review-empty" role="status">
          <p>{format(labels.reviewDone, { total: done.total, again: done.again })}</p>
          <button type="button" className="button primary" onClick={goBack}>{labels.reviewFinish}</button>
        </div>
      )}
      {step && (
        <ReviewCard
          key={`${index}-${step.kind === "word" ? `${step.item.senseId}-${step.item.dimension}` : step.char}`}
          step={step}
          labels={labels}
          onRated={rating => {
            setDone(current => ({ total: current.total + 1, again: current.again + (rating === "again" ? 1 : 0) }));
            setIndex(index + 1);
          }}
          onSkip={() => {
            // Skipping moves the item to the end of this session.
            if (steps) setSteps([...steps.slice(0, index), ...steps.slice(index + 1), step]);
          }}
          onLater={() => setIndex(index + 1)}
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
})[activity];

function ReviewCard({ step, labels, onRated, onSkip, onLater }: { step: Step; labels: Labels; onRated: (rating: Rating) => void; onSkip: () => void; onLater: () => void }) {
  const { controller } = useApp();
  const { voice, model } = useVoice();
  const [revealed, setRevealed] = useState(false);
  const [assisted, setAssisted] = useState(false);
  const [context, setContext] = useState<{ lesson: Lesson; sentence: Sentence; word: Word } | null>(null);
  const [showSentence, setShowSentence] = useState(false);

  useEffect(() => {
    if (step.kind !== "word") return;
    let active = true;
    void get("lessons", step.occurrence.lessonId).then(lesson => {
      const sentence = lesson?.sentences.find(item => item.id === step.occurrence.sentenceId);
      const word = sentence?.phrases.flatMap(phrase => phrase.tokens).find((token): token is Word => token.kind === "word" && token.id === step.occurrence.wordId);
      if (active && lesson && sentence && word) setContext({ lesson, sentence, word });
    });
    return () => {
      active = false;
    };
  }, [step]);

  useEffect(() => () => controller.stop(), [controller]);

  const activity = step.kind === "word" ? step.item.activity : null;
  const audioFirst = activity === "auditory" || activity === "connected";

  /** The word as said in its sentence (cut from the recording), or generated from its pronunciation when no lesson. */
  function playWord(slow: boolean) {
    if (step.kind !== "word" || !voice) return;
    if (slow && context) {
      const outcome = slowWordPlan({ word: context.word, sentence: context.sentence, voice, model, settings: getPrefs().articulation, prefs: getPrefs() });
      if (outcome.ok) void controller.articulate(outcome.plan);
      return;
    }
    const kana = step.occurrence.pronunciation ?? step.occurrence.reading ?? step.occurrence.surface;
    const fallback = { text: kana, language: "ja", voice, speed: "natural" as const, utterance: "word" as const };
    const plan: ArticulationPlan = context && model?.alignment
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

  async function rate(rating: Rating) {
    controller.stop();
    if (step.kind === "word") {
      await recordReview(step.item, rating, assisted, { activity: step.item.activity, novelContext: step.novel, lessonId: step.occurrence.lessonId, sentenceId: step.occurrence.sentenceId, wordId: step.occurrence.wordId });
    } else {
      await recordKanjiReview(step.char, rating, assisted);
    }
    onRated(rating);
  }

  const written = step.kind === "word" ? (step.occurrence.surface || step.lexeme.lemma) : step.char;
  const reading = step.kind === "word" ? step.occurrence.reading : undefined;

  return (
    <section className="card review-card" aria-live="polite">
      <p className="review-prompt">{step.kind === "word" && activity ? promptLabel(labels, activity) : format(labels.promptKanji, { char: step.kind === "kanji" ? step.char : "" })}</p>
      {step.kind === "word" && step.novel && <span className="state-badge">{labels.newContext}</span>}

      <div className="review-stage">
        {step.kind === "kanji" && (
          <>
            <span className="review-written kanji" lang="ja">{step.char}</span>
            <p className="review-words" lang="ja">{step.words.map(word => word.lemma).join("　")}</p>
          </>
        )}
        {step.kind === "word" && audioFirst && !revealed && (
          <>
            <button type="button" className="review-play" disabled={!voice} onClick={() => (activity === "auditory" ? playWord(false) : playSentence())}>
              <Play aria-hidden />{activity === "auditory" ? labels.playWord : labels.playSentence}
            </button>
            {showSentence && <p className="review-sentence" lang="ja">{step.occurrence.sentence}</p>}
          </>
        )}
        {step.kind === "word" && !audioFirst && (
          <span className="review-written" lang="ja">
            {(revealed || activity === "meaning") && reading ? <ruby>{written}<rt>{reading}</rt></ruby> : written}
          </span>
        )}
      </div>

      {!revealed && (
        <div className="review-actions">
          {step.kind === "word" && activity === "auditory" && <button type="button" className="button quiet" onClick={() => { setAssisted(true); playWord(true); }}><Snail aria-hidden />{labels.playSlowly}</button>}
          {step.kind === "word" && activity === "connected" && <button type="button" className="button quiet" aria-pressed={showSentence} onClick={() => { setAssisted(true); setShowSentence(true); }}><Eye aria-hidden />{labels.showSentence}</button>}
          {step.kind === "word" && (activity === "orthographic" || activity === "meaning") && <button type="button" className="button quiet" onClick={() => { setAssisted(true); setShowSentence(true); }}><Eye aria-hidden />{labels.showInSentence}</button>}
          {step.kind === "word" && showSentence && !audioFirst && <p className="review-sentence" lang="ja">{step.occurrence.sentence}</p>}
          <button type="button" className="button primary" onClick={() => {
            setRevealed(true);
            if (step.kind === "word" && activity === "pronunciation") playWord(false);
          }}>{labels.showAnswer}</button>
        </div>
      )}

      {revealed && (
        <div className="review-answer">
          {step.kind === "word" && (
            <>
              {audioFirst && (
                <p className="review-answer-word" lang="ja">{reading ? <ruby>{written}<rt>{reading}</rt></ruby> : written}
                  {step.lexeme.lemma !== written && <span className="hint"> · {step.lexeme.lemma}</span>}
                </p>
              )}
              <p className="review-answer-meaning" lang={step.sense.language} dir="auto">{step.sense.gloss}</p>
              {step.sense.definition && <p className="word-panel-definition" lang="ja"><Ruby segments={step.sense.definition} /></p>}
              <p className="context-sentence" lang="ja">{step.occurrence.sentence}</p>
              <p className="context-translation" lang={step.occurrence.language} dir="auto">{step.occurrence.sentenceTranslation}</p>
              <button type="button" className="button quiet" disabled={!voice} onClick={() => playWord(false)}><Play aria-hidden />{labels.playWord}</button>
            </>
          )}
          {step.kind === "kanji" && (
            <ul className="review-kanji-words">
              {step.words.map(word => <li key={word.lemma} lang="ja"><ruby>{word.lemma}<rt>{word.reading}</rt></ruby></li>)}
            </ul>
          )}
          {assisted && <p className="hint">{labels.assistedNote}</p>}
          <div className="rating-buttons" role="group" aria-label={labels.howWell}>
            {(["again", "hard", "good", "easy"] as const).map(rating => (
              <button key={rating} type="button" className="rating-button" data-rating={rating} onClick={() => void rate(rating)}>
                <strong>{labels[`rating_${rating}` as const]}</strong>
                <span>{assisted && scheduledRating(rating, true) !== rating ? labels.countsAsHard : labels[`ratingHint_${rating}` as const]}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="review-secondary">
        <button type="button" className="link-button" onClick={onSkip}><SkipForward aria-hidden />{labels.skip}</button>
        {step.kind === "word" && <button type="button" className="link-button" onClick={() => void postponeReview(step.item).then(onLater)}><Clock aria-hidden />{labels.later}</button>}
      </div>
    </section>
  );
}

/** How many reviews are waiting now, for the library and the brief review moments. */
export function useReviewCount(snapshot: LearnerSnapshot | null) {
  return useMemo(() => (snapshot ? reviewQueue(snapshot.senses, new Date(), limits.full).length : 0), [snapshot]);
}

export { activityFor };
