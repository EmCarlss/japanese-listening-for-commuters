import { randomUUID } from "node:crypto";
import type { LessonJob } from "../../shared/api.ts";
import type { Lesson } from "../../shared/lesson/model.ts";
import type { LessonSettings } from "../../shared/lesson/settings.ts";
import type { Database } from "../db.ts";
import { type CreateJobResult, Jobs, resultRetentionMs } from "../jobs.ts";
import type { UsageLedger } from "../usage/ledger.ts";
import type { LessonGenerator } from "./generator.ts";
import { checkSettings } from "./validate.ts";

// Lesson generation jobs (server/jobs.ts). Lessons are otherwise stored only on the learner's device.

export { resultRetentionMs };

export type CreateResult =
  | { ok: true; status: 200 | 202; job: LessonJob }
  | { ok: false; status: number; code: string; message: string; issues?: string[] };

/**
 * Checks of settings that need server state, such as the signature of catalogue reports. Returns problems; an empty
 * list accepts the settings.
 */
export type SettingsCheck = (settings: LessonSettings) => string[];

export class LessonJobs {
  readonly #jobs: Jobs<LessonSettings, Lesson>;
  readonly #generator: LessonGenerator;

  constructor(db: Database, ledger: UsageLedger, generator: LessonGenerator, clock: () => number = Date.now, check: SettingsCheck = () => []) {
    this.#generator = generator;
    this.#jobs = new Jobs(db, ledger, {
      kind: "lesson",
      provider: generator.id,
      parse(body, now) {
        const checked = checkSettings((body as { settings?: unknown } | undefined)?.settings, now);
        if (!checked.ok) return { ok: false, code: "INVALID_SETTINGS", message: "The lesson settings are invalid.", issues: checked.issues };
        const issues = check(checked.settings);
        if (issues.length > 0) return { ok: false, code: "INVALID_SETTINGS", message: "The lesson settings are invalid.", issues };
        return { ok: true, request: checked.settings };
      },
      estimate: settings => generator.estimate(settings),
      model: settings => settings.source,
      detail: settings => `${settings.source}, ${settings.sentenceCount} sentences`,
      async run(settings, { jobId, now, onStage }) {
        const outcome = await generator.generate({ id: randomUUID(), jobId, settings, now, onStage });
        return outcome.ok
          ? { ok: true, result: outcome.lesson, costUsd: outcome.costUsd, detail: `lesson ${outcome.lesson.sentences.length} sentences` }
          : outcome;
      },
      interruptedMessage: "The server restarted while the lesson was being written. Create it again.",
    }, clock);
  }

  get generator() {
    return this.#generator;
  }

  recover() {
    this.#jobs.recover();
  }

  purge() {
    this.#jobs.purge();
  }

  async create(owner: string, body: unknown): Promise<CreateResult> {
    return toLessonResult(await this.#jobs.create(owner, body));
  }

  get(owner: string, id: string): LessonJob | undefined {
    const job = this.#jobs.get(owner, id);
    return job ? toLessonJob(job) : undefined;
  }

  async settled(id: string) {
    await this.#jobs.settled(id);
  }

  async drain() {
    await this.#jobs.drain();
  }
}

function toLessonJob(job: { id: string; stage: LessonJob["stage"]; result?: Lesson; error?: LessonJob["error"]; costUsd?: number }): LessonJob {
  const { result, ...rest } = job;
  return { ...rest, ...(result ? { lesson: result } : {}) };
}

function toLessonResult(created: CreateJobResult<Lesson>): CreateResult {
  return created.ok ? { ok: true, status: created.status, job: toLessonJob(created.job) } : created;
}
