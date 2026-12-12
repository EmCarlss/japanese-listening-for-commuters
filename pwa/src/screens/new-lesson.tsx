import { BookOpen, ChevronLeft, Minus, Plus, Repeat, Sparkles, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { selectTargets } from "../../shared/learner/targets.ts";
import { defaultSupportLanguage, languageName, supportLanguageOptions } from "../../shared/languages.ts";
import { type ContentSource, contentSources, type Register, type LearnerLevel } from "../../shared/lesson/model.ts";
import { localDate, type PracticeKind, practiceKinds, sentenceCounts, topicMaxLength } from "../../shared/lesson/settings.ts";
import { useApp } from "../app/context.tsx";
import { format, type Labels, useLabels } from "../app/i18n.ts";
import { useLearner } from "../app/learner.ts";
import { setPrefs, usePrefs } from "../app/prefs.ts";
import { goBack, navigate, useRoute } from "../app/router.ts";
import { createLesson, useCreation } from "../lesson/creation.ts";
import { Segmented, Stepper } from "../ui/controls.tsx";
import { sourceIcons } from "./library.tsx";

export function NewLessonScreen() {
  const labels = useLabels();
  const prefs = usePrefs();
  const { catalog, online } = useApp();
  const creation = useCreation();
  const route = useRoute();
  const [source, setSource] = useState<ContentSource>(route.name === "new" && route.practice ? "practice" : "topic");
  const [kind, setKind] = useState<PracticeKind>("story");
  const learner = useLearner();
  const targets = useMemo(() => (learner ? selectTargets(learner.senses, kind, new Date()) : []), [learner, kind]);
  const [topic, setTopic] = useState("");
  const [sentenceCount, setSentenceCount] = useState(prefs.sentenceCount);
  const [register, setRegister] = useState<Register>(prefs.register);
  const [learnerLevel, setLearnerLevel] = useState<LearnerLevel>(prefs.learnerLevel);
  const [supportLanguage, setSupportLanguage] = useState(prefs.supportLanguage ?? defaultSupportLanguage(navigator.language));

  const collator = new Intl.Collator(labels.lang);
  const languages = supportLanguageOptions(navigator.language, supportLanguage)
    .map(code => {
      const own = languageName(code);
      const local = languageName(code, labels.lang);
      return { code, name: own === local ? own : `${local} · ${own}`, sortKey: local };
    })
    .sort((a, b) => collator.compare(a.sortKey, b.sortKey));

  const ready = source === "practice" ? targets.length > 0 : source !== "topic" || topic.trim().length > 0;
  const enabled = online && !!catalog?.ai.enabled && !!catalog.lessonGenerator && creation.status !== "running";

  function create() {
    if (!ready || !enabled) return;
    setPrefs({ sentenceCount, register, learnerLevel, supportLanguage, lastSource: source });
    createLesson({
      source,
      ...((source === "topic" || source === "practice") && topic.trim() ? { topic: topic.trim() } : {}),
      ...(source === "practice" ? { practice: { kind, targets: targets.map(item => item.target) } } : {}),
      sentenceCount,
      supportLanguage,
      register,
      learnerLevel,
      date: localDate(new Date()),
    });
    navigate({ name: "library" }, { replace: true });
  }

  return (
    <div className="screen">
      <div className="topbar">
        <button type="button" className="icon-button" aria-label={labels.back} onClick={goBack}><ChevronLeft aria-hidden /></button>
        <div className="topbar-title"><h1>{labels.newLesson}</h1></div>
        <span />
      </div>

      <div className="form-stack">
        <div>
          <span className="field-label">{labels.content}</span>
          <div className="source-grid">
            {contentSources.map(code => (
              <button key={code} type="button" className="source-option" aria-pressed={code === source} onClick={() => setSource(code)}>
                {sourceIcons[code]}
                {labels[code]}
              </button>
            ))}
            <button type="button" className="source-option practice-option" aria-pressed={source === "practice"} onClick={() => setSource("practice")}>
              <Repeat aria-hidden />
              {labels.practice}
            </button>
          </div>
        </div>

        {source === "practice" && (
          <PracticeSection labels={labels} kind={kind} onKind={setKind} targets={targets.map(item => item.target)} topic={topic} onTopic={setTopic} />
        )}

        {source === "topic" && (
          <div>
            <label className="field-label" htmlFor="topic">{labels.topicLabel}</label>
            <input
              id="topic"
              className="field"
              type="text"
              value={topic}
              maxLength={topicMaxLength}
              placeholder={labels.topicPlaceholder}
              enterKeyHint="go"
              autoComplete="off"
              onChange={event => setTopic(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) create();
              }}
            />
          </div>
        )}

        <div className="group">
          <div className="row">
            <span className="row-label">{labels.length}</span>
            <Stepper
              value={sentenceCount}
              min={sentenceCounts.min}
              max={sentenceCounts.max}
              onChange={setSentenceCount}
              label={labels.length}
              decrementLabel="−"
              incrementLabel="+"
              icons={{ minus: <Minus aria-hidden />, plus: <Plus aria-hidden /> }}
            />
          </div>
          <label className="row stack">
            <span className="row-label">{labels.supportLanguage}</span>
            <select className="field" value={supportLanguage} onChange={event => setSupportLanguage(event.target.value)}>
              {languages.map(language => <option key={language.code} value={language.code}>{language.name}</option>)}
            </select>
          </label>
          <div className="row stack">
            <span className="row-label">{labels.register}</span>
            <Segmented
              label={labels.register}
              value={register}
              onChange={setRegister}
              options={[{ value: "natural", label: labels.natural }, { value: "gentler", label: labels.gentler }]}
            />
            <span className="row-hint">{register === "natural" ? labels.naturalHint : labels.gentlerHint}</span>
          </div>
          <div className="row stack">
            <span className="row-label">{labels.learnerLevel}</span>
            <Segmented
              label={labels.learnerLevel}
              value={learnerLevel}
              onChange={setLearnerLevel}
              options={[{ value: "beginner", label: labels.beginner }, { value: "intermediate", label: labels.intermediate }, { value: "advanced", label: labels.advanced }]}
            />
            <span className="row-hint">{labels.learnerLevelHint}</span>
          </div>
        </div>

        {catalog && !catalog.ai.enabled && <p className="notice warning"><TriangleAlert aria-hidden />{catalog.ai.reason ?? labels.aiDisabled}</p>}
        {catalog?.lessonGenerator?.mock && <p className="notice"><TriangleAlert aria-hidden />{labels.mockGenerator}</p>}

        <div>
          <button type="button" className="button primary block" disabled={!ready || !enabled} onClick={create}>
            <Sparkles aria-hidden />
            {creation.status === "running" ? labels.creating : source === "practice" ? labels.createPractice : labels.create}
          </button>
        </div>
      </div>
    </div>
  );
}

