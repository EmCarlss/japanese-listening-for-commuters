import {
  AudioLines,
  ChevronLeft,
  EyeOff,
  Image as ImageIcon,
  Languages,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  StepForward,
  TextQuote,
  Volume2,
  Wind,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { languageName } from "../../shared/languages.ts";
import { kanaDefinition } from "../../shared/lesson/annotated.ts";
import { adjacentStep, type Lesson, locate, stepCount, type Word } from "../../shared/lesson/model.ts";
import type { PlaybackState } from "../audio/controller.ts";
import { useActiveBeats, usePlayback, useSpokenIndex } from "../audio/hooks.ts";
import { useApp, useVoice } from "../app/context.tsx";
import { get, put, update } from "../app/db.ts";
import { wasOpenedFromDiscover } from "../news/catalog.ts";
import type { LessonPosition } from "../../shared/catalog/state.ts";
import { dateLocale, format, type Labels, useLabels } from "../app/i18n.ts";
import { getPrefs, restoreLegacyListeningMode, type Prefs, setPrefs, usePrefs } from "../app/prefs.ts";
import { goBack, goBackOr, navigate } from "../app/router.ts";
import { useReviewCount } from "./review.tsx";
import { loadPlan, preparePlan, sentenceRequest, useSentenceImage, withheld } from "../app/visuals.ts";
import type { VisualPlan } from "../../shared/visual/model.ts";
import { observeUnit, observeWord, recordEncounters, recordLessonCheck } from "../app/learner.ts";
import type { Answer } from "../../shared/learner/review.ts";
import type { PlannedTarget } from "../../shared/learner/plan.ts";
import { applyLesson, levelChange, type LessonSignals } from "../../shared/learner/level.ts";
import { recordStoryOutcome } from "../learner/story-lesson.ts";
import { type Estimator, loadEstimator, saveLevelState, startingLevel, trainAfterReview } from "../learner/estimator.ts";
import { targetTokens } from "../learner/review-lesson.ts";
import type { AudioPlan } from "../lesson/plan.ts";
import { slowWordPlan, spellPlan } from "../lesson/articulation.ts";
import { type PlayerAction, planFor, prefetchRequests } from "../lesson/plan.ts";
import { LessonCheck, LevelFeedback, ReviewComplete } from "../ui/review-moments.tsx";
import {
  initialSession,
  listeningAgain,
  reduceSession,
  type SessionAction,
  type PeekAid,
  type SessionState,
  type Stage,
  unitPhraseIds,
  unitStage,
} from "../lesson/session.ts";
import { kanjiIn } from "../../shared/learner/kanji.ts";
import { lexemeIdentity } from "../../shared/learner/identity.ts";
import { useLearner } from "../app/learner.ts";
import { RepetitionSettings } from "../ui/repetition-settings.tsx";
import { Segmented, Sheet, Switch } from "../ui/controls.tsx";
import { KanjiPanel } from "../ui/kanji.tsx";
import { JapaneseText, type SpokenState } from "../ui/japanese-text.tsx";
import { AssistGuide, Beats, type CycleStep, ListenWordPanel, StageCycle, WordPanel } from "../ui/learning.tsx";

export function PlayerScreen({ id }: { id: string }) {
  const [lesson, setLesson] = useState<Lesson | null | undefined>(undefined);
  const [saved, setSaved] = useState<{ step?: number; mode?: string } | undefined>();
  const labels = useLabels();

  useEffect(() => {
    let active = true;
    void Promise.all([get("lessons", id), get("kv", `position:${id}`)]).then(([stored, position]) => {
      if (!active) return;
      restoreLegacyListeningMode((position as { mode?: unknown } | undefined)?.mode);
      setSaved(position as { step?: number; mode?: string } | undefined);
      setLesson(stored ?? null);
    });
    return () => {
      active = false;
    };
  }, [id]);

  if (lesson === undefined) return <div className="player" aria-busy="true" />;
  if (lesson === null) {
    return (
      <div className="screen">
        <div className="topbar">
          <button type="button" className="icon-button" aria-label={labels.back} onClick={goBack}><ChevronLeft aria-hidden /></button>
        </div>
        <p className="notice">This lesson is not on this device.</p>
      </div>
    );
  }
  return <Player key={lesson.id} lesson={lesson} saved={saved} />;
}

/** Where to continue after the learner interrupted a unit to hear one word slowly. */
type Resume = { readonly unit: string; readonly wordId: string };

function Player({ lesson, saved }: { lesson: Lesson; saved?: { step?: number; mode?: string } }) {
  const labels = useLabels();
  const prefs = usePrefs();
  const { controller, library, online, catalog } = useApp();
  const { voice, model, mock } = useVoice();
  const [session, dispatchRaw] = useReducer((state: SessionState, action: SessionAction) => reduceSession(lesson, state, action), undefined, () => initialSession(lesson, { ...saved, mode: getPrefs().listeningMode }));
  const playback = usePlayback();
  const spokenIndex = useSpokenIndex(playback);
  const activeBeats = useActiveBeats(playback);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [kanjiWord, setKanjiWord] = useState<Word | null>(null);
  const learner = useLearner();
  const reviewCount = useReviewCount(learner);
  // A brief review is offered now and then between sentences, never more than once per sitting and only when enough
  // is waiting. It can always be declined.
  const sentencesDone = useRef(0);
  const [reviewOffer, setReviewOffer] = useState<"none" | "open" | "declined">("none");
  const [plan, setPlan] = useState<VisualPlan | undefined>();
  const [imageHidden, setImageHidden] = useState<ReadonlySet<string>>(new Set());
  const [imageForced, setImageForced] = useState<ReadonlySet<string>>(new Set());
  // Which helpful sentences the optional comparison withholds; null until computed for the current plan, and nothing
  // is shown or recorded before it is known.
  const [withheldIds, setWithheldIds] = useState<ReadonlySet<string> | null>(null);
  const imageEvents = useRef(new Set<string>());
  useEffect(() => {
    void loadPlan(lesson.id).then(setPlan);
  }, [lesson.id]);
  useEffect(() => {
    setWithheldIds(null);
    if (!plan) return;
    void Promise.all(plan.sentences.filter(item => item.helpful).map(async item => [item.sentenceId, await withheld(lesson.id, item.sentenceId)] as const))
      .then(entries => setWithheldIds(new Set(entries.filter(([, value]) => value).map(([id]) => id))));
  }, [plan, lesson.id]);
  const [completedUnit, setCompletedUnit] = useState<string>();
  const [showLoading, setShowLoading] = useState(false);
  const [resume, setResume] = useState<Resume | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const heardUnits = useRef(new Set<string>());

  // Review words of a review lesson, by token; checks already answered (kept across visits, so a word is never rated
  // twice); words the learner asked about while listening (a later check of them counts as assisted).
  const targets = useMemo(() => targetTokens(lesson), [lesson]);
  const isReview = targets.size > 0;
  const [checked, setChecked] = useState<Readonly<Record<string, Answer>>>({});
  const helpedWhileListening = useRef(new Set<string>());
  const heardWords = useRef(new Set<string>());
  const heardSentences = useRef(new Set<string>());
  const readWords = useRef(new Set<string>());
  const estimator = useRef<Promise<Estimator> | null>(null);
  const getEstimator = useCallback(() => (estimator.current ??= loadEstimator(startingLevel(getPrefs().level, getPrefs().register))), []);
  const [levelDone, setLevelDone] = useState(false);
  const [stay, setStay] = useState(false);
  useEffect(() => {
    void Promise.all([get("kv", `review-checks:${lesson.id}`), get("kv", `level-feedback:${lesson.id}`)]).then(([value, feedback]) => {
      if (value && typeof value === "object") setChecked(value as Record<string, Answer>);
      if (feedback) setLevelDone(true);
    });
  }, [lesson.id]);

  // Every state change goes through the ref first, so that presses faster than React renders each act on the
  // latest state and move exactly one step.
  const dispatch = useCallback((action: SessionAction) => {
    sessionRef.current = reduceSession(lesson, sessionRef.current, action);
    dispatchRaw(action);
  }, [lesson]);

  useEffect(() => {
    if (sessionRef.current.mode !== prefs.listeningMode) dispatch({ type: "mode", mode: prefs.listeningMode });
  }, [prefs.listeningMode, dispatch]);

  const { step, mode } = session;
  const { sentenceIndex, phraseIndex, sentence } = locate(lesson, step);
  const unitKey = `${mode}:${mode === "sentence" ? sentenceIndex : step}`;
  const unitIds = useMemo(() => new Set(unitPhraseIds(lesson, session)), [lesson, session]);
  const visibleIds = useMemo(() => new Set(sentence.phrases.filter(phrase => session.phrases[phrase.id] === "read").map(phrase => phrase.id)), [sentence, session.phrases]);
  const stage = unitStage(lesson, session);
  const again = listeningAgain(lesson, session);
  // Images accompany the first listening only; reading or listening again withdraws them unless the learner asks.
  const imageRequest = prefs.images && plan ? sentenceRequest(plan, sentence.id) : undefined;
  const assigned = withheldIds !== null;
  const imageWithheld = !!imageRequest && prefs.imageExperiment && !!withheldIds?.has(sentence.id);
  const imageWanted = !!imageRequest && assigned && !imageWithheld && !imageHidden.has(sentence.id) && ((stage === "listen" && !again) || imageForced.has(sentence.id));
  const visualProvider = catalog?.visuals?.provider;
  const image = useSentenceImage(visualProvider, imageWanted ? imageRequest : undefined, online);
  const words = useMemo(() => sentence.phrases.flatMap(phrase => phrase.tokens.filter((token): token is Word => token.kind === "word").map(word => ({ word, phraseId: phrase.id }))), [sentence]);
  const unitWords = words.filter(item => unitIds.has(item.phraseId));
  const selected = words.find(item => item.word.id === session.selectedWordId);
  const selectedVisible = selected !== undefined && visibleIds.has(selected.phraseId);
  const previousStep = adjacentStep(lesson, step, mode, -1);
  const nextStep = adjacentStep(lesson, step, mode, 1);
  const playing = playback.status === "waiting" || playback.status === "playing" || playback.status === "loading" || playback.status === "articulating";
  const japanesePlaying = playback.status === "playing" && playback.plan.kind === "japanese";
  const support = languageName(lesson.supportLanguage, labels.lang);

  // Keyboard shortcuts fall back to the spoken word, then the first word of the unit.
  const spokenWordId = japanesePlaying && playback.status === "playing" && playback.tokens && spokenIndex >= 0 ? playback.tokens[spokenIndex]?.tokenId : undefined;
  const target = selected?.word ?? words.find(item => item.word.id === spokenWordId)?.word ?? unitWords[0]?.word;
  const articulation = playback.status === "articulating" ? playback.plan : playback.status === "loading" && playback.plan.kind === "articulation" ? playback.plan : undefined;
  const articulatingId = articulation?.wordId;

  // Stop on exit or a change to the playback settings, even in the middle of a pause.
  useEffect(() => () => controller.stop(), [controller, prefs.playCount, prefs.pauseSeconds, prefs.speed, prefs.listeningMode, prefs.slowing]);

  // Remember the position for this lesson and for the library's Continue card, keeping when the learner started and
  // first completed it.
  const positionKey = `position:${lesson.id}`;
  useEffect(() => {
    void update("kv", positionKey, previous => ({ ...(previous as LessonPosition | undefined), step, mode, updatedAt: Date.now(), total: stepCount(lesson) }));
    try {
      localStorage.setItem("jlc:last-lesson", lesson.id);
    } catch {
      // Not essential.
    }
  }, [lesson, positionKey, step, mode]);

  // Load the current and upcoming recordings ahead of time.
  useEffect(() => {
    if (!voice || !online) return;
    library.prefetch(prefetchRequests({ lesson, step, mode, prefs, voice, model, sentencesAhead: prefs.prefetchSentences }));
  }, [lesson, step, mode, prefs.speed, prefs.slowing, prefs.phraseAudio, prefs.prefetchSentences, voice, model, online, library]);

  // Mark the unit as heard when its Japanese playback ends.
  const lastPlaying = useRef<{ unit: string; kind: string } | null>(null);
  useEffect(() => {
    if (playback.status === "playing") lastPlaying.current = { unit: unitKey, kind: playback.plan.kind };
    if (playback.status === "articulating") lastPlaying.current = null;
    if (playback.status === "waiting" || (playback.status === "idle" && playback.completed)) {
      if (lastPlaying.current?.kind === "japanese") setCompletedUnit(lastPlaying.current.unit);
    }
  }, [playback, unitKey]);

  // Words heard: a Japanese recording that played to its end counts for all its words; one stopped or interrupted
  // counts only for the words already spoken, when their timing is known. Recorded once per occurrence.
  const previousPlayback = useRef<PlaybackState>(playback);
  const lastSpoken = useRef(-1);
  if (playback.status === "playing" && playback.plan.kind === "japanese") lastSpoken.current = spokenIndex;
  useEffect(() => {
    const before = previousPlayback.current;
    previousPlayback.current = playback;
    if (before.status !== "playing" || before.plan.kind !== "japanese") return;
    if (playback.status === "playing" && playback.plan === before.plan) return;
    const completedPlay = playback.status === "waiting" || (playback.status === "idle" && playback.completed === true);
    const spoken = !completedPlay && before.tokens ? new Set(before.tokens.slice(0, lastSpoken.current + 1).map(token => token.tokenId)) : null;
    lastSpoken.current = -1;
    if (!completedPlay && !spoken) return;
    const heard = wordsOfPlan(before.plan).filter(word => completedPlay || spoken?.has(word.id));
    const sentenceOf = lesson.sentences.find(item => item.phrases.some(phrase => phrase.tokens.some(token => token.id === heard[0]?.id)));
    const fresh = heard.filter(word => !heardWords.current.has(word.id));
    if (!sentenceOf || fresh.length === 0) return;
    for (const word of fresh) heardWords.current.add(word.id);
    heardSentences.current.add(sentenceOf.id);
    void recordEncounters(lesson, sentenceOf, fresh, "auditory");
  }, [playback, lesson]);

  // Words displayed for reading: an orthographic encounter, once per occurrence.
  useEffect(() => {
    const shown = sentence.phrases.filter(phrase => visibleIds.has(phrase.id)).flatMap(phrase => phrase.tokens.filter((token): token is Word => token.kind === "word")).filter(word => !readWords.current.has(word.id));
    if (shown.length === 0) return;
    for (const word of shown) readWords.current.add(word.id);
    void recordEncounters(lesson, sentence, shown, "orthographic");
  }, [visibleIds, sentence, lesson]);

  // Avoid flashing a loading indicator for audio that starts almost at once.
  useEffect(() => {
    if (playback.status !== "loading") {
      setShowLoading(false);
      return;
    }
    const timer = setTimeout(() => setShowLoading(true), 220);
    return () => clearTimeout(timer);
  }, [playback.status]);

  useEffect(() => setNotice(null), [step, mode]);

  // Which condition each sentence's first listening had, for the optional comparison: recorded once per sentence.
  useEffect(() => {
    if (!imageRequest || !assigned) return;
    const kind = imageWithheld ? "image-withheld" : image && "asset" in image ? "image-shown" : undefined;
    if (!kind || imageEvents.current.has(sentence.id)) return;
    imageEvents.current.add(sentence.id);
    void observeUnit(lesson, sentence.id, "sentence", kind);
  }, [imageRequest, assigned, imageWithheld, image, sentence.id, lesson]);

  useEffect(() => {
    if (!isReview && reviewOffer === "none" && reviewCount >= 2 && sentencesDone.current >= 5) setReviewOffer("open");
  }, [step, reviewCount, reviewOffer, isReview]);

  // Keep the selected word clear of the explanation below it, on screens too short for long sentences.
  const stageRef = useRef<HTMLDivElement>(null);
  // A new sentence starts at the top of the stage, so its illustration and first line are in view.
  useEffect(() => {
    stageRef.current?.scrollTo({ top: 0 });
  }, [sentence.id]);
  useEffect(() => {
    if (!session.selectedWordId) return;
    const element = stageRef.current?.querySelector<HTMLElement>('.word[aria-pressed="true"]');
    element?.scrollIntoView({ block: "nearest" });
  }, [session.selectedWordId, stage]);

  const act = useCallback((action: PlayerAction, tapAt = performance.now()) => {
    if (!voice) return;
    const current = sessionRef.current;
    let target = current.step;
    setResume(null);
    if (action === "next" || action === "previous") {
      const moved = adjacentStep(lesson, current.step, current.mode, action === "next" ? 1 : -1);
      if (moved === undefined) return;
      if (action === "next" && locate(lesson, moved).sentenceIndex !== locate(lesson, current.step).sentenceIndex) sentencesDone.current++;
      target = moved;
      dispatch({ type: "goto", step: moved });
      if (!getPrefs().autoplay) {
        controller.stop();
        return;
      }
    }
    const settings = getPrefs();
    const plan = planFor({ lesson, step: target, mode: current.mode, action, prefs: settings, voice, model });
    // Whole-sentence previews, natural speed, word help and translations are one-off requests.
    const repeat = action === "play" || action === "next" || action === "previous" || action === "very-slow";
    void controller.play(plan, tapAt, repeat ? settings : undefined);
    // Repeats and slowing of the unit are evidence about the unit, never about any one word.
    const located = locate(lesson, target);
    const unitId = current.mode === "sentence" ? located.sentence.id : located.phrase.id;
    const unitEvent = action === "very-slow" ? "very-slow" : action === "sentence" ? "whole-sentence" : action === "natural" ? "natural" : action === "play" && heardUnits.current.has(unitId) ? "replay" : undefined;
    if (action === "play" || action === "next" || action === "previous") heardUnits.current.add(unitId);
    if (unitEvent) void observeUnit(lesson, unitId, current.mode, unitEvent);
  }, [lesson, voice, model, controller, dispatch]);

  /**
   * Plays one word without revealing it. slow-word: slowly and continuously, from the very slow sentence recording
   * when timing allows. spell: mora by mora, a pause, then the whole word.
   */
  const playWord = useCallback((word: Word, purpose: "slow-word" | "spell", tapAt = performance.now(), recordEvidence = true) => {
    if (!voice) return;
    const current = sessionRef.current;
    const located = locate(lesson, current.step);
    const options = { word, sentence: located.sentence, voice, model, settings: getPrefs().articulation, prefs: getPrefs() };
    const outcome = purpose === "spell" ? spellPlan(options) : slowWordPlan(options);
    if (!outcome.ok) {
      setNotice(outcome.reason === "NO_PRONUNCIATION" ? labels.spellUnavailable : labels.articulationUnsupported);
      return;
    }
    setNotice(null);
    // Interrupting the unit: offer to continue from this word afterwards.
    const state = controller.state;
    const unit = `${current.mode}:${current.mode === "sentence" ? located.sentenceIndex : current.step}`;
    if ((state.status === "playing" || state.status === "loading") && state.plan.kind === "japanese") {
      const inUnit = current.mode === "sentence" || located.phrase.tokens.some(token => token.id === word.id);
      if (inUnit) setResume({ unit, wordId: word.id });
    }
    void controller.articulate(outcome.plan, tapAt);
    if (recordEvidence) {
      const stage = unitStage(lesson, current);
      if (stage === "listen") helpedWhileListening.current.add(word.id);
      void observeWord(lesson, located.sentence, word, purpose, stage);
    }
  }, [lesson, voice, model, controller, labels.articulationUnsupported, labels.spellUnavailable]);

  const toggleMain = useCallback((tapAt: number) => {
    const state = controller.state;
    if (state.status === "waiting" || state.status === "playing" || state.status === "loading" || state.status === "articulating") {
      controller.stop();
      return;
    }
    const current = sessionRef.current;
    const located = locate(lesson, current.step);
    const unit = `${current.mode}:${current.mode === "sentence" ? located.sentenceIndex : current.step}`;
    if (resume && resume.unit === unit && voice && model?.alignment) {
      setResume(null);
      const plan = planFor({ lesson, step: current.step, mode: current.mode, action: "play", prefs: getPrefs(), voice, model });
      void controller.play({ ...plan, startAtToken: resume.wordId }, tapAt);
      return;
    }
    act("play", tapAt);
  }, [act, controller, lesson, resume, voice, model]);

  // Keep the first tap immediate. A second tap replaces its audio without advancing word assistance.
  const lastTap = useRef<{ id: string; at: number } | null>(null);
  const onWord = useCallback((word: Word, visible: boolean, clickCount = 0) => {
    const current = sessionRef.current;
    const located = locate(lesson, current.step);
    const now = performance.now();
    const previous = lastTap.current;
    // A native mouse double-click respects the OS interval. Mobile WebKit reports two single clicks.
    const spell = clickCount > 0 && previous?.id === word.id && current.selectedWordId === word.id &&
      (clickCount === 2 || now - previous.at <= 320);
    lastTap.current = clickCount && !spell ? { id: word.id, at: now } : null;
    if (spell) {
      if (!getPrefs().learnedWordGestures) setPrefs({ learnedWordGestures: true });
      playWord(word, "spell", now);
      return;
    }
    if (!visible) {
      const hasDefinition = !!((word.definition && kanaDefinition(word.definition)) ||
        (word.definitionKana && kanaDefinition([[word.definitionKana]])));
      dispatch({ type: "select-hidden", wordId: word.id, hasDefinition });
      helpedWhileListening.current.add(word.id);
      void observeWord(lesson, located.sentence, word, "listen-word-help", "listen");
      playWord(word, "slow-word", performance.now(), false);
      return;
    }
    const before = current.assist[word.id];
    dispatch({ type: "assist", wordId: word.id });
    const after = sessionRef.current.assist[word.id];
    // The first tap shows the reading and the definition together: one request about the written word.
    if (before === undefined && after === 1) void observeWord(lesson, located.sentence, word, word.definition ? "definition" : "reading", "read");
    playWord(word, "slow-word", now, false);
  }, [lesson, dispatch, playWord]);

  /** One of the listening aids for the selected word: its written form, reading, definition or meaning. */
  const peek = useCallback((word: Word, aid: PeekAid) => {
    const current = sessionRef.current;
    const before = current.peek?.wordId === word.id ? current.peek[aid] : false;
    dispatch({ type: "peek", wordId: word.id, aid });
    if (before) return;
    const sentence = locate(lesson, current.step).sentence;
    const kind = aid === "written" ? "reveal-written" : aid === "meaning" ? "translation" : aid;
    if (aid === "definition" && !word.definition) return;
    helpedWhileListening.current.add(word.id);
    void observeWord(lesson, sentence, word, kind, "listen");
  }, [lesson, dispatch]);

  const revealMeaning = useCallback((word: Word) => {
    const current = sessionRef.current;
    if (current.assist[word.id] !== 1) return;
    dispatch({ type: "reveal-meaning", wordId: word.id });
    void observeWord(lesson, locate(lesson, current.step).sentence, word, "translation", "read");
  }, [lesson, dispatch]);

  // A review word's check: once per word per lesson, never blocking. Help with that word during listening makes it an
  // assisted attempt.
  const checkedRef = useRef(checked);
  checkedRef.current = checked;
  const answerCheck = useCallback((word: Word, planned: PlannedTarget, answer: Answer) => {
    if (checkedRef.current[planned.id]) return;
    const next = { ...checkedRef.current, [planned.id]: answer };
    checkedRef.current = next;
    setChecked(next);
    void put("kv", `review-checks:${lesson.id}`, next);
    const sentenceOf = locate(lesson, sessionRef.current.step).sentence;
    void getEstimator().then(value => recordLessonCheck(lesson, sentenceOf, word, planned, answer, helpedWhileListening.current.has(word.id), new Date(), value));
  }, [lesson, getEstimator]);

  // The adaptive level learns from lessons written at it: once per lesson, at the end, with the learner's rating if given.
  const reachedEnd = useRef(false);
  const levelApplied = useRef(false);
  // A mini-story also informs the lexical challenge target, once, with the same signals; it is held when the level
  // moved after the same story, so level and vocabulary never both change at once (shared/learner/challenge.ts).
  const storyRecorded = useRef(false);
  const applyLevel = useCallback((rating?: LessonSignals["rating"]) => {
    const answers = Object.values(checkedRef.current);
    const signals: LessonSignals = {
      lessonId: lesson.id,
      ...(rating ? { rating } : {}),
      wordsHeard: heardWords.current.size,
      wordsHelped: helpedWhileListening.current.size,
      sentencesHeard: heardSentences.current.size,
      checks: answers.length,
      knownChecks: answers.filter(answer => answer === "knew").length,
    };
    const adaptive = lesson.levelChoice === "adaptive" && !levelApplied.current;
    if (lesson.source === "story" && !storyRecorded.current) {
      storyRecorded.current = true;
      void recordStoryOutcome(lesson, {
        wordsHeard: signals.wordsHeard,
        wordsHelped: signals.wordsHelped,
        sentencesHeard: signals.sentencesHeard,
        completed: reachedEnd.current,
        ...(rating ? { rating } : {}),
        levelChanged: adaptive && levelChange(signals).delta !== 0,
      });
      if (rating) void put("kv", `level-feedback:${lesson.id}`, rating);
    }
    if (!adaptive) return;
    levelApplied.current = true;
    void getEstimator().then(async value => {
      await saveLevelState(applyLesson(value.levelState, signals, new Date()));
      await put("kv", `level-feedback:${lesson.id}`, rating ?? "auto");
    });
  }, [lesson, getEstimator]);
  useEffect(() => () => {
    // A story heard for at least five sentences gives evidence even unfinished; other lessons only when finished.
    if (reachedEnd.current || (lesson.source === "story" && heardSentences.current.size >= 5)) applyLevel();
  }, [applyLevel, lesson.source]);

  const setStage = useCallback((next: Stage) => dispatch({ type: "stage", stage: next }), [dispatch]);
  const chooseCycleStage = useCallback((next: "first" | "read" | "again") => dispatch({ type: "stage", stage: next === "read" ? "read" : "listen", resetListen: next === "first" }), [dispatch]);

  // Hardware and lock-screen controls, where the platform provides them.
  useEffect(() => {
    const media = navigator.mediaSession;
    if (!media) return;
    media.metadata = new MediaMetadata({ title: lesson.title, artist: labels.appName, album: lesson.topic });
    const handlers: [MediaSessionAction, () => void][] = [
      ["play", () => act("play")],
      ["pause", () => controller.stop()],
      ["stop", () => controller.stop()],
      ["nexttrack", () => act("next")],
      ["previoustrack", () => act("previous")],
    ];
    for (const [action, handler] of handlers) {
      try {
        media.setActionHandler(action, handler);
      } catch {
        // Unsupported action.
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          media.setActionHandler(action, null);
        } catch {
          // Unsupported action.
        }
      }
    };
  }, [lesson, act, controller, labels.appName]);

  // Keyboard controls. Keys never fire while typing, and Space and Enter keep activating a focused control.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (sheetOpen || kanjiWord || event.metaKey || event.ctrlKey || event.altKey) return;
      const element = event.target as HTMLElement | null;
      if (element?.closest("input, select, textarea, [contenteditable]")) return;
      const onControl = !!element?.closest("button, [role=button], [role=switch], a");
      const current = sessionRef.current;
      const keys: Record<string, () => void> = {
        ArrowRight: () => act("next"),
        ArrowLeft: () => act("previous"),
        s: () => act("very-slow"),
        r: () => act("play"),
        l: () => setStage(unitStage(lesson, current) === "read" ? "listen" : "read"),
        w: () => target && playWord(target, "slow-word"),
        m: () => target && playWord(target, "spell"),
        b: () => target && playWord(target, "spell"),
        h: () => {
          if (unitStage(lesson, current) !== "listen" || !target) return;
          if (current.peek?.wordId === target.id && current.peek.written) dispatch({ type: "conceal" });
          else {
            dispatch({ type: "select-hidden", wordId: target.id, hasDefinition: !!((target.definition && kanaDefinition(target.definition)) ||
              (target.definitionKana && kanaDefinition([[target.definitionKana]]))) });
            helpedWhileListening.current.add(target.id);
            void observeWord(lesson, locate(lesson, current.step).sentence, target, "listen-word-help", "listen");
          }
        },
        t: () => {
          if (unitStage(lesson, current) !== "read") return;
          if (!current.translationShown) dispatch({ type: "clearSelection" });
          dispatch({ type: "translation" });
        },
        Escape: () => dispatch({ type: "clearSelection" }),
      };
      if (!onControl) keys[" "] = () => toggleMain(performance.now());
      const handler = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
      if (handler) {
        event.preventDefault();
        handler();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [act, toggleMain, sheetOpen, kanjiWord, setStage, lesson, playWord, peek, target, dispatch]);

  const spoken = useMemo((): SpokenState | null => {
    if (!prefs.highlight || playback.status !== "playing" || playback.plan.kind !== "japanese" || !playback.tokens) return null;
    return { order: playback.tokens.map(token => token.tokenId), active: spokenIndex };
  }, [prefs.highlight, playback, spokenIndex]);

  const wordLabel = useCallback((current: number, total: number) => format(labels.wordPosition, { current, total }), [labels.wordPosition]);
  const completed = completedUnit === unitKey;
  const cycle: CycleStep = stage === "read" ? 1 : again ? (completed ? 3 : 2) : 0;
  const canResume = resume !== null && resume.unit === unitKey && model?.alignment === true;
  const status = statusMessage({ labels, playback, prefs, mock, voice: !!voice, timingKnown: model?.alignment, showLoading });
  const mainIcon = playing ? <Square className="stop" aria-hidden /> : canResume ? <StepForward aria-hidden /> : completed ? <RotateCcw aria-hidden /> : <Play className="play" aria-hidden />;
  const mainLabel = playing ? labels.stop : canResume ? labels.continueFromWord : completed ? labels.replay : labels.play;
  const subtitle = mode === "sentence"
    ? format(labels.sentenceOf, { current: sentenceIndex + 1, total: lesson.sentences.length })
    : `${format(labels.sentenceOf, { current: sentenceIndex + 1, total: lesson.sentences.length })} · ${format(labels.phraseOf, { current: phraseIndex + 1, total: sentence.phrases.length })}`;
  const atEnd = nextStep === undefined;
  const assistLevel = selected && selectedVisible ? session.assist[selected.word.id] : undefined;
  const readPanel = selected !== undefined && selectedVisible && assistLevel !== undefined;
  const listenPanel = selected !== undefined && !selectedVisible && session.peek?.wordId === selected.word.id;
  const panelOpen = readPanel || listenPanel;
  const selectedPosition = selected ? words.findIndex(item => item.word.id === selected.word.id) + 1 : 0;
  const articulatingPosition = articulatingId ? words.findIndex(item => item.word.id === articulatingId) + 1 : 0;
  const beatCount = articulation?.beats ?? 0;
  if (atEnd && completed) reachedEnd.current = true;
  const sentenceTargets = words.filter(item => targets.has(item.word.id));
  const targetIds = useMemo(() => new Set(sentenceTargets.map(item => item.word.id)), [sentenceTargets.map(item => item.word.id).join(" ")]);
  const pendingCheck = stage === "read" && !panelOpen
    ? sentenceTargets.find(item => visibleIds.has(item.phraseId) && !checked[(targets.get(item.word.id) as PlannedTarget).id])
    : undefined;
  const practised = Object.keys(checked).length;

  // The lesson counts as started once the learner plays, reads or moves in it (opening it is not starting it), and as
  // completed when its last unit has been heard to its end. Both are kept when it is replayed.
  const initialStep = useRef(step);
  const startMarked = useRef(false);
  const activity = playback.status === "playing" || playback.status === "articulating" || step !== initialStep.current || stage === "read";
  useEffect(() => {
    if (!activity || startMarked.current) return;
    startMarked.current = true;
    void update("kv", positionKey, previous => {
      const value = previous as LessonPosition | undefined;
      return value?.startedAt ? value : { step, mode, total: stepCount(lesson), ...value, startedAt: new Date().toISOString() };
    });
  }, [activity, positionKey, lesson, step, mode]);
  const finished = atEnd && completed;
  useEffect(() => {
    if (!finished) return;
    void update("kv", positionKey, previous => {
      const value = previous as LessonPosition | undefined;
      if (value?.completedAt) return value;
      const at = new Date().toISOString();
      return { step, mode, total: stepCount(lesson), ...value, startedAt: value?.startedAt ?? at, completedAt: at };
    });
  }, [finished, positionKey, lesson, step, mode]);

  return (
    <div className="player" data-stage={stage} data-panel={panelOpen || undefined}>
      <header className="topbar player-top">
        <button type="button" className="icon-button" aria-label={labels.back} onClick={goBack}><ChevronLeft aria-hidden /></button>
        <div className="topbar-title">
          <h1 lang={lesson.supportLanguage} dir="auto">{lesson.title}</h1>
          <p>{subtitle}</p>
        </div>
        <button type="button" className="icon-button" aria-label={labels.display} onClick={() => setSheetOpen(true)}><SlidersHorizontal aria-hidden /></button>
      </header>

      <div className="progress-wrap">
        <div className="progress" aria-hidden="true">
          {lesson.sentences.map((item, index) => {
            const fill = index < sentenceIndex ? 1 : index > sentenceIndex ? 0 : mode === "sentence" ? 1 : (phraseIndex + 1) / item.phrases.length;
            return <span key={item.id}><i style={{ width: `${fill * 100}%` }} /></span>;
          })}
        </div>
        <StageCycle step={cycle} labels={labels} onStage={chooseCycleStage} />
      </div>

      <main className="stage-area">
        <div className="stage-center" ref={stageRef} onClick={() => dispatch({ type: "clearSelection" })}>
          {imageWanted && image && "asset" in image && (
            <figure className="sentence-image" data-disclosure={image.asset.disclosure}>
              <img src={image.url} alt={image.asset.alt} width={image.asset.width} height={image.asset.height} />
              <figcaption>{image.asset.disclosure === "mock" ? labels.disclosureMock : labels.disclosureIllustrative}</figcaption>
              <button type="button" className="icon-button" aria-label={labels.hideImage} onClick={() => {
                setImageHidden(current => new Set([...current, sentence.id]));
                setImageForced(current => new Set([...current].filter(id => id !== sentence.id)));
              }}><EyeOff aria-hidden /></button>
            </figure>
          )}
          {/* Who speaks, for the written view only: hidden while listening, never spoken. */}
          {sentence.speaker && stage === "read" && <p className="speaker" lang="ja">{sentence.speaker}</p>}
          <JapaneseText
            phrases={sentence.phrases}
            unitPhraseIds={unitIds}
            visiblePhraseIds={visibleIds}
            assist={session.assist}
            selectedId={session.selectedWordId}
            guide={prefs.readingGuide}
            spoken={spoken}
            articulatingId={articulatingId}
            peek={session.peek?.written ? { wordId: session.peek.wordId, reading: session.peek.reading } : undefined}
            veil={prefs.veil}
            onWord={onWord}
            wordLabel={wordLabel}
            hiddenLabel={format(labels.hiddenSentence, { count: words.length })}
            targetIds={targetIds}
          />
          <div className="beats-slot" data-purpose={articulation?.purpose}>
            {beatCount > 0 && (
              <Beats count={beatCount} active={activeBeats ?? []} label={format(articulation?.purpose === "spell" ? labels.spellingWord : labels.articulatingWord, { current: articulatingPosition, total: words.length })} />
            )}
          </div>
          {stage === "read" && session.translationShown && (
            <p className="translation" lang={lesson.supportLanguage} dir="auto">{mode === "phrase" ? sentence.phrases[phraseIndex].translation : sentence.translation}</p>
          )}
        </div>
        {pendingCheck && (
          <LessonCheck
            key={pendingCheck.word.id}
            word={pendingCheck.word}
            labels={labels}
            onAnswer={answer => answerCheck(pendingCheck.word, targets.get(pendingCheck.word.id) as PlannedTarget, answer)}
          />
        )}
        {reviewOffer === "open" && (
          <div className="review-moment" role="status">
            <span>{format(labels.reviewMoment, { count: Math.min(3, reviewCount) })}</span>
            <button type="button" className="chip" onClick={() => {
              setReviewOffer("declined");
              controller.stop();
              navigate({ name: "review", mode: "quick" });
            }}>{labels.reviewNow}</button>
            <button type="button" className="chip" onClick={() => setReviewOffer("declined")}>{labels.notNow}</button>
          </div>
        )}
        {isReview && atEnd && completed && !stay && (
          <ReviewComplete
            labels={labels}
            count={practised}
            onStay={() => setStay(true)}
            onDone={() => {
              void put("kv", `review-done:${lesson.id}`, true);
              applyLevel();
              trainAfterReview(startingLevel(getPrefs().level, getPrefs().register));
              controller.stop();
              navigate({ name: "review" }, { replace: true });
            }}
          />
        )}
        {lesson.origin && finished && (
          <div className="lesson-end">
            <button type="button" className="chip" onClick={() => {
              controller.stop();
              // Back through history restores Discover exactly as it was; from elsewhere, Discover replaces the lesson
              // on the tab the lesson came from.
              if (wasOpenedFromDiscover(lesson.id)) goBackOr({ name: "discover" });
              else {
                setPrefs({ discoverTab: lesson.origin?.kind === "story" ? "stories" : "news" });
                navigate({ name: "discover" }, { replace: true });
              }
            }}><ChevronLeft aria-hidden />{lesson.origin.kind === "story" ? labels.backToStories : labels.backToNews}</button>
          </div>
        )}
        {!isReview && atEnd && completed && (lesson.levelChoice === "adaptive" || lesson.source === "story") && !levelDone && (
          <LevelFeedback labels={labels} onRate={rating => {
            setLevelDone(true);
            applyLevel(rating);
          }} />
        )}
        {!prefs.learnedWordGestures && !panelOpen && !session.translationShown && !pendingCheck && !finished && (
          <p className="gesture-hint">{labels.wordGestures}</p>
        )}
      </main>

      <aside className="assist" data-open={panelOpen || undefined}>
        {readPanel && selected && assistLevel !== undefined
          ? (
            <WordPanel
              key={selected.word.id}
              word={selected.word}
              level={assistLevel}
              labels={labels}
              languageName={support}
              onRevealMeaning={() => revealMeaning(selected.word)}
              onSpell={voice ? () => playWord(selected.word, "spell") : undefined}
              onAnalyze={kanjiIn(selected.word.text).length > 0 ? () => setKanjiWord(selected.word) : undefined}
              onClose={() => dispatch({ type: "clearSelection" })}
            />
          )
          : listenPanel && selected
          ? (
            <ListenWordPanel
              key={selected.word.id}
              word={selected.word}
              position={selectedPosition}
              total={words.length}
              peek={session.peek}
              labels={labels}
              languageName={support}
              onAid={aid => peek(selected.word, aid)}
              onSpell={voice ? () => playWord(selected.word, "spell") : undefined}
              onAnalyze={kanjiIn(selected.word.text).length > 0 ? () => setKanjiWord(selected.word) : undefined}
              onClose={() => dispatch({ type: "clearSelection" })}
            />
          )
          : <AssistGuide listening={stage === "listen"} labels={labels} languageName={support} />}
      </aside>

      <footer className="controls">
        <div className="stage-actions">
          {imageRequest && assigned && !imageWithheld && !imageWanted && (
            <button type="button" className="chip" onClick={() => {
              setImageHidden(current => new Set([...current].filter(id => id !== sentence.id)));
              setImageForced(current => new Set([...current, sentence.id]));
            }}><ImageIcon aria-hidden />{labels.showImage}</button>
          )}
          {stage === "read" && (
            <>
              <button type="button" className="chip" aria-pressed={session.translationShown} onClick={() => {
                // The translation and a word's explanation share the space below the sentence: showing one closes the other.
                if (!sessionRef.current.translationShown) dispatch({ type: "clearSelection" });
                dispatch({ type: "translation" });
              }}><Languages aria-hidden />{labels.translation}</button>
              <button type="button" className="chip icon-only" aria-label={labels.speakTranslation} disabled={!voice} onClick={() => act("translation")}><Volume2 aria-hidden /></button>
            </>
          )}
        </div>
        <p className="status-line" role="status" data-tone={notice || status?.tone === "error" ? "error" : undefined}>
          {prefs.playCount !== 1 && (
            <span className="repeat-indicator" data-waiting={playback.status === "waiting"} aria-label={labels.playCount}>
              {playback.status === "waiting" || playback.status === "playing" ? `${playback.iteration} / ` : ""}
              {prefs.playCount || "∞"} ×
            </span>
          )}
          {notice ?? status?.text ?? (atEnd && completed ? labels.endOfLesson : "")}
        </p>
        <div className="unit-actions">
          <button type="button" className="chip" disabled={!voice} onClick={() => act("very-slow")}><AudioLines aria-hidden />{labels.verySlow}</button>
          {mode === "phrase"
            ? <button type="button" className="chip" disabled={!voice} onClick={() => act("sentence")}><TextQuote aria-hidden />{labels.wholeSentence}</button>
            : <button type="button" className="chip" disabled={!voice} onClick={() => act("natural")}><Wind aria-hidden />{labels.naturalSpeed}</button>}
        </div>
        <div className="transport">
          <TransportButton label={labels.previous} icon={<SkipBack aria-hidden />} disabled={previousStep === undefined || !voice} onPress={() => act("previous")} />
          <TransportButton main label={mainLabel} icon={mainIcon} disabled={!voice} loading={showLoading} onPress={toggleMain} />
          <TransportButton label={labels.next} icon={<SkipForward aria-hidden />} disabled={atEnd || !voice} onPress={() => act("next")} invite={cycle === 3 && !atEnd} />
        </div>
      </footer>

      {sheetOpen && (
        <DisplaySheet labels={labels} prefs={prefs} onClose={() => setSheetOpen(false)}>
          {(lesson.practice || lesson.source === "story") && (
            <p className="hint">{lesson.practice ? `${labels.practice} · ${labels.fiction}` : labels.fiction}</p>
          )}
          <ImageSettings labels={labels} prefs={prefs} lesson={lesson} plan={plan} available={!!catalog?.visuals} online={online} onPlan={setPlan} />
          {lesson.sources.length > 0 && <SourceList lesson={lesson} labels={labels} />}
        </DisplaySheet>
      )}
      {kanjiWord && (
        <Sheet title={format(labels.kanjiIn, { word: kanjiWord.text })} onClose={() => setKanjiWord(null)} closeLabel={labels.close}>
          <KanjiPanel text={kanjiWord.text} word={kanjiWord} lexemeId={lexemeIdentity(kanjiWord).id} lexemes={learner?.lexemes ?? []} labels={labels} />
        </Sheet>
      )}
    </div>
  );
}

