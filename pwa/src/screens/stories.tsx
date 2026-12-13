import { Sparkles, TriangleAlert, WifiOff, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { entryState, type LessonSummary, lessonsByEntry } from "../../shared/catalog/state.ts";
import { defaultSupportLanguage, languageName } from "../../shared/languages.ts";
import { stamp } from "../../shared/news/catalog.ts";
import type { StoryProposal } from "../../shared/stories/model.ts";
import type { Genre } from "../../shared/stories/taxonomy.ts";
import { useApp } from "../app/context.tsx";
import { dateLocale, format, type Labels, useLabels } from "../app/i18n.ts";
import { usePrefs } from "../app/prefs.ts";
import { navigate } from "../app/router.ts";
import { effectiveLevel, loadLevelState, startingLevel } from "../learner/estimator.ts";
import { prepareStory } from "../learner/story-lesson.ts";
import { createLesson, creationBusy, creationView, dismissCreation, retryCreation, useCreation } from "../lesson/creation.ts";
import { lessonSummaries, openedFromDiscover, prepareReplay } from "../news/catalog.ts";
import { dismissSuggestions, housekeeping, ordered, prepareStoryTitles, recordChoice, requestSuggestions, useProposals, useStoriesMeta, useSuggestionState } from "../stories/catalog.ts";
import { CatalogRow } from "../ui/catalog.tsx";

// The Mini-stories tab of Discover: proposals written for this learner, one compact row each, with the same states and
// player as news. A genre filter works on what is on the device; New suggestions is the only action that writes.
// The internal premise and plan of a proposal are never shown here.

const initialRows = 12;
const moreRows = 12;

type ViewState = { readonly genre?: Genre; readonly shown?: number; readonly anchor?: { readonly id: string; readonly top: number }; readonly scrollY?: number };
const viewKey = "jlc:discover-stories";

function loadView(): ViewState {
  try {
    return JSON.parse(localStorage.getItem(viewKey) ?? "{}") as ViewState;
  } catch {
    return {};
  }
}

/** The compact metadata line: genre, place and time, and the form when it is not ordinary narration. */
export function storyMeta(proposal: StoryProposal, labels: Labels) {
  const forms: Partial<Record<StoryProposal["spec"]["form"], string>> = {
    dialogue: labels.formDialogue, "strangers-conversation": labels.formDialogue, "acquaintances-conversation": labels.formDialogue,
    monologue: labels.formMonologue, letter: labels.formLetter, diary: labels.formDiary, interview: labels.formInterview,
  };
  return [labels[`genre_${proposal.spec.genre}`], forms[proposal.spec.form], proposal.place, proposal.time].filter(Boolean).join(" · ");
}

export function StoriesCatalog() {
  const labels = useLabels();
  const prefs = usePrefs();
  const { catalog, online } = useApp();
  const proposals = useProposals();
  const creation = useCreation();
  const suggestion = useSuggestionState();
  const meta = useStoriesMeta();
  const [lessons, setLessons] = useState<LessonSummary[] | null>(null);
  const [view, setView] = useState<ViewState>(loadView);
  const [notice, setNotice] = useState<string | null>(null);
  const [titles, setTitles] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const restored = useRef(false);

  const support = prefs.supportLanguage ?? defaultSupportLanguage(navigator.language);
  const japanese = prefs.news.titleLanguage === "ja";
  const writer = catalog?.stories ?? null;
  const aiEnabled = !!catalog?.ai.enabled;
  const canSuggest = online && aiEnabled && !!writer;
  const canGenerate = { online, enabled: aiEnabled && !!catalog?.lessonGenerator };
  const all = useMemo(() => ordered(proposals ?? []), [proposals]);
  const genres = useMemo(() => [...new Set(all.map(item => item.spec.genre))], [all]);
  const genre = view.genre && genres.includes(view.genre) ? view.genre : undefined;
  const list = genre ? all.filter(item => item.spec.genre === genre) : all;
  const shown = view.shown ?? initialRows;
  const byEntry = useMemo(() => lessonsByEntry(lessons ?? [], "story"), [lessons]);
  const creationEntry = creationView(creation);
  const untitled = japanese ? [] : list.filter(item => !item.titles[support]);
  const now = new Date();

  const update = (change: (value: ViewState) => ViewState) => setView(value => {
    const next = change(value);
    try {
      localStorage.setItem(viewKey, JSON.stringify(next));
    } catch {
      // Not essential.
    }
    return next;
  });

  useEffect(() => {
    void lessonSummaries().then(setLessons);
  }, [creation.status]);
  useEffect(() => {
    void housekeeping();
  }, []);

  useLayoutEffect(() => {
    if (restored.current || !proposals || !lessons) return;
    restored.current = true;
    const element = view.anchor ? document.querySelector<HTMLElement>(`[data-entry="${CSS.escape(view.anchor.id)}"]`) : null;
    if (view.anchor && element) window.scrollTo(0, Math.max(0, element.getBoundingClientRect().top + window.scrollY - view.anchor.top));
    else if (view.scrollY) window.scrollTo(0, view.scrollY);
  }, [proposals, lessons, view.anchor, view.scrollY]);

  async function select(proposal: StoryProposal, anchor: HTMLElement) {
    const state = entryState(proposal.id, byEntry.get(proposal.id), creationView(creation), canGenerate);
    setNotice(null);
    if (state.kind === "ready" || state.kind === "in-progress" || state.kind === "completed") {
      update(value => ({ ...value, anchor: { id: proposal.id, top: anchor.getBoundingClientRect().top }, scrollY: window.scrollY }));
      openedFromDiscover(state.lessonId);
      if (state.kind === "completed") await prepareReplay(state.lessonId);
      navigate({ name: "lesson", id: state.lessonId });
      return;
    }
    if (state.kind === "failed") {
      if (state.retryable) retryCreation();
      return;
    }
    if (state.kind !== "new") return;
    if (creationBusy(creation)) {
      setNotice(labels.anotherLesson);
      return;
    }
    // The profile and the target are taken now, from what the learner knows today.
    const { settings, plan } = await prepareStory(proposal, prefs);
    void recordChoice(proposal.spec);
    const title = japanese ? proposal.titles.ja : proposal.titles[support] ?? proposal.titles.ja;
    createLesson(settings, { story: plan, origin: { kind: "story", entryId: proposal.id, ...(title ? { headline: { language: japanese || !proposal.titles[support] ? "ja" : support, text: title } } : {}) } });
  }

  async function suggest() {
    dismissSuggestions();
    const level = prefs.level === "adaptive" ? effectiveLevel(await loadLevelState(startingLevel(prefs.level, prefs.register))) : prefs.level;
    void requestSuggestions({ language: support, level, sentences: prefs.sentenceCount, ...(genre ? { preferGenre: genre } : {}) });
  }

  const result = suggestion.status === "done"
    ? format(suggestion.dropped > 0 ? labels.suggestionsPartial : labels.suggestionsAdded, { count: suggestion.added })
    : undefined;
  const failure = suggestion.status === "failed" ? suggestion.message : undefined;
  const readyLesson = creation.status === "ready" && creation.settings.source === "story" ? creation : undefined;
  const status = suggestion.status === "running"
    ? labels.suggesting
    : meta?.lastRefreshAt
    ? format(labels.suggestedAt, { time: stamp(meta.lastRefreshAt, now, dateLocale(labels.lang), { today: labels.stampToday, yesterday: labels.stampYesterday, unknown: "" }, { time: "always" }) })
    : meta ? labels.neverSuggested : "";

  return (
    <>
      {genres.length > 1 && (
        <div className="scope-bar" role="group" aria-label={labels.genreFilter}>
          <div className="scope-tabs">
            {[undefined, ...genres].map(item => (
              <button
                key={item ?? "all"}
                type="button"
                className="scope-chip"
                aria-pressed={item === genre}
                onClick={() => update(value => ({ ...value, genre: item, shown: initialRows, anchor: undefined, scrollY: 0 }))}
              >{item ? labels[`genre_${item}`] : labels.allGenres}</button>
            ))}
          </div>
        </div>
      )}

      <div className="refresh-row">
        <span className="refresh-status" role="status">{status}</span>
        <button type="button" className="refresh-button" disabled={!canSuggest || suggestion.status === "running"} data-busy={suggestion.status === "running" || undefined} onClick={() => void suggest()}>
          <Sparkles aria-hidden />{labels.newSuggestions}
        </button>
      </div>

      {(result || failure || notice) && (
        <p className="discover-note" data-tone={failure ? "error" : undefined}>
          {failure ? <><TriangleAlert aria-hidden />{labels.suggestionsFailed} {failure}</> : notice ?? result}
          <button type="button" className="icon-button small" aria-label={labels.dismiss} onClick={() => {
            setNotice(null);
            dismissSuggestions();
          }}><X aria-hidden /></button>
        </p>
      )}
      {!online && <p className="discover-note"><WifiOff aria-hidden />{labels.newsOffline}</p>}
      {online && catalog && !writer && <p className="discover-note">{labels.storiesUnavailable}</p>}
      {online && catalog && writer && !aiEnabled && <p className="discover-note">{catalog.ai.reason ?? labels.aiDisabled}</p>}
      <p className="discover-note quiet">{labels.fictionNote}{writer?.mock || all.some(item => item.mock) ? ` ${labels.mockStories}` : ""}</p>
      {readyLesson && (
        <p className="discover-note ready">
          <span>{format(labels.lessonReady, { title: readyLesson.title })}</span>
          <button type="button" className="button quiet small" onClick={() => {
            openedFromDiscover(readyLesson.lessonId);
            dismissCreation();
            navigate({ name: "lesson", id: readyLesson.lessonId });
          }}>{labels.openLesson}</button>
        </p>
      )}
      {creation.status === "failed" && creation.settings.source === "story" && (
        <p className="discover-note" data-tone="error"><TriangleAlert aria-hidden />{labels.stage_failed}. {creation.message}</p>
      )}
      {untitled.length > 0 && (
        <div className="discover-note titles-note">
          <span>{format(labels.titlesMissing, { count: untitled.length, language: languageName(support, labels.lang) })}</span>
          <button type="button" className="button quiet small" disabled={!online || !aiEnabled || titles.busy} title={labels.prepareTitlesHint} onClick={async () => {
            setTitles({ busy: true });
            try {
              await prepareStoryTitles(support, untitled);
              setTitles({ busy: false });
            } catch (error) {
              setTitles({ busy: false, error: error instanceof Error ? error.message : String(error) });
            }
          }}>{titles.busy ? labels.preparingTitles : labels.prepareTitles}</button>
          <span className="hint">{titles.error ?? labels.prepareTitlesHint}</span>
        </div>
      )}

      {proposals && list.length === 0 && (
        <div className="discover-empty">
          <p>{genre ? labels.storiesFiltered : labels.storiesEmpty}</p>
          {canSuggest && suggestion.status !== "running" && !genre && (
            <button type="button" className="button small" aria-hidden="true" tabIndex={-1} onClick={() => void suggest()}><Sparkles aria-hidden />{labels.newSuggestions}</button>
          )}
        </div>
      )}

      <ul className="catalog-list stories-list">
        {list.slice(0, shown).map(proposal => {
          const title = japanese ? proposal.titles.ja : proposal.titles[support] ?? proposal.titles.ja;
          return (
            <CatalogRow
              key={proposal.id}
              id={proposal.id}
              title={title ?? "—"}
              lang={japanese || !proposal.titles[support] ? "ja" : support}
              stamp={storyMeta(proposal, labels)}
              state={entryState(proposal.id, byEntry.get(proposal.id), creationEntry, canGenerate)}
              labels={labels}
              onSelect={anchor => void select(proposal, anchor)}
            />
          );
        })}
      </ul>
      {list.length > shown && (
        <button type="button" className="show-more" onClick={() => update(value => ({ ...value, shown: shown + moreRows }))}>{labels.showMoreStories}</button>
      )}
    </>
  );
}
