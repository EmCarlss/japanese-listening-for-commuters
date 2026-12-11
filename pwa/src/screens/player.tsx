import {
  ChevronLeft,
  Languages,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Snail,
  Square,
  TextQuote,
  Volume2,
  Wind,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { adjacentStep, type Lesson, locate, stepCount, unitTokens, type Word } from "../../shared/lesson/model.ts";
import type { PlaybackState } from "../audio/controller.ts";
import { usePlayback, useSpokenIndex } from "../audio/hooks.ts";
import { useApp, useVoice } from "../app/context.tsx";
import { get, put } from "../app/db.ts";
import { format, type Labels, useLabels } from "../app/i18n.ts";
import { getPrefs, type Prefs, setPrefs, usePrefs } from "../app/prefs.ts";
import { goBack } from "../app/router.ts";
import { type PlayerAction, planFor, prefetchRequests } from "../lesson/plan.ts";
import { initialSession, reduceSession, type SessionState } from "../lesson/session.ts";
import { Segmented, Sheet, Switch } from "../ui/controls.tsx";
import { JapaneseText, type SpokenState } from "../ui/japanese-text.tsx";

export function PlayerScreen({ id }: { id: string }) {
  const [lesson, setLesson] = useState<Lesson | null | undefined>(undefined);
  const [saved, setSaved] = useState<{ step?: number; mode?: string } | undefined>();
  const labels = useLabels();

  useEffect(() => {
    let active = true;
    void Promise.all([get("lessons", id), get("kv", `position:${id}`)]).then(([stored, position]) => {
      if (!active) return;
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

function Player({ lesson, saved }: { lesson: Lesson; saved?: { step?: number; mode?: string } }) {
  const labels = useLabels();
  const prefs = usePrefs();
  const { controller, library, online } = useApp();
  const { voice, model, mock } = useVoice();
  const [session, dispatch] = useReducer((state: SessionState, action: Parameters<typeof reduceSession>[2]) => reduceSession(lesson, state, action), undefined, () => initialSession(lesson, saved));
  const playback = usePlayback();
  const spokenIndex = useSpokenIndex(playback);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [completedUnit, setCompletedUnit] = useState<string>();
  const [showLoading, setShowLoading] = useState(false);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const { step, mode } = session;
  const { sentenceIndex, phraseIndex, sentence, phrase } = locate(lesson, step);
  const unitKey = `${mode}:${mode === "sentence" ? sentenceIndex : step}`;
  const tokens = unitTokens(lesson, step, mode);
  const phraseEnds = useMemo(() => new Set(sentence.phrases.map(item => item.tokens.at(-1)?.id).filter((id): id is string => id !== undefined)), [sentence]);
  const previousStep = adjacentStep(lesson, step, mode, -1);
  const nextStep = adjacentStep(lesson, step, mode, 1);
  const selectedWord = tokens.find((token): token is Word => token.kind === "word" && token.id === session.selectedWordId);
  const playing = playback.status === "playing" || playback.status === "loading";
  const japanesePlaying = playing && playback.plan.kind === "japanese";

  // Changing the reading aid clears the selected word.
  useEffect(() => {
    dispatch({ type: "clearSelection" });
  }, [prefs.readingAid]);

  // Stop audio when leaving the player.
  useEffect(() => () => controller.stop(), [controller]);

  // Remember the position for this lesson and for the library's Continue card.
  useEffect(() => {
    void put("kv", `position:${lesson.id}`, { step, mode, updatedAt: Date.now(), total: stepCount(lesson) });
    try {
      localStorage.setItem("jlc:last-lesson", lesson.id);
    } catch {
      // Not essential.
    }
  }, [lesson, step, mode]);

  // Load the current and upcoming recordings ahead of time.
  useEffect(() => {
    if (!voice || !online) return;
    library.prefetch(prefetchRequests({ lesson, step, mode, prefs, voice, model, sentencesAhead: prefs.prefetchSentences }));
  }, [lesson, step, mode, prefs.speed, prefs.slowing, prefs.phraseAudio, prefs.prefetchSentences, voice, model, online, library]);

  // Mark the unit as heard when its Japanese playback ends, so progressive text stays revealed.
  const lastPlaying = useRef<{ unit: string; kind: string } | null>(null);
  useEffect(() => {
    if (playback.status === "playing") lastPlaying.current = { unit: unitKey, kind: playback.plan.kind };
    if (playback.status === "idle" && lastPlaying.current?.kind === "japanese") setCompletedUnit(lastPlaying.current.unit);
  }, [playback, unitKey]);

  // Avoid flashing a loading indicator for audio that starts almost at once.
  useEffect(() => {
    if (playback.status !== "loading") {
      setShowLoading(false);
      return;
    }
    const timer = setTimeout(() => setShowLoading(true), 220);
    return () => clearTimeout(timer);
  }, [playback.status]);

  const act = useCallback((action: PlayerAction, tapAt = performance.now()) => {
    if (!voice) return;
    const current = sessionRef.current;
    let target = current.step;
    if (action === "next" || action === "previous") {
      const moved = adjacentStep(lesson, current.step, current.mode, action === "next" ? 1 : -1);
      if (moved === undefined) return;
      target = moved;
      // Presses can arrive faster than renders. Advancing the ref at once makes every press move exactly one step.
      sessionRef.current = { ...current, step: moved };
      dispatch({ type: "goto", step: moved });
      if (!getPrefs().autoplay) {
        controller.stop();
        return;
      }
    }
    const plan = planFor({ lesson, step: target, mode: current.mode, action, prefs: getPrefs(), voice, model });
    void controller.play(plan, tapAt);
  }, [lesson, voice, model, controller]);

  const toggleMain = useCallback((tapAt: number) => {
    if (controller.state.status === "playing" || controller.state.status === "loading") controller.stop();
    else act("play", tapAt);
  }, [act, controller]);

  // Hardware and lock-screen controls, where the platform provides them.
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session) return;
    session.metadata = new MediaMetadata({ title: lesson.title, artist: labels.appName, album: lesson.topic });
    const handlers: [MediaSessionAction, () => void][] = [
      ["play", () => act("play")],
      ["pause", () => controller.stop()],
      ["stop", () => controller.stop()],
      ["nexttrack", () => act("next")],
      ["previoustrack", () => act("previous")],
    ];
    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // Unsupported action.
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          session.setActionHandler(action, null);
        } catch {
          // Unsupported action.
        }
      }
    };
  }, [lesson, act, controller, labels.appName]);

  // Keyboard controls on desktop.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (sheetOpen || event.metaKey || event.ctrlKey || event.altKey) return;
      if ((event.target as HTMLElement | null)?.closest("input, select, textarea")) return;
      const keys: Record<string, () => void> = {
        " ": () => toggleMain(performance.now()),
        ArrowRight: () => act("next"),
        ArrowLeft: () => act("previous"),
        s: () => act("very-slow"),
        t: () => dispatch({ type: "translation" }),
      };
      const handler = keys[event.key];
      if (handler) {
        event.preventDefault();
        handler();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [act, toggleMain, sheetOpen]);

  const spoken = useMemo((): SpokenState | null => {
    if (prefs.textDisplay !== "progressive" && prefs.textDisplay !== "highlight") return null;
    const order = tokens.filter(token => token.kind === "word").map(token => token.id);
    if (playback.status === "playing" && playback.plan.kind === "japanese") {
      if (!playback.tokens) return null;
      return { order: playback.tokens.map(token => token.tokenId), active: spokenIndex };
    }
    if (prefs.textDisplay === "progressive") {
      if (completedUnit === unitKey) return { order, active: Number.POSITIVE_INFINITY };
      if (model && !model.alignment) return null;
      return { order, active: -1 };
    }
    return null;
  }, [prefs.textDisplay, tokens, playback, spokenIndex, completedUnit, unitKey, model]);

  const textHidden = prefs.textDisplay === "hidden" && !session.revealed;
  const status = statusMessage({ labels, playback, prefs, mock, voice: !!voice, timingKnown: model?.alignment, showLoading });
  const mainIcon = playing ? <Square className="stop" aria-hidden /> : completedUnit === unitKey ? <RotateCcw aria-hidden /> : <Play className="play" aria-hidden />;
  const mainLabel = playing ? labels.stop : completedUnit === unitKey ? labels.replay : labels.play;
  const subtitle = mode === "sentence"
    ? format(labels.sentenceOf, { current: sentenceIndex + 1, total: lesson.sentences.length })
    : `${format(labels.sentenceOf, { current: sentenceIndex + 1, total: lesson.sentences.length })} · ${phraseIndex + 1}/${sentence.phrases.length}`;
  const atEnd = nextStep === undefined;

  return (
    <div className="player">
      <header className="topbar">
        <button type="button" className="icon-button" aria-label={labels.back} onClick={goBack}><ChevronLeft aria-hidden /></button>
        <div className="topbar-title">
          <h1 lang={lesson.supportLanguage} dir="auto">{lesson.title}</h1>
          <p>{subtitle}</p>
        </div>
        <button type="button" className="icon-button" aria-label={labels.display} onClick={() => setSheetOpen(true)}><SlidersHorizontal aria-hidden /></button>
      </header>

      <div className="progress" aria-hidden="true">
        {lesson.sentences.map((item, index) => {
          const fill = index < sentenceIndex ? 1 : index > sentenceIndex ? 0 : mode === "sentence" ? 1 : (phraseIndex + 1) / item.phrases.length;
          return <span key={item.id}><i style={{ width: `${fill * 100}%` }} /></span>;
        })}
      </div>

      <main className="stage-area">
        <div className="stage-center" onClick={event => {
          if (event.target === event.currentTarget) dispatch({ type: "clearSelection" });
        }}>
          {textHidden
            ? (
              <button type="button" className="listen-only" data-playing={japanesePlaying} onClick={() => dispatch({ type: "reveal" })}>
                <span className="bars" aria-hidden="true">{Array.from({ length: 7 }, (_, index) => <i key={index} />)}</span>
                <strong>{labels.listenOnly}</strong>
                <span>{labels.tapToReveal}</span>
              </button>
            )
            : (
              <JapaneseText
                tokens={tokens}
                phraseEnds={phraseEnds}
                unit={mode}
                display={prefs.textDisplay === "hidden" ? "full" : prefs.textDisplay}
                aid={prefs.readingAid}
                selectedId={session.selectedWordId}
                onSelect={wordId => dispatch({ type: "select", wordId })}
                spoken={spoken}
                label={mode === "phrase" ? phrase.text : sentence.text}
              />
            )}
          {session.translationShown && (
            <p className="translation" lang={lesson.supportLanguage} dir="auto">{mode === "phrase" ? phrase.translation : sentence.translation}</p>
          )}
          {mode === "phrase" && sentence.phrases.length > 1 && (
            <div className="phrase-pips" aria-label={format(labels.phraseOf, { current: phraseIndex + 1, total: sentence.phrases.length })}>
              {sentence.phrases.map((item, index) => <span key={item.id} data-current={index === phraseIndex} />)}
            </div>
          )}
        </div>
        <div className="stage-bottom">
          {selectedWord && (
            <div className="meaning-card" role="status">
              <div className="headword">
                <strong lang="ja">{selectedWord.text}</strong>
                <span lang="ja">{selectedWord.reading ?? ""}</span>
                <span lang="ja-Latn">{selectedWord.romaji}</span>
              </div>
              <p lang={lesson.supportLanguage} dir="auto">{selectedWord.meaning}</p>
              <button type="button" className="icon-button" aria-label={labels.close} onClick={() => dispatch({ type: "select", wordId: undefined })}><X aria-hidden /></button>
            </div>
          )}
          <p className="status-line" role="status" data-tone={status?.tone}>{status?.text ?? (atEnd && completedUnit === unitKey ? labels.endOfLesson : "")}</p>
        </div>
      </main>

      <footer className="controls">
        <div className="utility-row">
          <Segmented
            label={labels.phraseMode}
            value={mode}
            onChange={value => dispatch({ type: "mode", mode: value })}
            options={[{ value: "phrase", label: labels.phraseMode }, { value: "sentence", label: labels.sentenceMode }]}
          />
          <button type="button" className="pill-toggle" aria-pressed={session.translationShown} onClick={() => dispatch({ type: "translation" })}>
            <Languages aria-hidden />
            <span>{labels.translation}</span>
          </button>
          <button type="button" className="pill-toggle icon-only" aria-label={labels.speakTranslation} disabled={!voice} onClick={() => act("translation")}>
            <Volume2 aria-hidden />
          </button>
        </div>
        <div className="transport">
          <TransportButton label={labels.previous} icon={<SkipBack aria-hidden />} disabled={previousStep === undefined || !voice} onPress={() => act("previous")} />
          <TransportButton label={labels.verySlow} icon={<Snail aria-hidden />} disabled={!voice} onPress={tapAt => act("very-slow", tapAt)} />
          <TransportButton main label={mainLabel} icon={mainIcon} disabled={!voice} loading={showLoading} onPress={toggleMain} />
          {mode === "phrase"
            ? <TransportButton label={labels.wholeSentence} icon={<TextQuote aria-hidden />} disabled={!voice} onPress={tapAt => act("sentence", tapAt)} />
            : <TransportButton label={labels.naturalSpeed} icon={<Wind aria-hidden />} disabled={!voice} onPress={tapAt => act("natural", tapAt)} />}
          <TransportButton label={labels.next} icon={<SkipForward aria-hidden />} disabled={atEnd || !voice} onPress={() => act("next")} />
        </div>
      </footer>

      {sheetOpen && <DisplaySheet labels={labels} prefs={prefs} onClose={() => setSheetOpen(false)} />}
    </div>
  );
}

