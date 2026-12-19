import { useSyncExternalStore } from "react";
import type { LessonJob, LessonJobStage } from "../../shared/api.ts";
import type { CreationView, LessonOrigin } from "../../shared/catalog/state.ts";
import type { ReviewPlan } from "../../shared/learner/plan.ts";
import type { StoryPlan } from "../../shared/stories/plan.ts";
import { finalizeStory } from "../learner/story-lesson.ts";
import type { Lesson } from "../../shared/lesson/model.ts";
import type { LessonSettings } from "../../shared/lesson/settings.ts";
import { api, ApiError } from "../app/api.ts";
import { put } from "../app/db.ts";
import { useLabels } from "../app/i18n.ts";
import { getPrefs } from "../app/prefs.ts";
import { finalizeReview } from "../learner/review-lesson.ts";

// Lesson creation that survives reloads and lost connections. The request key is generated once per lesson and kept
// until the lesson is saved, so every retry, including after the app restarts, refers to the same server job and can
// never generate or charge twice.

export type Creation =
  | { readonly status: "idle" }
  | { readonly status: "running"; readonly stage: LessonJobStage; readonly settings: LessonSettings }
  | { readonly status: "ready"; readonly lessonId: string; readonly title: string; readonly settings: LessonSettings }
  | { readonly status: "failed"; readonly code: string; readonly message: string; readonly settings: LessonSettings; readonly retryable: boolean };

/**
 * review: the device's plan for a review lesson (never sent). original: while a revision runs, the earlier version,
 * which is kept if the revision fails or is not better. origin: the catalogue entry the lesson is made from (never
 * sent; recorded on the saved lesson).
 */
type Pending = { key: string; jobId?: string; settings: LessonSettings; review?: ReviewPlan; story?: StoryPlan; original?: Lesson; origin?: LessonOrigin };

const storageKey = "jlc:pending-lesson";
const listeners = new Set<() => void>();
let state: Creation = { status: "idle" };
let polling = false;
/** The review plan and origin of a failed creation, so that Try again creates the same lesson. */
let failedReview: ReviewPlan | undefined;
let failedStory: StoryPlan | undefined;
let failedOrigin: LessonOrigin | undefined;
/** The origin of the creation in progress or just finished in this tab. */
let currentOrigin: LessonOrigin | undefined;

function set(next: Creation) {
  state = next;
  for (const listener of listeners) listener();
}

function savePending(pending: Pending | undefined) {
  try {
    if (pending) localStorage.setItem(storageKey, JSON.stringify(pending));
    else localStorage.removeItem(storageKey);
  } catch {
    // Without storage the job still completes in this session.
  }
}

