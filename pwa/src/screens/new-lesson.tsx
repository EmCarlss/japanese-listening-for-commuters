import { ChevronDown, ChevronLeft, Minus, Plus, Sparkles, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { effectiveLevel } from "../../shared/learner/level.ts";
import { defaultSupportLanguage, languageName, supportLanguageOptions } from "../../shared/languages.ts";
import { type JlptLevel, jlptLevels, type LevelChoice } from "../../shared/lesson/levels.ts";
import { type ContentSource, contentSources, type LearnerLevel } from "../../shared/lesson/model.ts";
import { localDate, sentenceCounts, topicMaxLength } from "../../shared/lesson/settings.ts";
import { useApp } from "../app/context.tsx";
import { format, useLabels } from "../app/i18n.ts";
import { setPrefs, usePrefs } from "../app/prefs.ts";
import { goBack, navigate } from "../app/router.ts";
import { loadLevelState, startingLevel } from "../learner/estimator.ts";
import { lessonLevel } from "../learner/level-choice.ts";
import { createLesson, useCreation } from "../lesson/creation.ts";
import { Segmented, Stepper } from "../ui/controls.tsx";
import { sourceIcons } from "./library.tsx";

// A new lesson: what it is about and how hard its Japanese is. Length, support language and the level of the Japanese
// explanations are remembered and sit behind More options. Review material is created from Review, not here.

export function NewLessonScreen() {
  const labels = useLabels();
  const prefs = usePrefs();
  const { catalog, online } = useApp();
  const creation = useCreation();
  const [source, setSource] = useState<ContentSource>(prefs.lastSource === "practice" ? "topic" : prefs.lastSource);
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useState<LevelChoice>(prefs.level);
  const [adaptive, setAdaptive] = useState<JlptLevel | null>(null);
  const [more, setMore] = useState(false);
  const [sentenceCount, setSentenceCount] = useState(prefs.sentenceCount);
  const [learnerLevel, setLearnerLevel] = useState<LearnerLevel>(prefs.learnerLevel);
  const [supportLanguage, setSupportLanguage] = useState(prefs.supportLanguage ?? defaultSupportLanguage(navigator.language));

  useEffect(() => {
    void loadLevelState(startingLevel("adaptive", prefs.register)).then(state => setAdaptive(effectiveLevel(state)));
  }, [prefs.register]);

  const collator = new Intl.Collator(labels.lang);
  const languages = supportLanguageOptions(navigator.language, supportLanguage)
    .map(code => {
      const own = languageName(code);
      const local = languageName(code, labels.lang);
      return { code, name: own === local ? own : `${local} · ${own}`, sortKey: local };
    })
    .sort((a, b) => collator.compare(a.sortKey, b.sortKey));

  const ready = source !== "topic" || topic.trim().length > 0;
  const enabled = online && !!catalog?.ai.enabled && !!catalog.lessonGenerator && creation.status !== "running";
  const shownLevel = level === "adaptive" ? adaptive : level;
  const levelCaption = !shownLevel
    ? ""
    : level === "adaptive"
    ? format(labels.levelNow, { level: `${shownLevel.toUpperCase()}, ${labels[`levelName_${shownLevel}` as const].toLowerCase()}` })
    : labels[`levelName_${shownLevel}` as const];

  async function create() {
    if (!ready || !enabled) return;
    setPrefs({ sentenceCount, level, learnerLevel, supportLanguage, lastSource: source });
    const chosen = await lessonLevel({ level, register: prefs.register });
    createLesson({
      source,
      ...(source === "topic" && topic.trim() ? { topic: topic.trim() } : {}),
      sentenceCount,
      supportLanguage,
      ...chosen,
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
          </div>
        </div>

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
                if (event.key === "Enter" && !event.nativeEvent.isComposing) void create();
              }}
            />
          </div>
        )}

        <div>
          <span className="field-label">{labels.level}</span>
          <Segmented
            className="level-control"
            label={labels.level}
            value={level}
            onChange={setLevel}
            options={[{ value: "adaptive" as LevelChoice, label: labels.levelAuto }, ...jlptLevels.map(item => ({ value: item as LevelChoice, label: item.toUpperCase() }))]}
          />
          <p className="row-hint level-caption">{levelCaption}</p>
        </div>

        <div className="more-options">
          <button type="button" className="disclosure" aria-expanded={more} onClick={() => setMore(!more)}>
            {labels.moreOptions}
            <ChevronDown aria-hidden />
          </button>
          {more && (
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
          )}
        </div>

        {catalog && !catalog.ai.enabled && <p className="notice warning"><TriangleAlert aria-hidden />{catalog.ai.reason ?? labels.aiDisabled}</p>}
        {catalog?.lessonGenerator?.mock && <p className="notice"><TriangleAlert aria-hidden />{labels.mockGenerator}</p>}

        <div>
          <button type="button" className="button primary block large" disabled={!ready || !enabled} onClick={() => void create()}>
            <Sparkles aria-hidden />
            {creation.status === "running" ? labels.creating : labels.create}
          </button>
        </div>
      </div>
    </div>
  );
}
