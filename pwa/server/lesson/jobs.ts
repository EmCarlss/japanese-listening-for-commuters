import { randomUUID } from "node:crypto";
import type { LessonJob, LessonJobStage } from "../../shared/api.ts";
import { canonicalJson, sha256Hex } from "../../shared/audio/speech.ts";
import type { Lesson } from "../../shared/lesson/model.ts";
import type { Database } from "../db.ts";
import type { UsageLedger } from "../usage/ledger.ts";
import type { LessonGenerator } from "./generator.ts";
import { checkSettings } from "./validate.ts";

// Lesson generation jobs. A job is created once per idempotency key: repeating the request returns the same job
// instead of generating and paying again, and reusing a key for different settings is refused. The finished lesson
// is kept on the server for a day so a client that lost its connection can still collect it; lessons are otherwise
// stored only on the learner's device.

export const resultRetentionMs = 24 * 60 * 60 * 1000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

type Row = {
  id: string;
  request_hash: string;
  stage: LessonJobStage;
  result: string | null;
  error_code: string | null;
  error_message: string | null;
  cost_usd: number | null;
};

export type CreateResult =
  | { ok: true; status: 200 | 202; job: LessonJob }
  | { ok: false; status: number; code: string; message: string; issues?: string[] };

export class LessonJobs {
  readonly #db: Database;
  readonly #ledger: UsageLedger;
  readonly #generator: LessonGenerator;
  readonly #clock: () => number;
  readonly #running = new Map<string, Promise<void>>();

  constructor(db: Database, ledger: UsageLedger, generator: LessonGenerator, clock: () => number = Date.now) {
    this.#db = db;
    this.#ledger = ledger;
    this.#generator = generator;
    this.#clock = clock;
  }

  get generator() {
    return this.#generator;
  }

  /** Fails jobs left unfinished by an earlier process and removes expired results. */
  recover() {
    const now = this.#clock();
    this.#db.prepare(`UPDATE lesson_jobs SET stage = 'failed', error_code = 'INTERRUPTED',
      error_message = 'The server restarted while the lesson was being written. Create it again.', updated_at = ?
      WHERE stage NOT IN ('done', 'failed')`).run(now);
    this.purge();
  }

  purge() {
    this.#db.prepare("UPDATE lesson_jobs SET result = NULL WHERE result IS NOT NULL AND updated_at < ?").run(this.#clock() - resultRetentionMs);
  }

  async create(owner: string, body: unknown): Promise<CreateResult> {
    const request = body as { idempotencyKey?: unknown; settings?: unknown } | undefined;
    if (typeof request?.idempotencyKey !== "string" || !uuid.test(request.idempotencyKey)) {
      return { ok: false, status: 400, code: "BAD_REQUEST", message: "idempotencyKey must be a UUID." };
    }
    const now = this.#clock();
    const checked = checkSettings(request.settings, new Date(now));
    if (!checked.ok) return { ok: false, status: 400, code: "INVALID_SETTINGS", message: "The lesson settings are invalid.", issues: checked.issues };
    const { settings } = checked;
    const requestHash = await sha256Hex(canonicalJson(settings));

    const existing = this.#db.prepare("SELECT id, request_hash, stage, result, error_code, error_message, cost_usd FROM lesson_jobs WHERE owner = ? AND idempotency_key = ?")
      .get(owner, request.idempotencyKey) as Row | undefined;
    if (existing) {
      if (existing.request_hash !== requestHash) {
        return { ok: false, status: 409, code: "IDEMPOTENCY_MISMATCH", message: "This request key was already used for different settings." };
      }
      return { ok: true, status: 200, job: this.#toJob(existing) };
    }

    const estimate = this.#generator.estimate(settings);
    const reservation = this.#ledger.reserve({
      owner,
      kind: "lesson",
      provider: this.#generator.id,
      model: settings.source,
      estimateUsd: estimate,
      detail: `${settings.source}, ${settings.sentenceCount} sentences`,
    });
    if (!reservation.ok) {
      return { ok: false, status: reservation.code === "BUSY" ? 409 : 429, code: reservation.code, message: reservation.message };
    }
    const id = randomUUID();
    this.#db.prepare(`INSERT INTO lesson_jobs (id, owner, idempotency_key, request_hash, stage, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'queued', ?, ?)`).run(id, owner, request.idempotencyKey, requestHash, now, now);

    const run = this.#run(id, reservation.id, settings).finally(() => this.#running.delete(id));
    this.#running.set(id, run);
    return { ok: true, status: 202, job: { id, stage: "queued" } };
  }

  async #run(id: string, reservationId: string, settings: Parameters<LessonGenerator["generate"]>[0]["settings"]) {
    const setStage = (stage: LessonJobStage) => {
      this.#db.prepare("UPDATE lesson_jobs SET stage = ?, updated_at = ? WHERE id = ? AND stage NOT IN ('done', 'failed')").run(stage, this.#clock(), id);
    };
    try {
      const outcome = await this.#generator.generate({ id: randomUUID(), settings, now: new Date(this.#clock()), onStage: setStage });
      if (outcome.ok) {
        this.#ledger.settle(reservationId, outcome.costUsd, `lesson ${outcome.lesson.sentences.length} sentences`);
        this.#db.prepare("UPDATE lesson_jobs SET stage = 'done', result = ?, cost_usd = ?, updated_at = ? WHERE id = ?")
          .run(JSON.stringify(outcome.lesson), outcome.costUsd, this.#clock(), id);
      } else {
        this.#ledger.fail(reservationId, outcome.costUsd, outcome.code);
        this.#db.prepare("UPDATE lesson_jobs SET stage = 'failed', error_code = ?, error_message = ?, cost_usd = ?, updated_at = ? WHERE id = ?")
          .run(outcome.code, outcome.message, outcome.costUsd, this.#clock(), id);
      }
    } catch (error) {
      // An unexpected error is a defect in this code, not the provider. Charge conservatively and record it.
      this.#ledger.fail(reservationId, null, "INTERNAL");
      this.#db.prepare("UPDATE lesson_jobs SET stage = 'failed', error_code = 'INTERNAL', error_message = ?, updated_at = ? WHERE id = ?")
        .run("The lesson could not be created because of an internal error.", this.#clock(), id);
      console.error("lesson job failed", error instanceof Error ? error.name : "unknown");
    }
  }

  get(owner: string, id: string): LessonJob | undefined {
    if (!uuid.test(id)) return undefined;
    const row = this.#db.prepare("SELECT id, request_hash, stage, result, error_code, error_message, cost_usd FROM lesson_jobs WHERE owner = ? AND id = ?")
      .get(owner, id) as Row | undefined;
    return row ? this.#toJob(row) : undefined;
  }

  /** Waits for a running job, for tests and graceful shutdown. */
  async settled(id: string) {
    await this.#running.get(id);
  }

  async drain() {
    await Promise.allSettled([...this.#running.values()]);
  }

  #toJob(row: Row): LessonJob {
    return {
      id: row.id,
      stage: row.stage,
      ...(row.result ? { lesson: JSON.parse(row.result) as Lesson } : {}),
      ...(row.error_code ? { error: { code: row.error_code, message: row.error_message ?? "" } } : {}),
      ...(row.cost_usd !== null ? { costUsd: row.cost_usd } : {}),
    };
  }
}
