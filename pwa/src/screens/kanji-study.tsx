import { Check, ChevronLeft, ChevronRight, Grid2X2, Minus, Plus, SlidersHorizontal, Volume2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { defaultSupportLanguage } from "../../shared/languages.ts";
import { courseGloss, courseReadingPrompt, type CourseEntry, type CourseWord, type KanjiCourse } from "../../shared/learner/course.ts";
import {
  type StudyAction, type StudySession, type StudySnapshot, studyChoices, studyQueue, studyWord,
} from "../../shared/learner/kanji-study.ts";
import { answers } from "../../shared/learner/review.ts";
import { useApp, useVoice } from "../app/context.tsx";
import { persistentStorage } from "../app/db.ts";
import { dateLocale, format, useLabels } from "../app/i18n.ts";
import { learnerChanged } from "../app/learner.ts";
import { usePrefs } from "../app/prefs.ts";
import { goBackOr, navigate } from "../app/router.ts";
import { loadKanjiCourse } from "../kanji/course.ts";
import { applyStudy, readStudy } from "../kanji/study.ts";
import { Sheet, Stepper } from "../ui/controls.tsx";
import { KanjiPanel } from "../ui/kanji.tsx";
import "../styles/kanji-study.css";

type Loaded = { course: KanjiCourse; snapshot: StudySnapshot };

export function CourseLink() {
  const l = useLabels();
  const [info, setInfo] = useState<Loaded>();
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void Promise.all([loadKanjiCourse(), readStudy()]).then(([course, snapshot]) => {
        if (active) setInfo({ course, snapshot });
      }).catch(() => { /* The entry stays usable, with retry on the course screen. */ });
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => { active = false; clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, []);
  const session = info?.snapshot.state.session;
  const queue = info && studyQueue(info.course, info.snapshot.state, info.snapshot.cards, new Date());
  return (
    <button className="kc-entry" type="button" onClick={() => navigate({ name: "review", mode: "kanji" })}>
      <span lang="ja" aria-hidden="true">字</span>
      <span><strong>{session ? l.courseResume : l.courseStart}</strong>
        {session ? <small>{format(l.courseProgress, { step: session.index + 1, total: session.steps.length })}</small>
          : queue && <small>{format(l.courseCount, { due: queue.due.length, new: queue.fresh.length })}</small>}
      </span>
      <ChevronRight aria-hidden />
    </button>
  );
}

export function KanjiStudy() {
  const l = useLabels();
  const [data, setData] = useState<Loaded>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [panel, setPanel] = useState<"options" | "browse" | CourseEntry | null>(null);
  const locked = useRef(false);
  const leave = () => goBackOr({ name: "review" });

  useEffect(() => {
    let active = true;
    setError(false);
    void loadKanjiCourse().then(async course => {
      const initial = await readStudy();
      if (!active) return;
      const snapshot = initial.state.session ? initial : await applyStudy(course, initial.state, { type: "start", id: crypto.randomUUID() });
      if (active) setData({ course, snapshot });
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [retry]);

  async function act(action: StudyAction) {
    if (!data || locked.current) return;
    locked.current = true;
    setBusy(true);
    setError(false);
    try {
      const snapshot = await applyStudy(data.course, data.snapshot.state, action);
      if (action.type === "rate") learnerChanged();
      setData({ course: data.course, snapshot });
      if (action.type === "rate" && !snapshot.state.session) setDone(true);
      if (action.type === "start") setDone(false);
      if (action.type !== "limit") window.scrollTo(0, 0);
    } catch {
      setError(true);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const session = data?.snapshot.state.session;
  const entry = session && data ? studyWord(data.course, session.steps[session.index]).entry : undefined;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (session) return;
    const refresh = () => setNow(new Date());
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [session]);
  const queue = data && !session && studyQueue(data.course, data.snapshot.state, data.snapshot.cards, now);
  const canStart = queue && (queue.due.length > 0 || queue.fresh.length > 0);
  const practised = data && !session ? data.course.study.filter(e => data.snapshot.cards[e.char]) : [];
  const nextDue = data && practised.map(e => data.snapshot.cards[e.char].due).sort()[0];
  const reviewing = session && !session.steps[session.index].fresh;
  const progress = session && format(l.courseProgress, { step: session.index + 1, total: session.steps.length });
  return (
    <div className="screen kc-screen">
      <header className="topbar">
        <button type="button" className="icon-button" aria-label={l.back} onClick={leave}><ChevronLeft aria-hidden /></button>
        <div className="topbar-title"><h1>Kanji</h1>{progress && <p>{progress}</p>}</div>
        <button type="button" className="icon-button" disabled={!data} aria-label={l.courseOptions} onClick={() => setPanel("options")}><SlidersHorizontal aria-hidden /></button>
      </header>
      {session && <progress value={session.index + 1} max={session.steps.length} aria-label={progress || undefined} />}
      {!persistentStorage && <p className="notice">{l.courseTemporary}</p>}
      {error && <p role="alert" className="notice">{data ? l.courseWriteError : l.courseError}</p>}
      {!data ? (error ? <button className="button" onClick={() => setRetry(retry + 1)}>{l.retry}</button> : <p role="status">{l.kanjiLoading}</p>)
        : session && entry ? <Practice key={session.id + session.index} session={session} course={data.course} busy={busy} act={act} inspect={() => setPanel(entry)} />
        : <div className="kc-empty">
            <h2>{done ? l.courseComplete : l.nothingDue}</h2>
            <p>{format(l.courseTotal, { count: practised.length, total: data.course.study.length })}</p>
            {nextDue && !canStart && <p className="hint">{format(l.courseNext, {
              time: new Intl.DateTimeFormat(dateLocale(l.lang), { dateStyle: "medium", timeStyle: "short" }).format(new Date(nextDue)),
            })}</p>}
            {canStart &&
              <button className="button primary block" disabled={busy} onClick={() => act({ type: "start", id: crypto.randomUUID() })}>{l.courseStart}</button>}
            <button className="button block" onClick={() => setPanel("browse")}>{l.courseBrowse}</button>
            <button className="link-button" onClick={leave}>{l.done}</button>
          </div>}
      {data && <Credit course={data.course} />}
      {data && panel && <Sheet title={panel === "options" ? l.courseOptions : panel === "browse" ? l.coursePilot : panel.char}
        closeLabel={l.close} onClose={() => setPanel(null)}>
        {panel === "options" ? <>
          <div className="sheet-section row"><span className="row-label">{l.courseDaily}</span>
            <Stepper label={l.courseDaily} value={data.snapshot.state.limit} min={0} max={10}
              onChange={limit => act({ type: "limit", limit })} decrementLabel="−" incrementLabel="+"
              icons={{ minus: <Minus aria-hidden />, plus: <Plus aria-hidden /> }} />
          </div>
          {session && <p className="hint">{l.courseLimitHint}</p>}
          {!reviewing && <button className="button block kc-browse" onClick={() => setPanel("browse")}><Grid2X2 aria-hidden />{l.courseBrowse}</button>}
        </> : panel === "browse" ?
          <div className="kc-grid" lang="ja">{data.course.study.map(e =>
            <button type="button" key={e.char} onClick={() => setPanel(e)}>{e.char}</button>)}</div>
          : <>
            <button className="link-button" onClick={() => setPanel("browse")}>{l.courseBrowse}</button>
            {panel.examples.map(word => <div className="kc-example" key={word.lexemeId}>
              <p lang="ja">{word.form}　{word.reading}</p>
              <p lang="ja">{word.definition}</p><WordTools word={word} />
            </div>)}
            <KanjiPanel key={panel.char} text={panel.char} lexemes={[]} labels={l} />
          </>}
        <Credit course={data.course} />
      </Sheet>}
    </div>
  );
}

function Credit({ course }: { course: KanjiCourse }) {
  return <p className="kc-credit"><a href={course.source.projectUrl} target="_blank" rel="noreferrer">JMdict</a>
    {" · "}KANJIDIC2 / KRADFILE © EDRDG{" · "}<a href={course.source.licenceUrl} target="_blank" rel="noreferrer">CC BY-SA 4.0</a></p>;
}

function Practice({ course, session, act, busy, inspect }: {
  course: KanjiCourse; session: StudySession; act: (a: StudyAction) => void; busy: boolean; inspect: () => void;
}) {
  const l = useLabels();
  const step = session.steps[session.index];
  const { kind } = step;
  const { entry, word } = studyWord(course, step);
  const choices = studyChoices(course, session);
  const chosen = session.response === null ? null : choices[session.response];
  const visible = kind === "intro" || session.response !== null;
  const { prompt, reveal } = courseReadingPrompt(word);
  const title = { intro: l.courseIntro, reading: l.courseChooseSound, form: l.courseChooseForm, recall: l.courseRecall }[kind];
  const showKana = !visible && kind === "form";
  const text = showKana ? word.reading : prompt.text;
  return <section className="kc-practice">
    <h2>{title}</h2>
    <div className="kc-focus" aria-live="polite">
      <div className="kc-glyph" lang="ja" style={{ "--letters": Array.from(text).length } as React.CSSProperties}>{text}</div>
      {visible && <div className="kc-kana" lang="ja">{reveal.exampleReading}</div>}
      {kind === "recall" && !visible && !session.hint
        ? <button className="link-button" disabled={busy} onClick={() => act({ type: "hint" })}>{l.courseHint}</button>
        : <p className="kc-definition" lang="ja">{prompt.definition}</p>}
      {visible && <WordTools word={word} />}
      {kind === "intro" && <div className="kc-variants" lang="ja">
        {entry.examples.slice(1).map(w => <span key={w.lexemeId}>{w.form} <small>{w.reading}</small></span>)}
      </div>}
    </div>
    <div className="kc-actions">
      {choices.length > 0 && <>
        {chosen && <p role="status" className="kc-feedback">{chosen.lexemeId === word.lexemeId ? l.courseCorrect : l.courseSolution + " · " + word.form + "　" + word.reading}</p>}
        <div className="kc-choices">{choices.map((w, i) => {
          const right = !!chosen && word.lexemeId === w.lexemeId;
          const wrong = !!chosen && !right && session.response === i;
          return <button type="button" key={w.lexemeId} disabled={busy || !!chosen} data-result={right ? "right" : wrong ? "wrong" : undefined}
            onClick={() => act({ type: "pick", index: i })}>
            <span lang="ja">{kind === "form" ? w.form : w.reading}</span>
            {right ? <Check aria-hidden /> : wrong && <X aria-hidden />}
          </button>;
        })}</div>
      </>}
      {kind === "intro" && <button className="link-button" onClick={inspect}>{l.analyzeKanji} · {step.char}</button>}
      {kind === "recall" ? !visible ?
        <button disabled={busy} className="button primary block large" onClick={() => act({ type: "reveal" })}>{l.showAnswer}</button> :
        <>
          {(step.fresh || session.hint) && <p className="hint">{l.courseHelp}</p>}
          <div className="answer-buttons" role="group" aria-label={l.howWell}>
            {answers.map(answer => <button key={answer} className="answer-button" data-answer={answer} disabled={busy}
              onClick={() => act({ type: "rate", answer })}><strong>{l[`answer_${answer}`]}</strong></button>)}
          </div>
        </> : visible && <button className="button primary block large" disabled={busy} onClick={() => act({ type: "next" })}>{l.next}</button>}
    </div>
  </section>;
}

function WordTools({ word }: { word: CourseWord }) {
  const { controller } = useApp();
  const { voice, mock } = useVoice();
  const prefs = usePrefs();
  const l = useLabels();
  const [translate, setTranslate] = useState(false);
  const [problem, setProblem] = useState("");
  const lang = prefs.supportLanguage ?? defaultSupportLanguage(navigator.language);
  const gloss = courseGloss(word, lang);
  useEffect(() => () => controller.stop(), [controller]);
  async function listen() {
    if (!voice) return;
    setProblem("");
    await controller.play({ kind: "japanese", request: { language: "ja", text: word.reading, voice, speed: "natural", utterance: "word" },
      phrases: null, cut: null, fallback: null, rate: 1, speed: "natural" });
    const state = controller.state;
    if (state.status === "error") setProblem(state.reason === "offline" ? l.notDownloaded : l.audioFailed);
  }
  return <div className="kc-tools">
    {voice && <button className="icon-button" aria-label={l.playWord} onClick={listen}><Volume2 aria-hidden />{mock && <small>{l.mock}</small>}</button>}
    <button className="link-button" aria-expanded={translate} onClick={() => setTranslate(!translate)}>{l.translation}</button>
    {translate && <p lang={gloss ? lang : l.lang}>{gloss ?? l.courseNoGloss}</p>}
    {problem && <p role="alert">{problem}</p>}
  </div>;
}
