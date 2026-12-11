import { useSyncExternalStore } from "react";
import type { LessonJob, LessonJobStage } from "../../shared/api.ts";
import type { LessonSettings } from "../../shared/lesson/settings.ts";
import { api, ApiError } from "../app/api.ts";
import { put } from "../app/db.ts";

// Lesson creation that survives reloads and lost connections. The request key is generated once per lesson and kept
// until the lesson is saved, so every retry, including after the app restarts, refers to the same server job and can
// never generate or charge twice.

export type Creation =
  | { readonly status: "idle" }
  | { readonly status: "running"; readonly stage: LessonJobStage; readonly settings: LessonSettings }
  | { readonly status: "ready"; readonly lessonId: string; readonly title: string; readonly settings: LessonSettings }
  | { readonly status: "failed"; readonly code: string; readonly message: string; readonly settings: LessonSettings; readonly retryable: boolean };

type Pending = { key: string; jobId?: string; settings: LessonSettings };

const storageKey = "jlc:pending-lesson";
const listeners = new Set<() => void>();
let state: Creation = { status: "idle" };
let polling = false;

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

async function finish(job: LessonJob, pending: Pending) {
  if (job.stage === "done" && job.lesson) {
    await put("lessons", job.lesson.id, { ...job.lesson, savedAt: Date.now() });
    savePending(undefined);
    set({ status: "ready", lessonId: job.lesson.id, title: job.lesson.title, settings: pending.settings });
    return true;
  }
  if (job.stage === "done") {
    savePending(undefined);
    set({ status: "failed", code: "EXPIRED", message: "The finished lesson is no longer available on the server.", settings: pending.settings, retryable: false });
    return true;
  }
  if (job.stage === "failed") {
    savePending(undefined);
    set({ status: "failed", code: job.error?.code ?? "FAILED", message: job.error?.message ?? "", settings: pending.settings, retryable: true });
    return true;
  }
  set({ status: "running", stage: job.stage, settings: pending.settings });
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
        if (await finish(job, pending)) return;
      } catch (error) {
        if (error instanceof ApiError && !error.offline && error.status !== 502 && error.status !== 503) {
          if (error.status === 404 && pending.jobId) {
            savePending(undefined);
            set({ status: "failed", code: "INTERRUPTED", message: "The lesson job is no longer known to the server.", settings: pending.settings, retryable: true });
            return;
          }
          savePending(undefined);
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

export function createLesson(settings: LessonSettings) {
  if (state.status === "running") return;
  const pending: Pending = { key: crypto.randomUUID(), settings };
  savePending(pending);
  set({ status: "running", stage: "queued", settings });
  void run(pending);
}

/** Retries a failed or interrupted creation. A lesson that never reached the server keeps its key. */
export function retryCreation() {
  const pending = loadPending();
  if (pending) {
    set({ status: "running", stage: "queued", settings: pending.settings });
    void run(pending);
  } else if (state.status === "failed") {
    createLesson(state.settings);
  }
}

export function dismissCreation() {
  if (state.status !== "running") set({ status: "idle" });
}

/** Resumes a creation that was in progress when the app was closed. */
export function resumeCreation() {
  const pending = loadPending();
  if (pending && state.status === "idle") {
    set({ status: "running", stage: "queued", settings: pending.settings });
    void run(pending);
  }
}

export function useCreation(): Creation {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}
