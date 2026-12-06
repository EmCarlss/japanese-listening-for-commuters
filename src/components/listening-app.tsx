import "@/index.css";

import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Snail,
  Volume2,
  X,
} from "lucide-react";
import { Fragment, type ReactNode, useRef, useState } from "react";
import {
  useDisplayMode,
  useOpenExternal,
  useSendFollowUpMessage,
  useToolInfo,
  useUser,
  useViewport,
} from "skybridge/web";
import { format, interfaceLanguage, labels } from "@/labels.js";
import { defaultSupportLanguage, languageName, supportLanguageOptions } from "@/languages.js";
import {
  adjacentStep,
  completedSentenceIndex,
  type Lesson,
  type ListeningMode,
  listeningModes,
  locate,
  phraseRomaji,
  type Segment,
  type Sentence,
  sentenceRomaji,
  stepCount,
  type Token,
  wordReading,
} from "@/lesson/model.js";
import { type PlaybackAction, playbackFor, playbackRequest, type RequestFormat, requestFormats } from "@/lesson/playback.js";
import {
  contentSources,
  generationRequest,
  type LessonSettings,
  localDate,
  sentenceCounts,
  topicMaxLength,
} from "@/lesson/request.js";

type ToolInfo = {
  input: { settings?: Partial<LessonSettings>; lesson?: { sentences?: readonly unknown[] } };
  output:
    | { status: "setup" }
    | { status: "ready"; title: string; sentenceCount: number; supportLanguage: string }
    | { status: "invalid"; issues: string[] };
  responseMetadata: { lesson?: Lesson };
};

type Frame = {
  theme: string;
  displayMode: string;
  expanded: boolean;
  insets: { top: number; bottom: number };
  displayModeFailed: boolean;
  toggleDisplayMode: () => void;
};

type RequestLesson = (settings: LessonSettings) => Promise<void>;

function isLesson(value: unknown): value is Lesson {
  const sentences = (value as Lesson | undefined)?.sentences;
  return Array.isArray(sentences) && sentences.length > 0 &&
    sentences.every(sentence => Array.isArray(sentence?.phrases) && sentence.phrases.length > 0);
}

/** The settings of an earlier request, when they are complete enough to request the lesson again. */
function completeSettings(settings: Partial<LessonSettings> | undefined): LessonSettings | undefined {
  if (!settings) return undefined;
  const { source, topic, sentenceCount, supportLanguage, date } = settings;
  if (!source || !contentSources.includes(source) || typeof supportLanguage !== "string") return undefined;
  if (!Number.isInteger(sentenceCount) || sentenceCount === undefined) return undefined;
  if (sentenceCount < sentenceCounts.min || sentenceCount > sentenceCounts.max) return undefined;
  if (source === "topic" && !topic?.trim()) return undefined;
  return { source, topic, sentenceCount, supportLanguage, date: date ?? "" };
}

function useLessonRequest(requestLesson: RequestLesson) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  async function send(settings: LessonSettings) {
    setState("sending");
    try {
      await requestLesson(settings);
      setState("sent");
    } catch {
      setState("failed");
    }
  }
  return { state, send };
}