function TransportButton({ label, icon, onPress, disabled, main, loading, invite }: {
  label: string;
  icon: React.ReactNode;
  onPress: (tapAt: number) => void;
  disabled?: boolean;
  main?: boolean;
  loading?: boolean;
  /** A quiet suggestion that this is the natural next step. */
  invite?: boolean;
}) {
  // Acting on pointerdown removes the click delay and is what makes repeated presses feel immediate. Keyboard and
  // assistive-technology activation arrive as a click without a preceding pointerdown and are handled there.
  const fromPointer = useRef(false);
  return (
    <button
      type="button"
      className={`transport-button${main ? " main" : ""}`}
      disabled={disabled}
      data-loading={loading || undefined}
      data-invite={invite || undefined}
      aria-label={label}
      onPointerDown={event => {
        if (event.button !== 0 || disabled) return;
        fromPointer.current = true;
        onPress(performance.now());
      }}
      onClick={() => {
        if (fromPointer.current) fromPointer.current = false;
        else onPress(performance.now());
      }}
    >
      <span className="disc">{icon}</span>
      <span className="label" aria-hidden="true">{label}</span>
    </button>
  );
}

function statusMessage({ labels, playback, prefs, mock, voice, timingKnown, showLoading }: {
  labels: Labels;
  playback: PlaybackState;
  prefs: Prefs;
  mock: boolean;
  voice: boolean;
  timingKnown: boolean | undefined;
  showLoading: boolean;
}): { text: string; tone?: "error" } | undefined {
  if (!voice) return { text: labels.noVoice, tone: "error" };
  if (playback.status === "error") return { text: playback.reason === "offline" ? labels.notDownloaded : `${labels.audioFailed} ${playback.message}`, tone: "error" };
  if (playback.status === "loading" && showLoading) return { text: labels.loadingAudio };
  if (prefs.highlight && (timingKnown === false || (playback.status === "playing" && playback.plan.kind === "japanese" && !playback.tokens))) {
    return { text: labels.timingUnavailable };
  }
  if (mock) return { text: labels.mockVoice };
  return undefined;
}

