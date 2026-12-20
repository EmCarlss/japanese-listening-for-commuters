import { randomUUID } from "node:crypto";
import { canonicalJson, sha256Hex } from "../shared/audio/speech.ts";
import type { Database } from "./db.ts";
import type { ReservationKind, UsageLedger } from "./usage/ledger.ts";

// Paid background jobs: lesson generation and news refreshes. A job is created once per idempotency key: repeating
// the request returns the same job instead of working and paying again, and reusing a key for a different request is
// refused. Each job reserves its worst-case cost in the usage ledger before it starts and settles the actual cost
// afterwards. The result is kept on the server for a day so a client that lost its connection can still collect it;
// otherwise results live only on the learner's device. A job left unfinished by a restart fails, and its reservation
// keeps counting (UsageLedger.abandonStale), since the provider may already have charged.

export const resultRetentionMs = 24 * 60 * 60 * 1000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type JobKind = "lesson" | "news" | "story";
export type JobStage = "queued" | "researching" | "writing" | "validating" | "repairing" | "done" | "failed";

export type JobOutcome<R> =
  | { readonly ok: true; readonly result: R; readonly costUsd: number; readonly detail?: string }
  | { readonly ok: false; readonly code: string; readonly message: string; readonly costUsd: number | null };

export type Parsed<S> =
  | { readonly ok: true; readonly request: S }
  | { readonly ok: false; readonly code: string; readonly message: string; readonly issues?: string[] };

/** What one kind of job does. */
export type JobSpec<S, R> = {
  readonly kind: JobKind & ReservationKind;
  /** Validates and normalizes the request; the normalized form is what the idempotency hash covers. */
  parse(body: unknown, now: Date): Parsed<S>;
  /** The most the job can cost, reserved before it starts. */
  estimate(request: S): number;
  readonly provider: string;
  model(request: S): string;
  detail(request: S): string;
  run(request: S, context: { readonly jobId: string; readonly now: Date; readonly onStage: (stage: JobStage) => void }): Promise<JobOutcome<R>>;
  readonly interruptedMessage: string;
};

type Row = {
  id: string;
  request_hash: string;
  stage: JobStage;
  result: string | null;
  error_code: string | null;
  error_message: string | null;
  cost_usd: number | null;
};

export type StoredJob<R> = {
  readonly id: string;
  readonly stage: JobStage;
  readonly result?: R;
  readonly error?: { readonly code: string; readonly message: string };
  readonly costUsd?: number;
};

export type CreateJobResult<R> =
  | { ok: true; status: 200 | 202; job: StoredJob<R> }
  | { ok: false; status: number; code: string; message: string; issues?: string[] };

export class Jobs<S, R> {
  readonly #db: Database;
  readonly #ledger: UsageLedger;
  readonly #spec: JobSpec<S, R>;
  readonly #clock: () => number;
  readonly #running = new Map<string, Promise<void>>();

  constructor(db: Database, ledger: UsageLedger, spec: JobSpec<S, R>, clock: () => number = Date.now) {
    this.#db = db;
    this.#ledger = ledger;
    this.#spec = spec;
    this.#clock = clock;
  }