function FrameView({ frame, language, title, titleLanguage, subtitle, actions, hidden, children }: {
  frame: Frame;
  language: string;
  title: string;
  titleLanguage?: string;
  subtitle?: string;
  actions?: ReactNode;
  hidden?: boolean;
  children: ReactNode;
}) {
  const label = labels[language];
  return (
    <main
      className="lesson"
      hidden={hidden}
      data-theme={frame.theme}
      data-mode={frame.displayMode}
      lang={language}
      style={frame.expanded
        ? { paddingBlockEnd: frame.insets.bottom + 16, paddingBlockStart: frame.insets.top + 12 }
        : undefined}
    >
      <header className="lesson-header">
        <div className="heading">
          <h1 lang={titleLanguage} dir="auto">{title}</h1>
          {subtitle && <p className="progress-text">{subtitle}</p>}
        </div>
        <div className="header-actions">
          {actions}
          <button
            type="button"
            className="icon-button"
            aria-label={frame.expanded ? label.inline : label.fullscreen}
            title={frame.expanded ? label.inline : label.fullscreen}
            onClick={frame.toggleDisplayMode}
          >
            {frame.expanded ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
          </button>
        </div>
      </header>
      {frame.displayModeFailed && <p className="status" role="status">{label.displayModeFailed}</p>}
      {children}
    </main>
  );
}

function Reading({ segments, furigana }: { segments: readonly Segment[]; furigana: boolean }) {
  return segments.map(([text, reading], index) =>
    furigana && reading
      ? <ruby key={index}>{text}<rt>{reading}</rt></ruby>
      : <Fragment key={index}>{text}</Fragment>);
}

function SentenceReading({ sentence, furigana }: { sentence: Sentence; furigana: boolean }) {
  return sentence.phrases.flatMap(phrase => phrase.tokens).map(token =>
    token.kind === "word"
      ? <Reading key={token.id} segments={token.segments} furigana={furigana} />
      : <Fragment key={token.id}>{token.text}</Fragment>);
}

function SetupScreen({ frame, locale, initial, requestLesson, onBack, hidden }: {
  frame: Frame;
  locale: string;
  initial?: Partial<LessonSettings>;
  requestLesson: RequestLesson;
  onBack?: () => void;
  hidden?: boolean;
}) {
  const [source, setSource] = useState(initial?.source ?? "week");
  const [topic, setTopic] = useState(initial?.topic ?? "");
  const [sentenceCount, setSentenceCount] = useState<number>(initial?.sentenceCount ?? sentenceCounts.default);
  // The ChatGPT locale can arrive after the first render, so an unchosen language follows it.
  const [chosenLanguage, setSupportLanguage] = useState(initial?.supportLanguage);
  const supportLanguage = chosenLanguage ?? defaultSupportLanguage(locale);
  const { state, send } = useLessonRequest(requestLesson);
  const language = interfaceLanguage(supportLanguage, locale);
  const label = labels[language];
  const collator = new Intl.Collator(language);
  const options = supportLanguageOptions(locale, supportLanguage)
    .map(code => {
      const own = languageName(code);
      const local = languageName(code, language);
      return { code, name: own === local ? own : `${own} – ${local}`, sortKey: local };
    })
    .sort((a, b) => collator.compare(a.sortKey, b.sortKey));
  const ready = source !== "topic" || topic.trim().length > 0;
  // A plain button rather than form submission, which a sandbox without allow-forms blocks.
  const create = () => {
    if (ready && state !== "sending") void send({ source, topic, sentenceCount, supportLanguage, date: "" });
  };

  return (
    <FrameView
      frame={frame}
      language={language}
      title={label.newLesson}
      hidden={hidden}
      actions={onBack && (
        <button type="button" className="icon-button" aria-label={label.backToLesson} title={label.backToLesson} onClick={onBack}>
          <ArrowLeft aria-hidden />
        </button>
      )}
    >
      <div className="setup">
        <fieldset>
          <legend>{label.content}</legend>
          <div className="segmented choices">
            {contentSources.map(code => (
              <button key={code} type="button" aria-pressed={code === source} onClick={() => setSource(code)}>
                {label[code]}
              </button>
            ))}
          </div>
        </fieldset>
        {source === "topic" && (
          <input
            className="field"
            type="text"
            value={topic}
            maxLength={topicMaxLength}
            placeholder={label.topicPlaceholder}
            aria-label={label.topic}
            enterKeyHint="go"
            autoFocus
            onChange={event => setTopic(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) create();
            }}
          />
        )}
        <label className="row">
          <span>{label.sentences}</span>
          <select className="field" value={sentenceCount} onChange={event => setSentenceCount(Number(event.target.value))}>
            {Array.from({ length: sentenceCounts.max - sentenceCounts.min + 1 }, (_, index) => sentenceCounts.min + index)
              .map(count => <option key={count} value={count}>{count}</option>)}
          </select>
        </label>
        <label className="row">
          <span>{label.supportLanguage}</span>
          <select className="field" value={supportLanguage} onChange={event => setSupportLanguage(event.target.value)}>
            {options.map(option => <option key={option.code} value={option.code}>{option.name}</option>)}
          </select>
        </label>
        <button type="button" className="control primary create" disabled={!ready || state === "sending"} onClick={create}>
          {state === "sending" ? label.sending : state === "idle" ? label.create : label.createAgain}
        </button>
        {state === "sent" && <p className="status" role="status">{label.requestSent}</p>}
        {state === "failed" && <p className="status" role="status">{label.requestFailed}</p>}
      </div>
    </FrameView>
  );
}

