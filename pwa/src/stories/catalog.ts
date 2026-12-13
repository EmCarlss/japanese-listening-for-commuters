import { useEffect, useState, useSyncExternalStore } from "react";
import { random } from "../../shared/learner/synthetic.ts";
import type { JlptLevel } from "../../shared/lesson/levels.ts";
import { type ProposalRequest, type ProposalResult, type StoryProposal, storyLimits, type StorySpec } from "../../shared/stories/model.ts";
import { emptyHistory, recordOffered, recordSelected, sampleBatch, type StoryHistory, validHistory } from "../../shared/stories/sampler.ts";
import type { Genre } from "../../shared/stories/taxonomy.ts";
import { api, ApiError } from "../app/api.ts";
import { all, catalogLessons, get, getMany, put, putAll, removeAll } from "../app/db.ts";

// Mini-story proposals on the device: the store, the local history the variation engine learns from, a refresh as a
// resumable server job, local housekeeping and titles in another language. Nothing runs on its own: suggestions are
// written only after New suggestions, titles only after Prepare titles; filtering is local and free.

// --- Proposals -----------------------------------------------------------------------------------------------------

let proposals: StoryProposal[] | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

export async function reloadProposals() {
  proposals = await all("stories");
  for (const listener of listeners) listener();
}

export function useProposals(): StoryProposal[] | null {
  return useSyncExternalStore(listener => {
    listeners.add(listener);
    loading ??= reloadProposals();
    return () => listeners.delete(listener);
  }, () => proposals);
}

/** Newest batch first; within a batch, the order the engine sampled. A lesson never changes the order. */
export function ordered(list: readonly StoryProposal[]) {
  return [...list].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0) || 0);
}

// --- History -------------------------------------------------------------------------------------------------------

const historyKey = "story-history";
const metaKey = "stories-meta";

export async function loadHistory(): Promise<StoryHistory> {
  return validHistory(await get("kv", historyKey)) ?? emptyHistory;
}

/** Records that the learner chose a story: its values gain interest for later batches. */
export async function recordChoice(spec: StorySpec) {
  await put("kv", historyKey, recordSelected(await loadHistory(), spec));
}

export type StoriesMeta = { readonly lastRefreshAt?: string; readonly added?: number; readonly dropped?: number };

export function useStoriesMeta(): StoriesMeta | undefined {
  const [meta, setMeta] = useState<StoriesMeta | undefined>();
  const state = useSuggestionState();
  useEffect(() => {
    void get("kv", metaKey).then(value => setMeta((value as StoriesMeta | undefined) ?? {}));
  }, [state]);
  return meta;
}

// --- New suggestions -----------------------------------------------------------------------------------------------

export type SuggestionState =
  | { readonly status: "idle" }
  | { readonly status: "running" }
  | { readonly status: "done"; readonly added: number; readonly dropped: number }
  | { readonly status: "failed"; readonly code: string; readonly message: string };

type Pending = { readonly request: ProposalRequest; readonly jobId?: string; readonly batchId: string };

const pendingKey = "jlc:pending-stories";
let state: SuggestionState = { status: "idle" };
const stateListeners = new Set<() => void>();
let polling = false;

function setState(next: SuggestionState) {
  state = next;
  for (const listener of stateListeners) listener();
}

export function useSuggestionState(): SuggestionState {
  return useSyncExternalStore(listener => {
    stateListeners.add(listener);
    return () => stateListeners.delete(listener);
  }, () => state);
}

function savePending(pending: Pending | undefined) {
  try {
    if (pending) localStorage.setItem(pendingKey, JSON.stringify(pending));
    else localStorage.removeItem(pendingKey);
  } catch {
    // Without storage the job still completes in this session.
  }
}

