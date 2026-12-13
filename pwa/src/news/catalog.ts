import { useEffect, useState, useSyncExternalStore } from "react";
import type { LessonPosition, LessonSummary } from "../../shared/catalog/state.ts";
import { locate } from "../../shared/lesson/model.ts";
import { localDate } from "../../shared/lesson/settings.ts";
import { expiredEntries, knownEvents, mergeRefresh } from "../../shared/news/catalog.ts";
import type { NewsCategory, NewsEntry, NewsRefreshRequest, NewsScope } from "../../shared/news/model.ts";
import { newsLimits } from "../../shared/news/model.ts";
import { api, ApiError } from "../app/api.ts";
import { all, catalogLessons, get, getMany, put, putAll, removeAll } from "../app/db.ts";

// The news catalogue on the device: entries in IndexedDB, the refresh of one view as a resumable server job, local
// housekeeping and titles in another language. Nothing here runs on its own: a refresh starts only from the Refresh
// button, titles only from Prepare titles, and housekeeping never makes a request. Collecting the result of a refresh
// that was already running when the app closed is a free status request, not new work.

// --- Entries -------------------------------------------------------------------------------------------------------

let entries: NewsEntry[] | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export async function reloadEntries() {
  entries = await all("news");
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  loading ??= reloadEntries();
  return () => listeners.delete(listener);
}

/** Every catalogue entry on the device, or null while loading. */
export function useNewsEntries(): NewsEntry[] | null {
  return useSyncExternalStore(subscribe, () => entries);
}

// --- Views ---------------------------------------------------------------------------------------------------------

/** What the device knows about one view: its last successful refresh and how it went. */
export type ScopeMeta = {
  readonly lastRefreshAt?: string;
  readonly outcome?: "complete" | "partial";
  readonly added?: number;
  readonly updated?: number;
};

const metaKey = (scopeId: string) => `news-scope:${scopeId}`;

export function useScopeMeta(scopeId: string): ScopeMeta | undefined {
  const [meta, setMeta] = useState<{ id: string; value: ScopeMeta } | undefined>();
  const state = useRefreshState();
  useEffect(() => {
    let active = true;
    void get("kv", metaKey(scopeId)).then(value => {
      if (active) setMeta({ id: scopeId, value: (value as ScopeMeta | undefined) ?? {} });
    });
    return () => {
      active = false;
    };
  }, [scopeId, state]);
  return meta?.id === scopeId ? meta.value : undefined;
}

// --- Refresh -------------------------------------------------------------------------------------------------------

export type RefreshState =
  | { readonly status: "idle" }
  | { readonly status: "running"; readonly scopeId: string }
  | { readonly status: "done"; readonly scopeId: string; readonly added: number; readonly updated: number; readonly partial: boolean }
  | { readonly status: "failed"; readonly scopeId: string; readonly code: string; readonly message: string };

type PendingRefresh = { readonly request: NewsRefreshRequest; readonly jobId?: string };

const pendingKey = "jlc:pending-news";
let refreshState: RefreshState = { status: "idle" };
const refreshListeners = new Set<() => void>();
let polling = false;

function setRefresh(next: RefreshState) {
  refreshState = next;
  for (const listener of refreshListeners) listener();
}

export function useRefreshState(): RefreshState {
  return useSyncExternalStore(listener => {
    refreshListeners.add(listener);
    return () => refreshListeners.delete(listener);
  }, () => refreshState);
}

function savePending(pending: PendingRefresh | undefined) {
  try {
    if (pending) localStorage.setItem(pendingKey, JSON.stringify(pending));
    else localStorage.removeItem(pendingKey);
  } catch {
    // Without storage the refresh still completes in this session.
  }
}