function PracticeSection({ labels, kind, onKind, targets, topic, onTopic }: {
  labels: Labels;
  kind: PracticeKind;
  onKind: (kind: PracticeKind) => void;
  targets: readonly { id: string; lemma: string; lemmaReading: string; gloss: string; reasons: readonly string[] }[];
  topic: string;
  onTopic: (topic: string) => void;
}) {
  const reason = (code: string) => {
    const label = (labels as Record<string, string>)[`reason_${code.split(":")[0]}`];
    return label ?? code;
  };
  return (
    <div className="practice-section">
      <p className="notice"><BookOpen aria-hidden />{labels.practiceHint}</p>
      <div className="practice-kinds" role="radiogroup" aria-label={labels.practiceTitle}>
        {practiceKinds.map(item => (
          <button key={item} type="button" role="radio" className="chip" aria-checked={item === kind} aria-pressed={item === kind} onClick={() => onKind(item)}>
            {labels[`practiceKind_${item}` as const]}
          </button>
        ))}
      </div>
      <div>
        <label className="field-label" htmlFor="practice-theme">{labels.practiceTheme}</label>
        <input id="practice-theme" className="field" type="text" value={topic} maxLength={topicMaxLength} placeholder={labels.practiceThemePlaceholder} autoComplete="off" onChange={event => onTopic(event.target.value)} />
      </div>
      <div className="card practice-targets">
        <span className="field-label">{format(labels.targetsTitle, { count: targets.length })}</span>
        {targets.length === 0
          ? <p className="hint">{labels.targetsEmpty}</p>
          : (
            <ul>
              {targets.map(target => (
                <li key={target.id}>
                  <span lang="ja" className="practice-target-word">{target.lemmaReading !== target.lemma ? <ruby>{target.lemma}<rt>{target.lemmaReading}</rt></ruby> : target.lemma}</span>
                  <span className="practice-target-gloss" dir="auto">{target.gloss}</span>
                  <span className="practice-target-reasons">{[...new Set(target.reasons.map(reason))].slice(0, 3).join(" · ")}</span>
                </li>
              ))}
            </ul>
          )}
        <p className="hint">{labels.targetsWhy}</p>
      </div>
    </div>
  );
}