function loadPending(): Pending | undefined {
  try {
    return JSON.parse(localStorage.getItem(storageKey) ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** The earlier version kept when its revision failed, was refused or was not better. */
function keptOriginal(original: Lesson): Lesson {
  if (original.review) return { ...original, review: { ...original.review, revision: "kept" } };
  if (original.story) return { ...original, story: { ...original.story, revision: "kept" } };
  return original;
}

async function save(lesson: Lesson, pending: Pending) {
  await put("lessons", lesson.id, { ...lesson, ...(pending.origin ? { origin: pending.origin } : {}), savedAt: Date.now() });
  savePending(undefined);
  set({ status: "ready", lessonId: lesson.id, title: lesson.title, settings: pending.settings });
}

/** true: finished. false: still running. A Pending: continue with that job (a revision). */
async function finish(job: LessonJob, pending: Pending): Promise<boolean | Pending> {
  if (job.stage === "done" && job.lesson && pending.story) {
    let outcome: Awaited<ReturnType<typeof finalizeStory>>;
    try {
      outcome = await finalizeStory(job.lesson, pending.story, pending.settings, getPrefs(), pending.original);
    } catch {
      // The diagnostics are a refinement: without them the story is still the story.
      outcome = { lesson: pending.original ?? { ...job.lesson, story: pending.story } };
    }
    if (outcome.revise && !pending.original) {
      const next: Pending = { key: crypto.randomUUID(), settings: outcome.revise, story: pending.story, original: outcome.lesson, ...(pending.origin ? { origin: pending.origin } : {}) };
      savePending(next);
      set({ status: "running", stage: "repairing", settings: pending.settings });
      return next;
    }
    await save(outcome.lesson, pending);
    return true;
  }
  if (job.stage === "done" && job.lesson) {
    if (!pending.review) {
      await save(job.lesson, pending);
      return true;
    }
    let outcome: Awaited<ReturnType<typeof finalizeReview>>;
    try {
      outcome = await finalizeReview(job.lesson, pending.review, pending.settings, getPrefs(), pending.original);
    } catch {
      // The estimate is a refinement: without it the lesson is still the lesson.
      outcome = { lesson: pending.original ?? { ...job.lesson, review: pending.review } };
    }
    if (outcome.revise && !pending.original) {
      const next: Pending = { key: crypto.randomUUID(), settings: outcome.revise, review: pending.review, original: outcome.lesson, ...(pending.origin ? { origin: pending.origin } : {}) };
      savePending(next);
      set({ status: "running", stage: "repairing", settings: pending.settings });
      return next;
    }
    await save(outcome.lesson, pending);
    return true;
  }
  if (job.stage === "done") {
    if (pending.original) {
      await save(keptOriginal(pending.original), pending);
      return true;
    }
    savePending(undefined);
    set({ status: "failed", code: "EXPIRED", message: "The finished lesson is no longer available on the server.", settings: pending.settings, retryable: false });
    return true;
  }
  if (job.stage === "failed") {
    if (pending.original) {
      // A failed revision never costs the learner the lesson already written.
      await save(keptOriginal(pending.original), pending);
      return true;
    }
    savePending(undefined);
    failedReview = pending.review;
    failedStory = pending.story;
    failedOrigin = pending.origin;
    set({ status: "failed", code: job.error?.code ?? "FAILED", message: job.error?.message ?? "", settings: pending.settings, retryable: true });
    return true;
  }
  set({ status: "running", stage: pending.original ? "repairing" : job.stage, settings: pending.settings });
  return false;
}

async function run(pending: Pending) {
  if (polling) return;
  polling = true;
  let failures = 0;
  try {
    while (true) {
      try {
        const job = pending.jobId ? await api.lessonJob(pending.jobId) : await api.createLesson({ idempotencyKey: pending.key, settings: pending.settings });
        failures = 0;
        if (!pending.jobId) {
          pending = { ...pending, jobId: job.id };
          savePending(pending);
        }
        const finished = await finish(job, pending);
        if (finished === true) return;
        if (finished !== false) pending = finished;
      } catch (error) {
        if (error instanceof ApiError && !error.offline && error.status !== 502 && error.status !== 503) {
          if (pending.original) {
            // A refused revision (for example the daily limit) keeps the lesson already written.
            await save(keptOriginal(pending.original), pending);
            return;
          }
          if (error.status === 404 && pending.jobId) {
            savePending(undefined);
            set({ status: "failed", code: "INTERRUPTED", message: "The lesson job is no longer known to the server.", settings: pending.settings, retryable: true });
            return;
          }
          savePending(undefined);
          failedReview = pending.review;
          failedStory = pending.story;
          failedOrigin = pending.origin;
          set({ status: "failed", code: error.code, message: error.message, settings: pending.settings, retryable: error.status === 409 || error.status === 429 });
          return;
        }
        failures++;
        if (failures > 40) {
          set({ status: "failed", code: "OFFLINE", message: "No connection. The lesson will be collected when you try again.", settings: pending.settings, retryable: true });
          return;
        }
      }
      await wait(failures > 0 ? Math.min(10_000, 1500 * failures) : 1500);
    }
  } finally {
    polling = false;
  }
}

export function createLesson(settings: LessonSettings, extra: { review?: ReviewPlan; story?: StoryPlan; origin?: LessonOrigin } = {}) {
  if (state.status === "running") return;
  currentOrigin = extra.origin;
  failedOrigin = undefined;
  failedReview = undefined;
  failedStory = undefined;
  const pending: Pending = { key: crypto.randomUUID(), settings, ...(extra.review ? { review: extra.review } : {}), ...(extra.story ? { story: extra.story } : {}), ...(extra.origin ? { origin: extra.origin } : {}) };
  savePending(pending);
  set({ status: "running", stage: "queued", settings });
  void run(pending);
}

/** Retries a failed or interrupted creation. A lesson that never reached the server keeps its key. */
export function retryCreation() {
  const pending = loadPending();
  if (pending) {
    currentOrigin = pending.origin;
    set({ status: "running", stage: "queued", settings: pending.settings });
    void run(pending);
  } else if (state.status === "failed") {
    createLesson(state.settings, { ...(failedReview ? { review: failedReview } : {}), ...(failedStory ? { story: failedStory } : {}), ...(failedOrigin ? { origin: failedOrigin } : {}) });
  }
}

export function dismissCreation() {
  if (state.status !== "running") set({ status: "idle" });
}

/** Resumes a creation that was in progress when the app was closed. */
export function resumeCreation() {
  const pending = loadPending();
  if (pending && state.status === "idle") {
    currentOrigin = pending.origin;
    set({ status: "running", stage: "queued", settings: pending.settings });
    void run(pending);
  }
}

/**
 * The catalogue entry a creation belongs to, as the catalogue shows it: running (in this tab, or started in another
 * tab and still pending on this device) or failed. A finished creation is visible through its saved lesson instead.
 */
export function creationView(creation: Creation): CreationView | undefined {
  if (creation.status === "running" && currentOrigin) return { status: "running", entryId: currentOrigin.entryId };
  if (creation.status === "failed" && failedOrigin) return { status: "failed", entryId: failedOrigin.entryId, message: creation.message, retryable: creation.retryable };
  if (creation.status !== "running") {
    const other = loadPending();
    if (other?.origin) return { status: "running", entryId: other.origin.entryId };
  }
  return undefined;
}

/** Whether a lesson is being created on this device, in this tab or another. */
export function creationBusy(creation: Creation) {
  return creation.status === "running" || loadPending() !== undefined;
}

// Another tab's creation shows here too: storage events announce changes to the pending request.
if (typeof window !== "undefined") {
  window.addEventListener("storage", event => {
    if (event.key !== storageKey) return;
    state = { ...state };
    for (const listener of listeners) listener();
  });
}

export function useCreation(): Creation {
  const labels = useLabels();
  const creation = useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
  // Keep the validator's field paths and excerpts out of every learner-facing screen.
  return creation.status === "failed" && creation.code === "LESSON_INVALID"
    ? { ...creation, message: labels.lessonInvalid }
    : creation;
}
