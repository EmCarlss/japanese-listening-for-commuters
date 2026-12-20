import type { Correction } from "./normalize.ts";
import type { LessonSettings } from "../../shared/lesson/settings.ts";

export type Problem = { category: "core" | "aid" | "structure" | "source"; path: string };
export type Attempt = {
  kind: "draft" | "rewrite" | "patch" | "coverage";
  corrections: number;
  changes: Correction[];
  remaining: number;
  problems: Problem[];
  rejectedPatch?: boolean;
  elapsedMs: number;
  costUsd: number;
};

export type GenerationTrace = {
  event: "lesson_generation";
  jobId: string;
  source: LessonSettings["source"];
  sentences: number;
  promptVersion: string;
  attempts: Attempt[];
  calls: number;
  elapsedMs: number;
  costUsd: number | null;
  delivered: boolean;
  omittedAids: number;
  failure?: string;
};

// No sentences, prompts, validation messages, URLs, credentials or user identifiers.
export function recordAttempt(trace: GenerationTrace, kind: Attempt["kind"], corrections: Correction[],
  problems: Problem[], costUsd: number, elapsedMs: number, rejectedPatch: boolean) {
  trace.attempts.push({
    kind, corrections: corrections.length, changes: corrections.slice(0, 25),
    remaining: problems.length, problems: problems.slice(0, 25),
    elapsedMs, costUsd, ...(rejectedPatch ? { rejectedPatch } : {}),
  });
}