function loadPending(): Pending | undefined {
  try {
    return JSON.parse(localStorage.getItem(pendingKey) ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Stores a finished batch with its specifications, and records what was offered, in one transaction. */
async function apply(result: ProposalResult, pending: Pending) {
  const specs = new Map(pending.request.specs.map(spec => [spec.id, spec]));
  const existing = await getMany("stories", result.proposals.map(item => item.id));
  const fresh: StoryProposal[] = result.proposals.filter(item => specs.has(item.id) && !existing.has(item.id)).map(item => {
    const { id: _id, ...spec } = specs.get(item.id) as StorySpec & { id: string };
    return {
      id: item.id,
      kind: "story",
      batchId: pending.batchId,
      createdAt: result.createdAt,
      spec,
      titles: { [result.language]: item.title, ja: item.titleJa },
      place: item.place,
      time: item.time,
      metaLanguage: result.language,
      premise: item.premise,
      plan: item.plan,
      resolution: item.resolution,
      level: pending.request.level,
      sentences: pending.request.sentences,
      model: result.model,
      ...(result.mock ? { mock: true } : {}),
    };
  });
  // Only proposals actually offered count as offered: specifications the writer did not return are not history.
  const history = recordOffered(await loadHistory(), fresh.map(item => item.spec), fresh.map(item => item.titles[result.language]));
  await putAll([
    ...fresh.map(item => ({ store: "stories" as const, key: item.id, value: item })),
    { store: "kv", key: historyKey, value: history },
    { store: "kv", key: metaKey, value: { lastRefreshAt: result.createdAt, added: fresh.length, dropped: result.dropped } satisfies StoriesMeta },
  ]);
  await housekeeping();
  return { added: fresh.length, dropped: result.dropped };
}

async function run(pending: Pending) {
  if (polling) return;
  polling = true;
  let failures = 0;
  try {
    while (true) {
      try {
        const job = pending.jobId ? await api.storyJob(pending.jobId) : await api.storyProposals(pending.request);
        failures = 0;
        if (!pending.jobId) {
          pending = { ...pending, jobId: job.id };
          savePending(pending);
        }
        if (job.stage === "done") {
          savePending(undefined);
          if (!job.result) {
            setState({ status: "failed", code: "EXPIRED", message: "The suggestions are no longer available on the server." });
            return;
          }
          setState({ status: "done", ...(await apply(job.result, pending)) });
          return;
        }
        if (job.stage === "failed") {
          savePending(undefined);
          setState({ status: "failed", code: job.error?.code ?? "FAILED", message: job.error?.message ?? "" });
          return;
        }
      } catch (error) {
        if (error instanceof ApiError && !error.offline && error.status !== 502 && error.status !== 503) {
          savePending(undefined);
          setState({ status: "failed", code: error.code, message: error.message });
          return;
        }
        failures++;
        if (failures > 40) {
          setState({ status: "failed", code: "OFFLINE", message: "No connection. The suggestions will be collected when you try again." });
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
 * Asks for a new batch: the local engine samples compatible, varied specifications from the history, and the
 * writer turns each into a title and an internal plan. Explicit only; one batch at a time; repeated taps join it.
 */
export async function requestSuggestions(options: { language: string; level: JlptLevel; sentences: number; preferGenre?: Genre; count?: number }) {
  if (polling || state.status === "running") return;
  const pending = loadPending();
  if (pending) {
    setState({ status: "running" });
    void run(pending);
    return;
  }
  const history = await loadHistory();
  const seed = Math.floor(random(Date.now())() * 2 ** 31);
  const specs = sampleBatch({ seed, count: options.count ?? storyLimits.batch, context: { sentences: options.sentences, level: options.level }, history, ...(options.preferGenre ? { preferGenre: options.preferGenre } : {}) });
  const request: ProposalRequest = {
    idempotencyKey: crypto.randomUUID(),
    language: options.language,
    level: options.level,
    sentences: options.sentences,
    specs: specs.map(spec => ({ ...spec, id: crypto.randomUUID() })),
    recentTitles: history.recentTitles.slice(0, storyLimits.recentTitles),
  };
  const next: Pending = { request, batchId: crypto.randomUUID() };
  savePending(next);
  setState({ status: "running" });
  void run(next);
}

/** Collects a batch that was being written when the app closed: a status request, never new work. */
export function resumeSuggestions() {
  const pending = loadPending();
  if (pending?.jobId && state.status === "idle") {
    setState({ status: "running" });
    void run(pending);
  }
}

export function dismissSuggestions() {
  if (state.status !== "running") setState({ status: "idle" });
}

// --- Housekeeping and titles ---------------------------------------------------------------------------------------

/**
 * Removes proposals without a lesson that are older than the retention window, and the oldest beyond the size bound.
 * Proposals with a lesson stay. Local only.
 */
export async function housekeeping(now = new Date()) {
  const [stored, lessons] = await Promise.all([all("stories"), catalogLessons()]);
  const kept = new Set(lessons.flatMap(lesson => (lesson.origin?.kind === "story" ? [lesson.origin.entryId] : [])));
  const limit = now.getTime() - storyLimits.retentionDays * 86_400_000;
  const unselected = ordered(stored.filter(item => !kept.has(item.id)));
  const expired = new Set(unselected.filter(item => Date.parse(item.createdAt) < limit).map(item => item.id));
  for (const item of unselected.filter(entry => !expired.has(entry.id)).slice(storyLimits.maxProposals)) expired.add(item.id);
  if (expired.size > 0) await removeAll([...expired].map(key => ({ store: "stories" as const, key })));
  await reloadProposals();
  return expired.size;
}

/** Titles in another support language for proposals that have none: explicit and budgeted on the server. */
export async function prepareStoryTitles(language: string, list: readonly StoryProposal[]) {
  const missing = list.filter(item => !item.titles[language]);
  for (let index = 0; index < missing.length; index += 30) {
    const batch = missing.slice(index, index + 30);
    const result = await api.storyTitles({ language, items: batch.map(item => ({ id: item.id, title: item.titles[item.metaLanguage] ?? item.titles.ja ?? "", premise: item.premise })) });
    const current = await getMany("stories", batch.map(item => item.id));
    await putAll(batch.flatMap(item => {
      const title = result.titles[item.id];
      const stored = current.get(item.id);
      return title && stored && !stored.titles[language] ? [{ store: "stories" as const, key: item.id, value: { ...stored, titles: { ...stored.titles, [language]: title } } }] : [];
    }));
  }
  await reloadProposals();
}