  /** Fails jobs of this kind left unfinished by an earlier process and removes expired results. */
  recover() {
    this.#db.prepare(`UPDATE lesson_jobs SET stage = 'failed', error_code = 'INTERRUPTED', error_message = ?, updated_at = ?
      WHERE kind = ? AND stage NOT IN ('done', 'failed')`).run(this.#spec.interruptedMessage, this.#clock(), this.#spec.kind);
    this.purge();
  }

  purge() {
    this.#db.prepare("UPDATE lesson_jobs SET result = NULL WHERE kind = ? AND result IS NOT NULL AND updated_at < ?").run(this.#spec.kind, this.#clock() - resultRetentionMs);
  }

  async create(owner: string, body: unknown): Promise<CreateJobResult<R>> {
    const envelope = body as { idempotencyKey?: unknown } | undefined;
    if (typeof envelope?.idempotencyKey !== "string" || !uuid.test(envelope.idempotencyKey)) {
      return { ok: false, status: 400, code: "BAD_REQUEST", message: "idempotencyKey must be a UUID." };
    }
    const now = this.#clock();
    const parsed = this.#spec.parse(body, new Date(now));
    if (!parsed.ok) return { ok: false, status: 400, code: parsed.code, message: parsed.message, ...(parsed.issues ? { issues: parsed.issues } : {}) };
    const { request } = parsed;
    // The same hash as before job kinds existed, so a lesson request retried across an update stays the same job.
    const requestHash = await sha256Hex(canonicalJson(request));

    const existing = this.#db.prepare("SELECT id, request_hash, stage, result, error_code, error_message, cost_usd FROM lesson_jobs WHERE owner = ? AND idempotency_key = ?")
      .get(owner, envelope.idempotencyKey) as Row | undefined;
    if (existing) {
      if (existing.request_hash !== requestHash) {
        return { ok: false, status: 409, code: "IDEMPOTENCY_MISMATCH", message: "This request key was already used for a different request." };
      }
      return { ok: true, status: 200, job: this.#toJob(existing) };
    }

    const reservation = this.#ledger.reserve({
      owner,
      kind: this.#spec.kind,
      provider: this.#spec.provider,
      model: this.#spec.model(request),
      estimateUsd: this.#spec.estimate(request),
      detail: this.#spec.detail(request),
    });
    if (!reservation.ok) {
      return { ok: false, status: reservation.code === "BUSY" ? 409 : 429, code: reservation.code, message: reservation.message };
    }
    const id = randomUUID();
    this.#db.prepare(`INSERT INTO lesson_jobs (id, owner, idempotency_key, request_hash, stage, created_at, updated_at, kind)
      VALUES (?, ?, ?, ?, 'queued', ?, ?, ?)`).run(id, owner, envelope.idempotencyKey, requestHash, now, now, this.#spec.kind);

    const run = this.#run(id, reservation.id, request).finally(() => this.#running.delete(id));
    this.#running.set(id, run);
    return { ok: true, status: 202, job: { id, stage: "queued" } };
  }

  async #run(id: string, reservationId: string, request: S) {
    const setStage = (stage: JobStage) => {
      this.#db.prepare("UPDATE lesson_jobs SET stage = ?, updated_at = ? WHERE id = ? AND stage NOT IN ('done', 'failed')").run(stage, this.#clock(), id);
    };
    try {
      const outcome = await this.#spec.run(request, { jobId: id, now: new Date(this.#clock()), onStage: setStage });
      if (outcome.ok) {
        this.#ledger.settle(reservationId, outcome.costUsd, outcome.detail);
        this.#db.prepare("UPDATE lesson_jobs SET stage = 'done', result = ?, cost_usd = ?, updated_at = ? WHERE id = ?")
          .run(JSON.stringify(outcome.result), outcome.costUsd, this.#clock(), id);
      } else {
        this.#ledger.fail(reservationId, outcome.costUsd, outcome.code);
        this.#db.prepare("UPDATE lesson_jobs SET stage = 'failed', error_code = ?, error_message = ?, cost_usd = ?, updated_at = ? WHERE id = ?")
          .run(outcome.code, outcome.message, outcome.costUsd, this.#clock(), id);
      }
    } catch (error) {
      // An unexpected error is a defect in this code, not the provider. Charge conservatively and record it.
      this.#ledger.fail(reservationId, null, "INTERNAL");
      this.#db.prepare("UPDATE lesson_jobs SET stage = 'failed', error_code = 'INTERNAL', error_message = ?, updated_at = ? WHERE id = ?")
        .run("The request could not be completed because of an internal error.", this.#clock(), id);
      console.error(`${this.#spec.kind} job failed`, error instanceof Error ? error.name : "unknown");
    }
  }

  get(owner: string, id: string): StoredJob<R> | undefined {
    if (!uuid.test(id)) return undefined;
    const row = this.#db.prepare("SELECT id, request_hash, stage, result, error_code, error_message, cost_usd FROM lesson_jobs WHERE owner = ? AND id = ? AND kind = ?")
      .get(owner, id, this.#spec.kind) as Row | undefined;
    return row ? this.#toJob(row) : undefined;
  }

  /** Waits for a running job, for tests and graceful shutdown. */
  async settled(id: string) {
    await this.#running.get(id);
  }

  async drain() {
    await Promise.allSettled([...this.#running.values()]);
  }

  #toJob(row: Row): StoredJob<R> {
    return {
      id: row.id,
      stage: row.stage,
      ...(row.result ? { result: JSON.parse(row.result) as R } : {}),
      ...(row.error_code ? { error: { code: row.error_code, message: row.error_message ?? "" } } : {}),
      ...(row.cost_usd !== null ? { costUsd: row.cost_usd } : {}),
    };
  }
}