function NoticeScreen({ frame, locale, settings, message, issues, progress, requestLesson, onNewLesson, hidden }: {
  frame: Frame;
  locale: string;
  settings?: Partial<LessonSettings>;
  message: "creating" | "invalid" | "missingLesson";
  issues?: readonly string[];
  progress?: { count: number; total: number };
  requestLesson: RequestLesson;
  onNewLesson?: () => void;
  hidden?: boolean;
}) {
  const language = interfaceLanguage(typeof settings?.supportLanguage === "string" ? settings.supportLanguage : locale, locale);
  const label = labels[language];
  const retry = completeSettings(settings);
  const { state, send } = useLessonRequest(requestLesson);
  return (
    <FrameView frame={frame} language={language} title={label.newLesson} hidden={hidden}>
      <section className="notice">
        <p>{label[message]}</p>
        {progress && progress.count > 0 && <p className="progress-text">{format(label.received, progress)}</p>}
        {issues && issues.length > 0 && (
          <ul className="issues" lang="en">
            {issues.map((issue, index) => <li key={index}>{issue}</li>)}
          </ul>
        )}
      </section>
      {onNewLesson && (
        <div className="actions">
          {retry && (
            <button type="button" className="control primary" disabled={state === "sending"} onClick={() => void send(retry)}>
              {state === "sending" ? label.sending : label.createAgain}
            </button>
          )}
          <button type="button" className="control" onClick={onNewLesson}>{label.newLesson}</button>
        </div>
      )}
      {state === "sent" && <p className="status" role="status">{label.requestSent}</p>}
      {state === "failed" && <p className="status" role="status">{label.requestFailed}</p>}
    </FrameView>
  );
}