function ImageSettings({ labels, prefs, lesson, plan, available, online, onPlan }: { labels: Labels; prefs: Prefs; lesson: Lesson; plan: VisualPlan | undefined; available: boolean; online: boolean; onPlan: (plan: VisualPlan) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="sheet-section">
      <Switch label={labels.images} hint={labels.imagesHint} checked={prefs.images} onChange={images => setPrefs({ images })} />
      {prefs.images && !available && <p className="hint">{labels.imagesUnavailable}</p>}
      {prefs.images && available && (
        plan
          ? <p className="hint">{format(labels.imagesPrepared, { count: plan.sentences.filter(item => item.helpful).length, total: lesson.sentences.length })}</p>
          : (
            <button type="button" className="button quiet" disabled={busy || !online} onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                onPlan(await preparePlan(lesson));
              } catch (failure) {
                setError(failure instanceof Error ? failure.message : String(failure));
              } finally {
                setBusy(false);
              }
            }}>{busy ? labels.preparingImages : labels.prepareImages}</button>
          )
      )}
      {error && <p className="hint" role="alert">{error}</p>}
      {prefs.images && <Switch label={labels.imageExperiment} hint={labels.imageExperimentHint} checked={prefs.imageExperiment} onChange={imageExperiment => setPrefs({ imageExperiment })} />}
    </div>
  );
}

