import { Plus, RefreshCw, Settings, TriangleAlert, WifiOff, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { entryState, type LessonSummary, lessonsByEntry } from "../../shared/catalog/state.ts";
import { defaultSupportLanguage, languageName } from "../../shared/languages.ts";
import { localDate } from "../../shared/lesson/settings.ts";
import { groupByCategory, lessonReports, orderedCategories, publishedOf, stamp } from "../../shared/news/catalog.ts";
import { scopeLabel, visibleScopes } from "../../shared/news/geography.ts";
import type { NewsEntry } from "../../shared/news/model.ts";
import { useApp } from "../app/context.tsx";
import { dateLocale, format, type Labels, useLabels } from "../app/i18n.ts";
import { setPrefs, usePrefs } from "../app/prefs.ts";
import { navigate } from "../app/router.ts";
import { lessonLevel } from "../learner/level-choice.ts";
import { familiarWords } from "../learner/story-lesson.ts";
import { createLesson, creationBusy, creationView, dismissCreation, retryCreation, useCreation } from "../lesson/creation.ts";
import { dismissRefresh, housekeeping, lessonSummaries, openedFromDiscover, prepareReplay, prepareTitles, refreshScope, useNewsEntries, useRefreshState, useScopeMeta } from "../news/catalog.ts";
import { CatalogRow } from "../ui/catalog.tsx";
import { StoriesCatalog } from "./stories.tsx";

// Discover: the home screen, where the content itself is the screen. News now; mini-stories join as a second tab in
// the next phase, sharing these rows, states and navigation. Nothing here searches or generates on its own: a refresh
// starts from the Refresh button, a lesson from a tap on a title, and titles in another language from Prepare titles.

/** Rows shown per category before Show older news, and how many more each tap reveals. */
const initialRows = 3;
const moreRows = 5;

type ViewState = {
  readonly scopeId?: string;
  /** Rows shown per view and category, beyond the initial ones. */
  readonly expanded?: Readonly<Record<string, number>>;
  /** The row the learner opened and its distance from the top of the window, to return to the same place. */
  readonly anchor?: { readonly id: string; readonly top: number };
  readonly scrollY?: number;
};

const viewKey = "jlc:discover";

function loadView(): ViewState {
  try {
    return JSON.parse(localStorage.getItem(viewKey) ?? "{}") as ViewState;
  } catch {
    return {};
  }
}

function saveView(view: ViewState) {
  try {
    localStorage.setItem(viewKey, JSON.stringify(view));
  } catch {
    // Not essential.
  }
}

/** The tabs of Discover: news about real events, and fiction written for this learner. */
const tabs = [{ id: "news", available: true }, { id: "stories", available: true }] as const;

export function DiscoverScreen() {
  const labels = useLabels();
  const prefs = usePrefs();
  const available = tabs.filter(tab => tab.available);
  const tab = available.find(item => item.id === prefs.discoverTab) ?? available[0];
  return (
    <div className="screen discover">
      <header className="discover-header">
        {available.length > 1
          ? (
            <>
              <h1 className="sr-only">{labels.discover}</h1>
              <div className="discover-tabs" role="tablist" aria-label={labels.discover} onKeyDown={event => {
                // Arrow keys move between the tabs, as in any tab list.
                if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
                event.preventDefault();
                const index = available.findIndex(item => item.id === tab.id);
                const next = available[(index + (event.key === "ArrowRight" ? 1 : -1) + available.length) % available.length];
                setPrefs({ discoverTab: next.id });
                requestAnimationFrame(() => document.getElementById(`discover-tab-${next.id}`)?.focus());
              }}>
                {available.map(item => (
                  <button
                    key={item.id}
                    id={`discover-tab-${item.id}`}
                    type="button"
                    role="tab"
                    aria-selected={item.id === tab.id}
                    aria-controls="discover-panel"
                    tabIndex={item.id === tab.id ? 0 : -1}
                    onClick={() => {
                      if (item.id !== tab.id) window.scrollTo(0, 0);
                      setPrefs({ discoverTab: item.id });
                    }}
                  >
                    {item.id === "news" ? labels.news : labels.miniStories}
                  </button>
                ))}
              </div>
            </>
          )
          : <h1 className="discover-title">{labels.news}</h1>}
        <div className="discover-actions">
          <button
            type="button"
            className="title-language"
            aria-pressed={prefs.news.titleLanguage === "ja"}
            aria-label={labels.titlesInJapanese}
            title={labels.titlesInJapanese}
            onClick={() => setPrefs({ news: { ...prefs.news, titleLanguage: prefs.news.titleLanguage === "ja" ? "support" : "ja" } })}
          >あ</button>
          <button type="button" className="icon-button" aria-label={labels.settings} onClick={() => navigate({ name: "settings" })}><Settings aria-hidden /></button>
        </div>
      </header>
      <div id="discover-panel" role="tabpanel" aria-labelledby={`discover-tab-${tab.id}`}>
        {tab.id === "news" ? <NewsCatalog labels={labels} /> : <StoriesCatalog />}
      </div>
    </div>
  );
}

function NewsCatalog({ labels }: { labels: Labels & { lang: string } }) {
  const prefs = usePrefs();
  const { catalog, online } = useApp();
  const entries = useNewsEntries();
  const creation = useCreation();
  const refresh = useRefreshState();
  const [lessons, setLessons] = useState<LessonSummary[] | null>(null);
  const [view, setView] = useState<ViewState>(loadView);
  const [notice, setNotice] = useState<string | null>(null);
  const [titles, setTitles] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const restored = useRef(false);

  const scopes = visibleScopes(prefs.news);
  const current = scopes.find(item => item.scope.id === view.scopeId) ?? scopes[0];
  const scope = current.scope;
  const scopeName = scopeLabel(scope, current.place, labels.lang, labels.scopeGlobal);
  const meta = useScopeMeta(scope.id);
  const categories = orderedCategories(prefs.news.categoryOrder, prefs.news.hiddenCategories);
  const support = prefs.supportLanguage ?? defaultSupportLanguage(navigator.language);
  const japanese = prefs.news.titleLanguage === "ja";
  const groups = useMemo(() => (entries ? groupByCategory(entries, scope.id, categories) : []), [entries, scope.id, categories.join(" ")]);
  const inView = groups.flatMap(group => group.entries);
  const untitled = japanese ? [] : inView.filter(entry => !entry.titles[support]);
  const byEntry = useMemo(() => lessonsByEntry(lessons ?? [], "news"), [lessons]);
  const researcher = catalog?.news ?? null;
  const aiEnabled = !!catalog?.ai.enabled;
  const canRefresh = online && aiEnabled && !!researcher;
  const canGenerate = { online, enabled: aiEnabled && !!catalog?.lessonGenerator };
  const busyHere = refresh.status === "running" && refresh.scopeId === scope.id;
  const creationEntry = creationView(creation);
  const now = new Date();

  const update = useCallback((change: (value: ViewState) => ViewState) => {
    setView(value => {
      const next = change(value);
      saveView(next);
      return next;
    });
  }, []);

  // Lessons and positions change in the player and in lesson creation; read them again whenever this screen shows or
  // a creation finishes. Housekeeping is local and never makes a request.
  useEffect(() => {
    void lessonSummaries().then(setLessons);
  }, [creation.status]);
  useEffect(() => {
    void housekeeping();
  }, []);

  // Return to the row the learner opened, at the same height, once everything it depends on is shown.
  useLayoutEffect(() => {
    if (restored.current || !entries || !lessons) return;
    restored.current = true;
    const anchor = view.anchor;
    const element = anchor ? document.querySelector<HTMLElement>(`[data-entry="${CSS.escape(anchor.id)}"]`) : null;
    if (anchor && element) window.scrollTo(0, Math.max(0, element.getBoundingClientRect().top + window.scrollY - anchor.top));
    else if (view.scrollY) window.scrollTo(0, view.scrollY);
  }, [entries, lessons, view.anchor, view.scrollY]);

  function chooseScope(id: string) {
    setNotice(null);
    update(value => ({ ...value, scopeId: id, anchor: undefined, scrollY: 0 }));
    window.scrollTo(0, 0);
  }

  function remember(anchor: HTMLElement, id: string) {
    update(value => ({ ...value, scopeId: scope.id, anchor: { id, top: anchor.getBoundingClientRect().top }, scrollY: window.scrollY }));
  }

  async function select(entry: NewsEntry, anchor: HTMLElement) {
    // Read at the moment of the tap: a creation started by the previous tap, here or in another tab, already counts.
    const state = entryState(entry.id, byEntry.get(entry.id), creationView(creation), canGenerate);
    setNotice(null);
    if (state.kind === "ready" || state.kind === "in-progress" || state.kind === "completed") {
      remember(anchor, entry.id);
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
    const [level, familiar] = await Promise.all([lessonLevel(prefs), familiarWords(prefs).catch(() => [] as string[])]);
    const title = entry.titles[support];
    const shown = japanese ? entry.titles.ja : title ?? entry.titles.ja;
    createLesson({
      source: "news",
      sentenceCount: prefs.sentenceCount,
      supportLanguage: support,
      ...level,
      learnerLevel: prefs.learnerLevel,
      date: localDate(new Date()),
      news: { entryId: entry.id, ...(title ? { title } : {}), reports: lessonReports(entry), ...(familiar.length > 0 ? { profile: { familiar } } : {}) },
    }, { origin: { kind: "news", entryId: entry.id, scopeId: scope.id, ...(shown ? { headline: { language: japanese || !title ? "ja" : support, text: shown } } : {}) } });
  }

  const status = (() => {
    if (refresh.status === "running") {
      if (busyHere) return labels.refreshing;
      const other = scopes.find(item => item.scope.id === refresh.scopeId);
      return format(labels.refreshingOther, { scope: other ? scopeLabel(other.scope, other.place, labels.lang, labels.scopeGlobal) : "…" });
    }
    if (meta?.lastRefreshAt) return format(labels.updatedAt, { time: stamp(meta.lastRefreshAt, now, dateLocale(labels.lang), { today: labels.stampToday, yesterday: labels.stampYesterday, unknown: "" }, { time: "always" }) });
    return meta ? labels.neverRefreshed : "";
  })();

  const result = refresh.status === "done" && refresh.scopeId === scope.id
    ? refresh.partial
      ? labels.refreshPartial
      : refresh.added + refresh.updated === 0
      ? labels.refreshNothingNew
      : format(refresh.updated === 0 ? labels.refreshAdded : refresh.added === 0 ? labels.refreshUpdated : labels.refreshResult, { added: refresh.added, updated: refresh.updated })
    : undefined;
  const failure = refresh.status === "failed" && refresh.scopeId === scope.id ? refresh.message : undefined;
  const readyLesson = creation.status === "ready" && creation.settings.source === "news" ? creation : undefined;

  return (
    <>
      <div className="scope-bar" ref={element => {
        // Keep the chosen area in view when the row is wider than the screen.
        element?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
      }}>
        <div className="scope-tabs" role="tablist" aria-label={labels.newsAreas} onKeyDown={event => {
          // Arrow keys move between areas, as in any tab list; only the chosen area is in the tab order.
          const index = scopes.findIndex(item => item.scope.id === scope.id);
          const target = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1 : event.key === "Home" ? 0 : event.key === "End" ? scopes.length - 1 : -2;
          if (target === -2) return;
          event.preventDefault();
          const position = (target + scopes.length) % scopes.length;
          chooseScope(scopes[position].scope.id);
          requestAnimationFrame(() => document.getElementById(`scope-tab-${position}`)?.focus());
        }}>
          {scopes.map((item, index) => (
            <button
              key={item.scope.id}
              id={`scope-tab-${index}`}
              type="button"
              role="tab"
              className="scope-chip"
              aria-selected={item.scope.id === scope.id}
              aria-controls="news-panel"
              tabIndex={item.scope.id === scope.id ? 0 : -1}
              onClick={() => chooseScope(item.scope.id)}
            >{scopeLabel(item.scope, item.place, labels.lang, labels.scopeGlobal)}</button>
          ))}
        </div>
        <button type="button" className="scope-chip add" aria-label={labels.addArea} onClick={() => navigate({ name: "settings", section: "news" })}><Plus aria-hidden /></button>
      </div>

      <div id="news-panel" role="tabpanel" aria-labelledby={`scope-tab-${Math.max(0, scopes.findIndex(item => item.scope.id === scope.id))}`}>
      <div className="refresh-row">
        <span className="refresh-status" role="status">{status}</span>
        <button
          type="button"
          className="refresh-button"
          disabled={!canRefresh || refresh.status === "running"}
          data-busy={busyHere || undefined}
          onClick={() => {
            dismissRefresh();
            void refreshScope(scope, { language: support, categories });
          }}
        ><RefreshCw aria-hidden />{labels.refresh}</button>
      </div>

      {(result || failure || notice) && (
        <p className="discover-note" data-tone={failure ? "error" : undefined}>
          {failure ? <><TriangleAlert aria-hidden />{labels.refreshFailed} {failure}</> : notice ?? result}
          <button type="button" className="icon-button small" aria-label={labels.dismiss} onClick={() => {
            setNotice(null);
            dismissRefresh();
          }}><X aria-hidden /></button>
        </p>
      )}
      {!online && <p className="discover-note"><WifiOff aria-hidden />{labels.newsOffline}</p>}
      {online && catalog && !researcher && <p className="discover-note">{labels.newsUnavailable}</p>}
      {online && catalog && researcher && !aiEnabled && <p className="discover-note">{catalog.ai.reason ?? labels.aiDisabled}</p>}
      {(researcher?.mock || inView.some(entry => entry.mock)) && <p className="discover-note quiet">{labels.mockNews}</p>}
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
      {creation.status === "failed" && creation.settings.source === "news" && (
        <p className="discover-note" data-tone="error"><TriangleAlert aria-hidden />{labels.stage_failed}. {creation.message}</p>
      )}
      {untitled.length > 0 && (
        <div className="discover-note titles-note">
          <span>{format(labels.titlesMissing, { count: untitled.length, language: languageName(support, labels.lang) })}</span>
          <button
            type="button"
            className="button quiet small"
            disabled={!online || !aiEnabled || titles.busy}
            title={labels.prepareTitlesHint}
            onClick={async () => {
              setTitles({ busy: true });
              try {
                await prepareTitles(support, untitled);
                setTitles({ busy: false });
              } catch (error) {
                setTitles({ busy: false, error: error instanceof Error ? error.message : String(error) });
              }
            }}
          >{titles.busy ? labels.preparingTitles : labels.prepareTitles}</button>
          <span className="hint">{titles.error ?? labels.prepareTitlesHint}</span>
        </div>
      )}

      {entries && groups.length === 0 && (
        <div className="discover-empty">
          <p>{meta?.lastRefreshAt ? format(labels.emptyAfterRefresh, { scope: scopeName }) : format(labels.emptyScope, { scope: scopeName })}</p>
          {/* The same action as the Refresh button above, within reach of the thumb when there is nothing else. */}
          {canRefresh && refresh.status !== "running" && (
            <button type="button" className="button small" aria-hidden="true" tabIndex={-1} onClick={() => {
              dismissRefresh();
              void refreshScope(scope, { language: support, categories });
            }}><RefreshCw aria-hidden />{labels.refresh}</button>
          )}
        </div>
      )}

      {groups.map(group => {
        const key = `${scope.id}|${group.category}`;
        const shown = initialRows + (view.expanded?.[key] ?? 0);
        return (
          <section key={group.category} className="news-section" aria-labelledby={`category-${group.category}`}>
            <h2 id={`category-${group.category}`} className="news-category">{labels[`category_${group.category}`]}</h2>
            <ul className="catalog-list">
              {group.entries.slice(0, shown).map(entry => {
                const title = japanese ? entry.titles.ja : entry.titles[support] ?? entry.titles.ja;
                const lang = japanese || !entry.titles[support] ? "ja" : support;
                return (
                  <CatalogRow
                    key={entry.id}
                    id={entry.id}
                    title={title ?? "—"}
                    lang={lang}
                    stamp={stamp(publishedOf(entry), now, dateLocale(labels.lang), { today: labels.stampToday, yesterday: labels.stampYesterday, unknown: labels.dateUnknown })}
                    state={entryState(entry.id, byEntry.get(entry.id), creationEntry, canGenerate)}
                    labels={labels}
                    onSelect={anchor => void select(entry, anchor)}
                  />
                );
              })}
            </ul>
            {group.entries.length > shown && (
              <button type="button" className="show-more" onClick={() => update(value => ({ ...value, expanded: { ...value.expanded, [key]: (value.expanded?.[key] ?? 0) + moreRows } }))}>
                {labels.showMore}
              </button>
            )}
          </section>
        );
      })}
      </div>
    </>
  );
}