function loadPending(): PendingRefresh | undefined {
  try {
    return JSON.parse(localStorage.getItem(pendingKey) ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Applies a finished refresh to the view it was requested for, whichever view is shown now: new entries, new reports
 * for known ones, and the view's last successful refresh, in one transaction. A refresh that verified nothing still
 * counts as a successful refresh that found nothing new.
 */
async function apply(result: NonNullable<Awaited<ReturnType<typeof api.newsJob>>["result"]>) {
  const existing = await all("news");
  const merged = mergeRefresh(existing, result);
  const partial = result.dropped.titles > 0;
  const meta: ScopeMeta = { lastRefreshAt: result.retrievedAt, outcome: partial ? "partial" : "complete", added: merged.added, updated: merged.updated };
  await putAll([
    ...merged.changed.map(entry => ({ store: "news" as const, key: entry.id, value: entry })),
    { store: "kv", key: metaKey(result.scopeId), value: meta },
  ]);
  await housekeeping();
  return { added: merged.added, updated: merged.updated, partial };
}

async function run(pending: PendingRefresh) {
  if (polling) return;
  polling = true;
  const scopeId = pending.request.scope.id;
  let failures = 0;
  try {
    while (true) {
      try {
        const job = pending.jobId ? await api.newsJob(pending.jobId) : await api.newsRefresh(pending.request);
        failures = 0;
        if (!pending.jobId) {
          pending = { ...pending, jobId: job.id };
          savePending(pending);
        }
        if (job.stage === "done") {
          savePending(undefined);
          if (!job.result) {
            setRefresh({ status: "failed", scopeId, code: "EXPIRED", message: "The refresh result is no longer available on the server." });
            return;
          }
          const outcome = await apply(job.result);
          setRefresh({ status: "done", scopeId, ...outcome });
          return;
        }
        if (job.stage === "failed") {
          savePending(undefined);
          setRefresh({ status: "failed", scopeId, code: job.error?.code ?? "FAILED", message: job.error?.message ?? "" });
          return;
        }
      } catch (error) {
        if (error instanceof ApiError && !error.offline && error.status !== 502 && error.status !== 503) {
          savePending(undefined);
          setRefresh({ status: "failed", scopeId, code: error.code, message: error.message });
          return;
        }
        failures++;
        if (failures > 40) {
          // The request key is kept: trying again later collects the same job instead of paying twice.
          setRefresh({ status: "failed", scopeId, code: "OFFLINE", message: "No connection. The refresh will be collected when you try again." });
          return;
        }
      }
      await wait(failures > 0 ? Math.min(10_000, 1500 * failures) : 1500);
    }
  } finally {
    polling = false;
  }
}

/**
 * Refreshes one view on the learner's explicit request. Only one refresh runs at a time; repeated taps join it. The
 * request carries the view, the support language, the categories shown and the events already known.
 */
export async function refreshScope(scope: NewsScope, options: { language: string; categories: readonly NewsCategory[] }) {
  const pending = loadPending();
  if (polling || refreshState.status === "running") return;
  if (pending) {
    // An earlier refresh that never finished (for example offline): collect it rather than starting another.
    setRefresh({ status: "running", scopeId: pending.request.scope.id });
    void run(pending);
    return;
  }
  const known = knownEvents(await all("news"));
  let timeZone: string | undefined;
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    timeZone = undefined;
  }
  const request: NewsRefreshRequest = {
    idempotencyKey: crypto.randomUUID(),
    scope,
    language: options.language,
    date: localDate(new Date()),
    ...(timeZone ? { timeZone } : {}),
    categories: [...options.categories],
    known,
  };
  const next = { request };
  savePending(next);
  setRefresh({ status: "running", scopeId: scope.id });
  void run(next);
}

/** Collects a refresh that was running when the app closed. A status request only: nothing new is searched or paid. */
export function resumeRefresh() {
  const pending = loadPending();
  if (pending?.jobId && refreshState.status === "idle") {
    setRefresh({ status: "running", scopeId: pending.request.scope.id });
    void run(pending);
  }
}

export function dismissRefresh() {
  if (refreshState.status !== "running") setRefresh({ status: "idle" });
}

// --- Housekeeping --------------------------------------------------------------------------------------------------

/**
 * Removes unselected entries past the retention window, and the oldest beyond the size bound. Entries with a lesson
 * stay. Local only: never a request.
 */
export async function housekeeping(now = new Date()) {
  const [stored, lessons] = await Promise.all([all("news"), catalogLessons()]);
  const kept = new Set(lessons.flatMap(lesson => (lesson.origin?.kind === "news" ? [lesson.origin.entryId] : [])));
  const expired = expiredEntries(stored, kept, now);
  if (expired.length > 0) await removeAll(expired.map(key => ({ store: "news" as const, key })));
  await reloadEntries();
  return expired.length;
}

// --- Titles in another language ------------------------------------------------------------------------------------

/** Asks for titles in `language` for entries that have none, in batches. Explicit and budgeted on the server. */
export async function prepareTitles(language: string, list: readonly NewsEntry[]) {
  const missing = list.filter(entry => !entry.titles[language]);
  let added = 0;
  let cost = 0;
  for (let index = 0; index < missing.length; index += newsLimits.titlesPerRequest) {
    const batch = missing.slice(index, index + newsLimits.titlesPerRequest);
    // The title is written from the event's first report, as the original title was: only that one is sent.
    const result = await api.newsTitles({ language, items: batch.map(entry => ({ id: entry.id, reports: entry.reports.slice(0, 1) })) });
    cost += result.costUsd;
    const current = await getMany("news", batch.map(entry => entry.id));
    const writes = batch.flatMap(entry => {
      const title = result.titles[entry.id];
      const stored = current.get(entry.id);
      if (!title || !stored || stored.titles[language]) return [];
      added++;
      return [{ store: "news" as const, key: entry.id, value: { ...stored, titles: { ...stored.titles, [language]: title } } }];
    });
    await putAll(writes);
  }
  await reloadEntries();
  return { added, missing: missing.length, costUsd: cost };
}

// --- Lessons -------------------------------------------------------------------------------------------------------

/** The lessons made from catalogue entries, with their saved positions, for deriving each entry's state. */
export async function lessonSummaries(): Promise<LessonSummary[]> {
  const lessons = await catalogLessons();
  const positions = await getMany("kv", lessons.map(lesson => `position:${lesson.id}`));
  return lessons.map(lesson => {
    const position = positions.get(`position:${lesson.id}`) as LessonPosition | undefined;
    let sentence: number | undefined;
    if (position && typeof position.step === "number") {
      try {
        sentence = locate(lesson, Math.max(0, Math.min(position.step, lesson.sentences.reduce((count, item) => count + item.phrases.length, 0) - 1))).sentenceIndex + 1;
      } catch {
        sentence = undefined;
      }
    }
    return {
      id: lesson.id,
      createdAt: lesson.createdAt,
      ...(lesson.origin ? { origin: lesson.origin } : {}),
      sentences: lesson.sentences.length,
      ...(sentence ? { sentence } : {}),
      ...(position ? { position } : {}),
    };
  });
}

const openedKey = "jlc:lesson-from-discover";

/** Remembers that this lesson was opened from Discover, so its end can go back there through history. */
export function openedFromDiscover(lessonId: string) {
  try {
    sessionStorage.setItem(openedKey, lessonId);
  } catch {
    // Not essential: Back to News then opens Discover anew.
  }
}

export function wasOpenedFromDiscover(lessonId: string) {
  try {
    return sessionStorage.getItem(openedKey) === lessonId;
  } catch {
    return false;
  }
}

/**
 * Opens a lesson from the catalogue. A completed lesson opens at its beginning for replay; its completion is kept.
 */
export async function prepareReplay(lessonId: string) {
  const position = await get("kv", `position:${lessonId}`) as LessonPosition | undefined;
  if (position?.completedAt) await put("kv", `position:${lessonId}`, { ...position, step: 0 });
}