function DisplaySheet({ labels, prefs, onClose, children }: { labels: Labels; prefs: Prefs; onClose: () => void; children?: React.ReactNode }) {
  return (
    <Sheet title={labels.display} onClose={onClose} closeLabel={labels.close}>
      <div className="group"><RepetitionSettings /></div>
      <div className="sheet-section">
        <span className="field-label">{labels.readingGuide}</span>
        <Segmented
          label={labels.readingGuide}
          value={prefs.readingGuide}
          onChange={readingGuide => setPrefs({ readingGuide })}
          options={[{ value: "furigana", label: labels.furigana }, { value: "romaji", label: labels.romaji }]}
        />
        <p className="hint">{labels.readingGuideHint}</p>
      </div>
      <div className="sheet-section">
        <span className="field-label">{labels.veil}</span>
        <Segmented
          label={labels.veil}
          value={prefs.veil}
          onChange={veil => setPrefs({ veil })}
          options={[{ value: "silhouette", label: labels.silhouette }, { value: "blur", label: labels.blur }]}
        />
      </div>
      <div className="sheet-section">
        <Switch label={labels.highlightSpoken} hint={labels.highlightHint} checked={prefs.highlight} onChange={highlight => setPrefs({ highlight })} />
      </div>
      <div className="sheet-section">
        <span className="field-label">{labels.speed}</span>
        <Segmented
          label={labels.speed}
          value={prefs.speed}
          onChange={speed => setPrefs({ speed })}
          options={[{ value: "natural", label: labels.naturalSpeed }, { value: "slow", label: labels.slow }, { value: "very-slow", label: labels.verySlow }]}
        />
      </div>
      <div className="sheet-section">
        <span className="field-label">{labels.slowing}</span>
        <Segmented
          label={labels.slowing}
          value={prefs.slowing}
          onChange={slowing => setPrefs({ slowing })}
          options={[{ value: "generated", label: labels.generated }, { value: "rate", label: labels.rate }]}
        />
        <p className="hint">{labels.slowingHint}</p>
      </div>
      <div className="sheet-section">
        <span className="field-label">{labels.typeface}</span>
        <Segmented
          label={labels.typeface}
          value={prefs.typeface}
          onChange={typeface => setPrefs({ typeface })}
          options={[{ value: "gothic", label: `${labels.gothic} · 日本語` }, { value: "mincho", label: `${labels.mincho} · 日本語` }]}
        />
      </div>
      <div className="sheet-section">
        <Switch label={labels.autoplay} checked={prefs.autoplay} onChange={autoplay => setPrefs({ autoplay })} />
      </div>
      {children}
    </Sheet>
  );
}

