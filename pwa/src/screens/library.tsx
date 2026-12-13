import {
  AudioLines,
  BookOpen,
  CalendarDays,
  Check,
  FlaskConical,
  Mountain,
  Newspaper,
  PenLine,
  Play,
  Repeat,
  Trash2,
  TriangleAlert,
  WifiOff,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { languageName } from "../../shared/languages.ts";
import type { ContentSource, Lesson } from "../../shared/lesson/model.ts";
import { started } from "../../shared/catalog/state.ts";
import { useApp } from "../app/context.tsx";
import { all, get, put, removeAll } from "../app/db.ts";
import { format, type Labels, useLabels } from "../app/i18n.ts";
import { navigate } from "../app/router.ts";
import { dismissCreation, retryCreation, useCreation } from "../lesson/creation.ts";

type SavedLesson = Lesson & { savedAt: number };
type Position = { step: number; mode: string; updatedAt: number; total: number; startedAt?: string; completedAt?: string };

export const sourceIcons: Record<ContentSource, ReactNode> = {
  today: <Newspaper aria-hidden />,
  week: <CalendarDays aria-hidden />,
  japan: <Mountain aria-hidden />,
  science: <FlaskConical aria-hidden />,
  topic: <PenLine aria-hidden />,
  practice: <Repeat aria-hidden />,
  news: <Newspaper aria-hidden />,
  story: <BookOpen aria-hidden />,
};

export function sourceLabel(labels: Labels, source: ContentSource) {
  return labels[source];
}

export function LibraryScreen() {
  const labels = useLabels();
  const { online } = useApp();
  const creation = useCreation();
  const [lessons, setLessons] = useState<SavedLesson[] | null>(null);
  const [positions, setPositions] = useState<Record<string, Position>>({});
  const [confirming, setConfirming] = useState<string>();

  async function load() {
    const stored = (await all("lessons")).sort((a, b) => b.savedAt - a.savedAt);
    const entries = await Promise.all(stored.map(async lesson => [lesson.id, await get("kv", `position:${lesson.id}`)] as const));
    setPositions(Object.fromEntries(entries.filter(([, position]) => position)) as Record<string, Position>);
    setLessons(stored);
  }

  useEffect(() => {
    void load();
  }, [creation.status]);

  const lastId = (() => {
    try {
      return localStorage.getItem("jlc:last-lesson");
    } catch {
      return null;
    }
  })();
  const continued = lessons?.find(lesson => lesson.id === lastId && !positions[lesson.id]?.completedAt) ?? undefined;

  return (
    <div className="screen library">
      <header className="page-header">
        <h1 className="page-title">{labels.library}</h1>
        <div className="page-actions">
          <button type="button" className="button quiet small" disabled={creation.status === "running"} onClick={() => navigate({ name: "new" })}>
            <PenLine aria-hidden />{labels.newLesson}
          </button>
        </div>
      </header>

      {!online && <p className="notice" style={{ marginTop: 12 }}><WifiOff aria-hidden />{labels.offline}</p>}

      {continued && <ContinueCard lesson={continued} position={positions[continued.id]} labels={labels} />}

      <CreationCard labels={labels} />

      {lessons && lessons.length === 0 && <p className="notice" style={{ marginTop: 16 }}>{labels.noLessons}</p>}
      <ul className="lesson-list">
        {lessons?.map(lesson => {
          const position = positions[lesson.id];
          const progress = position ? Math.round(((position.step + 1) / Math.max(1, position.total)) * 100) : 0;
          return (
            <li key={lesson.id} className="card lesson-item">
              <button type="button" className="lesson-item-main" onClick={async () => {
                // A finished lesson opens at its beginning for listening again; its completion is kept.
                if (position?.completedAt) await put("kv", `position:${lesson.id}`, { ...position, step: 0 });
                navigate({ name: "lesson", id: lesson.id });
              }}>
                <h3 lang={lesson.supportLanguage} dir="auto">{lesson.title}</h3>
                <span className="meta">
                  <span className="badge accent">{labels[lesson.source]}</span>
                  {lesson.practice && <span className="badge">{labels.fiction} · {format(labels.practiceCoverage, { included: lesson.practice.included.length, total: lesson.practice.targets.length })}</span>}
                  {lesson.source === "story" && <span className="badge">{labels.fiction}</span>}
                  {lesson.provenance.generator === "mock" && <span className="badge mock">{labels.mock}</span>}
                  <span>{format(labels.sentences, { count: lesson.sentences.length })}</span>
                  <span>·</span>
                  <span>{languageName(lesson.supportLanguage, labels.lang)}</span>
                  {position?.completedAt
                    ? <><span>·</span><span className="completed"><Check aria-hidden />{labels.stateCompleted}</span></>
                    : progress > 0 && started(position) ? <><span>·</span><span>{progress}%</span></> : null}
                </span>
              </button>
              <button type="button" className="icon-button" aria-label={labels.delete} onClick={() => setConfirming(confirming === lesson.id ? undefined : lesson.id)}>
                <Trash2 aria-hidden style={{ width: 19, color: "var(--ink-3)" }} />
              </button>
              {confirming === lesson.id && (
                <div className="confirm">
                  <span style={{ marginRight: "auto", alignSelf: "center", fontSize: 14 }}>{labels.deleteConfirm}</span>
                  <button type="button" className="button quiet" onClick={() => setConfirming(undefined)}>{labels.cancel}</button>
                  <button type="button" className="button quiet danger" onClick={async () => {
                    // The catalogue's link to this lesson is the lesson's own origin: deleting the lesson removes it.
                    await removeAll([{ store: "lessons", key: lesson.id }, { store: "kv", key: `position:${lesson.id}` }]);
                    setConfirming(undefined);
                    void load();
                  }}>{labels.delete}</button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="footer-links">
        <button type="button" className="button quiet" onClick={() => navigate({ name: "lab" })}><AudioLines aria-hidden />{labels.speechLab}</button>
      </div>
    </div>
  );
}

function ContinueCard({ lesson, position, labels }: { lesson: Lesson; position?: Position; labels: Labels & { lang: string } }) {
  const total = lesson.sentences.reduce((count, sentence) => count + sentence.phrases.length, 0);
  const step = Math.min(position?.step ?? 0, total - 1);
  let remaining = step;
  let sentenceIndex = 0;
  for (const [index, sentence] of lesson.sentences.entries()) {
    if (remaining < sentence.phrases.length) {
      sentenceIndex = index;
      break;
    }
    remaining -= sentence.phrases.length;
  }
  return (
    <button type="button" className="card continue-card" aria-label={`${labels.continue}: ${lesson.title}. ${format(labels.sentenceOf, { current: sentenceIndex + 1, total: lesson.sentences.length })}`} onClick={() => navigate({ name: "lesson", id: lesson.id })}>
      <span className="eyebrow"><AudioLines aria-hidden style={{ width: 16 }} />{labels.continue}</span>
      <h2 lang={lesson.supportLanguage} dir="auto">{lesson.title}</h2>
      {/* Not the Japanese of the next sentence: it is heard before it is read. Not a news lesson's topic line either,
          which may state what the title leaves open. */}
      {!lesson.origin && lesson.source !== "news" && <p className="preview" lang={lesson.supportLanguage} dir="auto">{lesson.topic}</p>}
      <span className="continue-footer">
        <span className="continue-play" aria-hidden="true"><Play /></span>
        <span className="meter"><span style={{ width: `${((step + 1) / total) * 100}%` }} /></span>
        <span className="meter-label">{format(labels.sentenceOf, { current: sentenceIndex + 1, total: lesson.sentences.length })}</span>
      </span>
    </button>
  );
}

const stages = ["researching", "writing", "validating"] as const;

export function CreationCard({ labels }: { labels: Labels & { lang: string } }) {
  const creation = useCreation();
  if (creation.status === "idle") return null;
  // Only news by period is researched when requested; catalogue news was verified when the catalogue was refreshed.
  const news = creation.settings.source !== "topic" && creation.settings.source !== "practice" && creation.settings.source !== "news" && creation.settings.source !== "story";
  const visible: readonly (typeof stages)[number][] = news ? stages : stages.filter(stage => stage !== "researching");
  const title = creation.settings.source === "topic" ? creation.settings.topic ?? labels.topic : creation.settings.source === "news" ? creation.settings.news?.title ?? labels.news : creation.settings.source === "story" ? creation.settings.story?.title ?? labels.story : labels[creation.settings.source];
  return (
    <section className="card generation-card" aria-live="polite" style={{ marginTop: 18 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span className="tile-icon" style={{ display: "grid", placeItems: "center", width: 36, height: 36, borderRadius: 11, background: "var(--accent-soft)", color: "var(--accent)" }}>
          {sourceIcons[creation.settings.source]}
        </span>
        <div style={{ minWidth: 0 }}>
          <strong style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{title}</strong>
          <span style={{ fontSize: 13, color: "var(--ink-3)" }}>
            {format(labels.sentences, { count: creation.settings.sentenceCount })} · {languageName(creation.settings.supportLanguage, labels.lang)}
          </span>
        </div>
      </div>
      {creation.status === "running" && (
        <div className="stage-list">
          {visible.map(stage => {
            const order = (value: string) => (value === "repairing" ? visible.indexOf("validating") : value === "queued" ? -1 : visible.indexOf(value as (typeof stages)[number]));
            const current = order(creation.stage);
            const index = visible.indexOf(stage);
            const state = index < current ? "done" : index === current ? "active" : "pending";
            return (
              <div key={stage} className="stage" data-state={state}>
                <span className="dot">{state === "done" && <Check aria-hidden />}</span>
                {labels[`stage_${stage === "validating" && creation.stage === "repairing" ? "repairing" : stage}` as const]}
              </div>
            );
          })}
        </div>
      )}
      {creation.status === "ready" && (
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="button primary" style={{ flex: 1 }} onClick={() => {
            dismissCreation();
            navigate({ name: "lesson", id: creation.lessonId });
          }}><Play aria-hidden style={{ fill: "currentColor" }} />{labels.openLesson}</button>
          <button type="button" className="button" onClick={dismissCreation}>{labels.dismiss}</button>
        </div>
      )}
      {creation.status === "failed" && (
        <>
          <p className="notice error"><TriangleAlert aria-hidden />{labels.stage_failed}. {creation.message}</p>
          <div style={{ display: "flex", gap: 8 }}>
            {creation.retryable && <button type="button" className="button primary" style={{ flex: 1 }} onClick={retryCreation}>{labels.retry}</button>}
            <button type="button" className="button" style={creation.retryable ? undefined : { flex: 1 }} onClick={dismissCreation}>{labels.dismiss}</button>
          </div>
        </>
      )}
    </section>
  );
}