function LessonScreen({ frame, locale, lesson, onNewLesson, hidden }: {
  frame: Frame;
  locale: string;
  lesson: Lesson;
  onNewLesson: () => void;
  hidden?: boolean;
}) {
  const sendFollowUpMessage = useSendFollowUpMessage();
  const openExternal = useOpenExternal();
  // One lesson position, the phrase step, serves both listening modes.
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<ListeningMode>("phrase");
  const [started, setStarted] = useState(false);
  const [shown, setShown] = useState({ translation: false, furigana: true, romaji: false });
  const [wordId, setWordId] = useState<string>();
  const [requestFormat, setRequestFormat] = useState<RequestFormat>("commands");
  const [speechFailed, setSpeechFailed] = useState(false);
  const latestSpeech = useRef(0);

  const language = interfaceLanguage(lesson.supportLanguage, locale);
  const label = labels[language];
  const support = lesson.supportLanguage;
  const { sentenceIndex, phraseIndex, sentence, phrase } = locate(lesson, step);
  const sentenceMode = mode === "sentence";
  const tokens: readonly Token[] = sentenceMode ? sentence.phrases.flatMap(item => item.tokens) : phrase.tokens;
  const previousStep = adjacentStep(lesson, step, mode, -1);
  const nextStep = adjacentStep(lesson, step, mode, 1);
  const completed = sentenceMode ? undefined : completedSentenceIndex(lesson, step);
  const completedSentence = completed === undefined ? undefined : lesson.sentences[completed];
  const word = tokens.find(token => token.kind === "word" && token.id === wordId);
  const progress = sentenceMode
    ? (sentenceIndex + 1) / lesson.sentences.length
    : (step + 1) / stepCount(lesson);

  function play(target: number, action: PlaybackAction) {
    if (target !== step) {
      setStep(target);
      setWordId(undefined);
    }
    // A translation request is not playback of the lesson, so Start stays until the Japanese has been played.
    if (action !== "translation") setStarted(true);
    const request = ++latestSpeech.current;
    setSpeechFailed(false);
    // Content blocks use the MCP Apps ui/message request in every host, including ChatGPT.
    sendFollowUpMessage(playbackRequest(playbackFor(lesson, target, mode, action), requestFormat)).catch(() => {
      if (request === latestSpeech.current) setSpeechFailed(true);
    });
  }

  // Changing the mode changes only the displayed unit. It keeps the position and reading aids and speaks nothing,
  // but hides a revealed translation, so that the learner first interprets the new unit.
  function changeMode(next: ListeningMode) {
    if (next === mode) return;
    setMode(next);
    setWordId(undefined);
    setShown(current => ({ ...current, translation: false }));
  }

  return (
    <FrameView
      frame={frame}
      language={language}
      title={lesson.title}
      titleLanguage={support}
      subtitle={sentenceMode
        ? `${label.sentence} ${sentenceIndex + 1}/${lesson.sentences.length}`
        : `${label.sentence} ${sentenceIndex + 1}/${lesson.sentences.length} · ${label.phrase} ${phraseIndex + 1}/${sentence.phrases.length}`}
      hidden={hidden}
      actions={(
        <button type="button" className="icon-button" aria-label={label.newLesson} title={label.newLesson} onClick={onNewLesson}>
          <Plus aria-hidden />
        </button>
      )}
    >
      <div className="segmented modes" role="group" aria-label={label.listeningMode}>
        {listeningModes.map(code => (
          <button key={code} type="button" aria-pressed={code === mode} onClick={() => changeMode(code)}>
            {code === "phrase" ? label.phraseMode : label.sentenceMode}
          </button>
        ))}
      </div>

      <div className="progress-bar" aria-hidden="true">
        <span style={{ inlineSize: `${progress * 100}%` }} />
      </div>

      <section className="current">
        <p className="phrase" data-unit={mode} lang="ja" aria-live="polite">
          {tokens.map(token =>
            token.kind === "word"
              ? (
                <button
                  key={token.id}
                  type="button"
                  className="word"
                  aria-pressed={token.id === wordId}
                  onClick={() => setWordId(id => (id === token.id ? undefined : token.id))}
                >
                  <Reading segments={token.segments} furigana={shown.furigana} />
                </button>
              )
              : <span key={token.id}>{token.text}</span>)}
        </p>
        {shown.romaji && (
          <p className="romaji" lang="ja-Latn">{sentenceMode ? sentenceRomaji(sentence) : phraseRomaji(phrase)}</p>
        )}
        {shown.translation && (
          <p className="translation" lang={support} dir="auto">{sentenceMode ? sentence.translation : phrase.translation}</p>
        )}
        {word?.kind === "word" && (
          <div className="meaning">
            <p>
              <span lang="ja">{word.text}</span>
              {wordReading(word) !== word.text && <span lang="ja"> ({wordReading(word)})</span>}
              {" "}<span lang="ja-Latn" className="meaning-romaji">{word.romaji}</span>:{" "}
              <span lang={support} dir="auto">{word.meaning}</span>
            </p>
            <button type="button" className="icon-button" aria-label={label.close} onClick={() => setWordId(undefined)}>
              <X aria-hidden />
            </button>
          </div>
        )}
      </section>

      <div className="controls">
        <button
          type="button"
          className="control"
          disabled={previousStep === undefined}
          onClick={() => previousStep !== undefined && play(previousStep, "previous")}
        >
          <ChevronLeft aria-hidden />
          <span>{label.previous}</span>
        </button>
        {sentenceMode
          ? (
            <>
              <button type="button" className="control" onClick={() => play(step, "repeat")}>
                <Repeat aria-hidden />
                <span>{label.repeat}</span>
              </button>
              <button type="button" className="control" onClick={() => play(step, "repeat-very-slowly")}>
                <Snail aria-hidden />
                <span>{label.extraSlow}</span>
              </button>
            </>
          )
          : (
            <>
              <button type="button" className="control" onClick={() => play(step, "repeat")}>
                <Repeat1 aria-hidden />
                <span><span className="sr-only">{label.repeat} </span>{label.phrase}</span>
              </button>
              <button type="button" className="control" onClick={() => play(step, "repeat-sentence")}>
                <Repeat aria-hidden />
                <span><span className="sr-only">{label.repeat} </span>{label.sentence}</span>
              </button>
            </>
          )}
        {started
          ? (
            <button
              type="button"
              className="control primary"
              disabled={nextStep === undefined}
              onClick={() => nextStep !== undefined && play(nextStep, "next")}
            >
              <ChevronRight aria-hidden />
              <span>{label.next}</span>
            </button>
          )
          : (
            <button type="button" className="control primary" onClick={() => play(step, "start")}>
              <Play aria-hidden />
              <span>{label.start}</span>
            </button>
          )}
      </div>
      {speechFailed && <p className="status" role="status">{label.speechFailed}</p>}

      <div className="toggles">
        <button
          type="button"
          className="chip"
          aria-pressed={shown.translation}
          onClick={() => setShown(current => ({ ...current, translation: !current.translation }))}
        >
          {label.translation}
        </button>
        <button type="button" className="chip speak" onClick={() => play(step, "translation")}>
          <Volume2 aria-hidden />
          {label.readTranslation}
        </button>
        {(["furigana", "romaji"] as const).map(key => (
          <button
            key={key}
            type="button"
            className="chip"
            aria-pressed={shown[key]}
            onClick={() => setShown(current => ({ ...current, [key]: !current[key] }))}
          >
            {label[key]}
          </button>
        ))}
      </div>

      {completedSentence && (
        <section className="completed">
          <h2>{label.completedSentence}</h2>
          <p lang="ja"><SentenceReading sentence={completedSentence} furigana={shown.furigana} /></p>
          {shown.translation && <p className="translation" lang={support} dir="auto">{completedSentence.translation}</p>}
        </section>
      )}

      {lesson.sources.length > 0 && (
        <section className="sources">
          <h2>{label.sources}</h2>
          <ul>
            {lesson.sources.map(source => (
              <li key={source.url}>
                <button type="button" className="link" dir="auto" onClick={() => openExternal(source.url)}>
                  {source.title}
                </button>
                <span dir="auto">{source.publisher} · {source.published}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="evaluation" role="group" aria-label={label.speechRequests}>
        <span>{label.speechRequests}</span>
        <div className="segmented">
          {requestFormats.map(code => (
            <button key={code} type="button" aria-pressed={code === requestFormat} onClick={() => setRequestFormat(code)}>
              {label[code]}
            </button>
          ))}
        </div>
      </div>
    </FrameView>
  );
}

/**
 * The whole app, shared by both views. The setup view backs open_listening_lesson. The lesson view backs
 * show_listening_lesson and shows the generation status, the validation result or the lesson.
 */
export function ListeningApp({ view }: { view: "setup" | "lesson" }) {
  const { input, output, responseMetadata } = useToolInfo<ToolInfo>();
  const { locale, theme } = useUser();
  const { safeArea } = useViewport();
  const [displayMode, setDisplayMode] = useDisplayMode();
  const sendFollowUpMessage = useSendFollowUpMessage();
  const [setupOpen, setSetupOpen] = useState(false);
  const [displayModeFailed, setDisplayModeFailed] = useState(false);
  const expanded = displayMode !== "inline";

  async function changeDisplayMode(mode: "inline" | "fullscreen") {
    setDisplayModeFailed(false);
    try {
      await setDisplayMode(mode);
    } catch {
      setDisplayModeFailed(true);
    }
  }

  async function requestLesson(settings: LessonSettings) {
    // ChatGPT shows the new lesson as a new widget in the conversation, which a fullscreen view would cover.
    if (expanded) await changeDisplayMode("inline");
    await sendFollowUpMessage([{ type: "text", text: generationRequest({ ...settings, date: localDate(new Date()) }) }]);
  }

  const frame: Frame = {
    theme,
    displayMode,
    expanded,
    insets: safeArea.insets,
    displayModeFailed,
    toggleDisplayMode: () => void changeDisplayMode(expanded ? "inline" : "fullscreen"),
  };
  const common = { frame, locale, requestLesson };
  if (view === "setup") return <SetupScreen {...common} />;

  const delivered = output?.status === "ready" ? responseMetadata?.lesson : undefined;
  const lesson = isLesson(delivered) ? delivered : undefined;
  const setup = (initial?: Partial<LessonSettings>) => (
    <SetupScreen {...common} initial={initial} onBack={() => setSetupOpen(false)} />
  );

  if (lesson) {
    const initial = { source: lesson.source, sentenceCount: lesson.sentences.length, supportLanguage: lesson.supportLanguage };
    return (
      <>
        <LessonScreen frame={frame} locale={locale} lesson={lesson} hidden={setupOpen} onNewLesson={() => setSetupOpen(true)} />
        {setupOpen && setup({ ...initial, ...input?.settings })}
      </>
    );
  }
  if (setupOpen) return setup(input?.settings);
  if (output?.status === "invalid" || output?.status === "ready") {
    return (
      <NoticeScreen
        {...common}
        settings={input?.settings}
        message={output.status === "invalid" ? "invalid" : "missingLesson"}
        issues={output.status === "invalid" ? output.issues : undefined}
        onNewLesson={() => setSetupOpen(true)}
      />
    );
  }
  const total = input?.settings?.sentenceCount;
  const count = input?.lesson?.sentences?.length ?? 0;
  return (
    <NoticeScreen
      {...common}
      settings={input?.settings}
      message="creating"
      progress={typeof total === "number" ? { count: Math.min(count, total), total } : undefined}
    />
  );
}