/**
 * The reports a news lesson rests on, behind a deliberate disclosure: a publisher's headline often states the outcome
 * the lesson's own title leaves open. Links open outside the app; only web addresses are shown as links.
 */
function SourceList({ lesson, labels }: { lesson: Lesson; labels: Labels & { lang: string } }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="sheet-section sources">
      <span className="field-label">{labels.sources}</span>
      {!open
        ? (
          <>
            <p className="hint">{labels.sourcesSpoiler}</p>
            <button type="button" className="button quiet" onClick={() => setOpen(true)}>{labels.showSources}</button>
          </>
        )
        : (
          <ul className="source-list">
            {lesson.sources.map(source => (
              <li key={source.url}>
                {/^https?:\/\//u.test(source.url)
                  ? <a href={source.url} target="_blank" rel="noopener noreferrer nofollow">{source.title}</a>
                  : <span>{source.title}</span>}
                <span className="hint">{[source.publisher, source.published ? new Intl.DateTimeFormat(dateLocale(labels.lang), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${source.published}T00:00:00Z`)) : labels.dateUnknown].join(" · ")}</span>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

/** The words a Japanese recording speaks: the phrase cut from it, or all its phrases, from a resume point if any. */
function wordsOfPlan(plan: AudioPlan): Word[] {
  if (plan.kind !== "japanese" || !plan.phrases) return [];
  const phrases = plan.cut !== null ? [plan.phrases[plan.cut]].filter(Boolean) : plan.phrases;
  const words = phrases.flatMap(phrase => phrase.tokens.filter((token): token is Word => token.kind === "word"));
  const from = plan.startAtToken ? words.findIndex(word => word.id === plan.startAtToken) : 0;
  return words.slice(Math.max(0, from));
}