function TransportButton({ label, icon, onPress, disabled, main, loading }: {
  label: string;
  icon: React.ReactNode;
  onPress: (tapAt: number) => void;
  disabled?: boolean;
  main?: boolean;
  loading?: boolean;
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
  const wantsTiming = prefs.textDisplay === "progressive" || prefs.textDisplay === "highlight";
  if (wantsTiming && (timingKnown === false || (playback.status === "playing" && playback.plan.kind === "japanese" && !playback.tokens))) {
    return { text: labels.timingUnavailable };
  }
  if (mock) return { text: labels.mockVoice };
  return undefined;
}

function DisplaySheet({ labels, prefs, onClose }: { labels: Labels; prefs: Prefs; onClose: () => void }) {
  return (
    <Sheet title={labels.display} onClose={onClose} closeLabel={labels.close}>
      <div className="sheet-section">
        <span className="field-label">{labels.textDisplay}</span>
        <Segmented
          label={labels.textDisplay}
          value={prefs.textDisplay}
          onChange={textDisplay => setPrefs({ textDisplay })}
          options={[
            { value: "hidden", label: labels.hidden },
            { value: "progressive", label: labels.progressive },
            { value: "highlight", label: labels.highlight },
            { value: "full", label: labels.full },
          ]}
        />
        <p className="hint">{labels.textDisplayHint}</p>
      </div>
      <div className="sheet-section">
        <span className="field-label">{labels.readingAid}</span>
        <Segmented
          label={labels.readingAid}
          value={prefs.readingAid}
          onChange={readingAid => setPrefs({ readingAid })}
          options={[{ value: "none", label: labels.none }, { value: "furigana", label: labels.furigana }, { value: "romaji", label: labels.romaji }]}
        />
        <p className="hint">{labels.readingAidHint}</p>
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
    </Sheet>
  );
}
