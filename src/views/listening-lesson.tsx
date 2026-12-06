import "@/index.css";

import { ChevronLeft, ChevronRight, Maximize2, Minimize2, Repeat, Repeat1, X } from "lucide-react";
import { Fragment, useRef, useState } from "react";
import { useDisplayMode, useSendFollowUpMessage, useUser, useViewport } from "skybridge/web";
import { chooseLanguage, labels, languageName } from "@/labels.js";
import { geminids as lesson } from "@/lesson/geminids.js";
import {
  completedSentenceIndex,
  locate,
  phraseRomaji,
  phraseText,
  type Segment,
  type Sentence,
  sentenceText,
  speechRequest,
  stepCount,
  tokenText,
  wordReading,
} from "@/lesson/model.js";

const languages = lesson.supportLanguages.filter(code => code in labels);
const lastStep = stepCount(lesson) - 1;
const assistance = ["translation", "furigana", "romaji"] as const;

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

export default function ListeningLesson() {
  const { locale, theme } = useUser();
  const { safeArea } = useViewport();
  const [displayMode, setDisplayMode] = useDisplayMode();
  const sendFollowUpMessage = useSendFollowUpMessage();
  const [chosenLanguage, setChosenLanguage] = useState<string>();
  const [step, setStep] = useState(0);
  const [shown, setShown] = useState({ translation: false, furigana: true, romaji: false });
  const [wordId, setWordId] = useState<string>();
  const [speechFailed, setSpeechFailed] = useState(false);
  const [displayModeFailed, setDisplayModeFailed] = useState(false);
  const latestSpeech = useRef(0);

  const language = chosenLanguage ?? chooseLanguage(languages, locale);
  const label = labels[language];
  const { sentenceIndex, phraseIndex, sentence, phrase } = locate(lesson, step);
  const completed = completedSentenceIndex(lesson, step);
  const completedSentence = completed === undefined ? undefined : lesson.sentences[completed];
  const word = phrase.tokens.find(token => token.kind === "word" && token.id === wordId);
  const expanded = displayMode !== "inline";

  function speak(text: string) {
    const request = ++latestSpeech.current;
    setSpeechFailed(false);
    // Content blocks use the MCP Apps ui/message request in every host, including ChatGPT.
    sendFollowUpMessage(speechRequest(text)).catch(() => {
      if (request === latestSpeech.current) setSpeechFailed(true);
    });
  }

  function go(target: number) {
    setStep(target);
    setWordId(undefined);
    speak(phraseText(locate(lesson, target).phrase));
  }

  function changeDisplayMode(mode: "inline" | "fullscreen") {
    setDisplayModeFailed(false);
    setDisplayMode(mode).catch(() => setDisplayModeFailed(true));
  }

  return (
    <main
      className="lesson"
      data-theme={theme}
      data-mode={displayMode}
      lang={language}
      style={expanded ? { paddingBlockEnd: safeArea.insets.bottom + 16, paddingBlockStart: safeArea.insets.top + 12 } : undefined}
    >
      <header className="lesson-header">
        <p className="progress-text">
          {label.sentence} {sentenceIndex + 1}/{lesson.sentences.length} · {label.phrase} {phraseIndex + 1}/{sentence.phrases.length}
        </p>
        <div className="header-actions">
          {languages.length > 1 && (
            <div className="segmented" role="group" aria-label={label.supportLanguage}>
              {languages.map(code => (
                <button
                  key={code}
                  type="button"
                  lang={code}
                  title={languageName(code)}
                  aria-pressed={code === language}
                  onClick={() => setChosenLanguage(code)}
                >
                  {code.toUpperCase()}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label={expanded ? label.inline : label.fullscreen}
            title={expanded ? label.inline : label.fullscreen}
            onClick={() => changeDisplayMode(expanded ? "inline" : "fullscreen")}
          >
            {expanded ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
          </button>
        </div>
      </header>
      <div className="progress-bar" aria-hidden="true">
        <span style={{ inlineSize: `${((step + 1) / (lastStep + 1)) * 100}%` }} />
      </div>

      <section className="current">
        <p className="phrase" lang="ja" aria-live="polite">
          {phrase.tokens.map(token =>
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
        {shown.romaji && <p className="romaji" lang="ja-Latn">{phraseRomaji(phrase)}</p>}
        {shown.translation && <p className="translation">{phrase.translation[language]}</p>}
        {word?.kind === "word" && (
          <div className="meaning">
            <p>
              <span lang="ja">{tokenText(word)}</span>
              {wordReading(word) !== tokenText(word) && <span lang="ja"> ({wordReading(word)})</span>}
              {" "}<span lang="ja-Latn" className="meaning-romaji">{word.romaji}</span>: {word.meaning[language]}
            </p>
            <button type="button" className="icon-button" aria-label={label.close} onClick={() => setWordId(undefined)}>
              <X aria-hidden />
            </button>
          </div>
        )}
      </section>

      <div className="controls">
        <button type="button" className="control" disabled={step === 0} onClick={() => go(step - 1)}>
          <ChevronLeft aria-hidden />
          <span>{label.previous}</span>
        </button>
        <button type="button" className="control" onClick={() => speak(phraseText(phrase))}>
          <Repeat1 aria-hidden />
          <span><span className="sr-only">{label.repeat} </span>{label.phrase}</span>
        </button>
        <button type="button" className="control" onClick={() => speak(sentenceText(sentence))}>
          <Repeat aria-hidden />
          <span><span className="sr-only">{label.repeat} </span>{label.sentence}</span>
        </button>
        <button type="button" className="control primary" disabled={step === lastStep} onClick={() => go(step + 1)}>
          <ChevronRight aria-hidden />
          <span>{label.next}</span>
        </button>
      </div>
      {speechFailed && <p className="status" role="status">{label.speechFailed}</p>}
      {displayModeFailed && <p className="status" role="status">{label.displayModeFailed}</p>}

      <div className="toggles">
        {assistance.map(key => (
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
          {shown.translation && <p className="translation">{completedSentence.translation[language]}</p>}
        </section>
      )}
    </main>
  );
}
