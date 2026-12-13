import { randomUUID } from "node:crypto";
import type { UsageSummary } from "../../shared/api.ts";
import { type Database, transaction } from "../db.ts";

// The durable usage ledger. Every paid provider request first reserves its worst-case cost in one immediate SQLite
// transaction that also checks the daily and monthly limits and the number of requests already in flight. The
// reservation is then settled with the actual cost. Because reservations count against the limits until they are
// settled, concurrent, retried or duplicated requests cannot spend past a limit, and a restart cannot reset it.
// A reservation left behind by a crash is marked abandoned at startup and keeps counting at its reserved amount,
// since the provider may already have charged for it.

export type Limits = {
  readonly dailyUsd: number;
  readonly monthlyUsd: number;
  readonly dailyLessons: number;
  readonly concurrentLessons: number;
  readonly concurrentSpeech: number;
};

export type ReservationKind = "lesson" | "news" | "story" | "speech" | "transcription" | "semantic" | "image";

export type Reservation =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly code: "BUDGET_DAILY" | "BUDGET_MONTHLY" | "LESSON_LIMIT" | "BUSY"; readonly message: string };

const charged = `CASE status WHEN 'settled' THEN COALESCE(actual_usd, 0) WHEN 'failed' THEN COALESCE(actual_usd, reserved_usd)
  ELSE reserved_usd END`;

export function dayStart(now: number) {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function monthStart(now: number) {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

export class UsageLedger {
  readonly #db: Database;
  readonly #limits: Limits;
  readonly #clock: () => number;

  constructor(db: Database, limits: Limits, clock: () => number = Date.now) {
    this.#db = db;
    this.#limits = limits;
    this.#clock = clock;
  }

  get limits() {
    return this.#limits;
  }

  /** Marks reservations from an earlier process as abandoned. They keep counting at their reserved amount. */
  abandonStale() {
    this.#db.prepare("UPDATE usage_events SET status = 'abandoned', settled_at = ? WHERE status = 'reserved'").run(this.#clock());
  }

  spent(owner: string, since: number) {
    const row = this.#db.prepare(`SELECT COALESCE(SUM(${charged}), 0) AS usd, COUNT(*) AS count FROM usage_events
      WHERE owner = ? AND created_at >= ?`).get(owner, since) as { usd: number; count: number };
    return row;
  }

  reserve(request: {
    owner: string;
    kind: ReservationKind;
    provider: string;
    model: string;
    estimateUsd: number;
    detail?: string;
  }): Reservation {
    if (!Number.isFinite(request.estimateUsd) || request.estimateUsd < 0) throw new Error("Invalid cost estimate");
    return transaction(this.#db, () => {
      const now = this.#clock();
      const inFlight = (this.#db.prepare("SELECT COUNT(*) AS count FROM usage_events WHERE owner = ? AND kind = ? AND status = 'reserved'")
        .get(request.owner, request.kind) as { count: number }).count;
      // News refreshes run one at a time, like lessons: each can search the web several times.
      const concurrency = request.kind === "lesson" || request.kind === "news" || request.kind === "story" ? this.#limits.concurrentLessons : this.#limits.concurrentSpeech;
      if (inFlight >= concurrency) {
        return { ok: false as const, code: "BUSY" as const, message: "Another request of this kind is still running. Try again shortly." };
      }
      if (request.kind === "lesson") {
        const lessons = (this.#db.prepare("SELECT COUNT(*) AS count FROM usage_events WHERE owner = ? AND kind = 'lesson' AND created_at >= ?")
          .get(request.owner, dayStart(now)) as { count: number }).count;
        if (lessons >= this.#limits.dailyLessons) {
          return { ok: false as const, code: "LESSON_LIMIT" as const, message: `The daily limit of ${this.#limits.dailyLessons} lessons is reached.` };
        }
      }
      const today = this.spent(request.owner, dayStart(now)).usd;
      if (today + request.estimateUsd > this.#limits.dailyUsd) {
        return {
          ok: false as const,
          code: "BUDGET_DAILY" as const,
          message: `This request could cost up to $${request.estimateUsd.toFixed(3)}, which would exceed the daily limit of ` +
            `$${this.#limits.dailyUsd.toFixed(2)} ($${today.toFixed(3)} used today).${request.kind === "lesson" ? " Try a shorter lesson with fewer sentences." : ""}`,
        };
      }
      const month = this.spent(request.owner, monthStart(now)).usd;
      if (month + request.estimateUsd > this.#limits.monthlyUsd) {
        return {
          ok: false as const,
          code: "BUDGET_MONTHLY" as const,
          message: `This request would exceed the monthly limit of $${this.#limits.monthlyUsd.toFixed(2)} ($${month.toFixed(3)} used).${request.kind === "lesson" ? " Try a shorter lesson with fewer sentences." : ""}`,
        };
      }
      const id = randomUUID();
      this.#db.prepare(`INSERT INTO usage_events (id, owner, created_at, kind, provider, model, status, reserved_usd, detail)
        VALUES (?, ?, ?, ?, ?, ?, 'reserved', ?, ?)`).run(
        id, request.owner, now, request.kind, request.provider, request.model, request.estimateUsd, request.detail ?? "",
      );
      return { ok: true as const, id };
    });
  }

  /** Records the actual cost of a completed request. */
  settle(id: string, actualUsd: number, detail?: string) {
    this.#finish(id, "settled", actualUsd, detail);
  }

  /**
   * Records a failed request. Pass the known charge, 0 when the provider certainly did not charge (for example an
   * authentication error), or null when unknown, which counts the full reservation.
   */
  fail(id: string, actualUsd: number | null, detail?: string) {
    this.#finish(id, "failed", actualUsd, detail);
  }

  #finish(id: string, status: "settled" | "failed", actualUsd: number | null, detail?: string) {
    this.#db.prepare(`UPDATE usage_events SET status = ?, actual_usd = ?, settled_at = ?, detail = COALESCE(?, detail)
      WHERE id = ? AND status = 'reserved'`).run(status, actualUsd, this.#clock(), detail ?? null, id);
  }

  summary(owner: string): Omit<UsageSummary, "ai" | "durableStorage" | "audioCache"> {
    const now = this.#clock();
    const byKind = this.#db.prepare(`SELECT kind, provider, COALESCE(SUM(${charged}), 0) AS usd, COUNT(*) AS count FROM usage_events
      WHERE owner = ? AND created_at >= ? GROUP BY kind, provider ORDER BY usd DESC`).all(owner, monthStart(now)) as {
      kind: string; provider: string; usd: number; count: number;
    }[];
    const recent = this.#db.prepare(`SELECT id, created_at, kind, provider, model, status, reserved_usd, actual_usd, detail
      FROM usage_events WHERE owner = ? ORDER BY created_at DESC LIMIT 50`).all(owner) as {
      id: string; created_at: number; kind: string; provider: string; model: string; status: string;
      reserved_usd: number; actual_usd: number | null; detail: string;
    }[];
    return {
      today: this.spent(owner, dayStart(now)),
      month: this.spent(owner, monthStart(now)),
      limits: { dailyUsd: this.#limits.dailyUsd, monthlyUsd: this.#limits.monthlyUsd, dailyLessons: this.#limits.dailyLessons },
      byKind: byKind.map(row => ({ ...row })),
      recent: recent.map(row => ({
        id: row.id,
        createdAt: new Date(row.created_at).toISOString(),
        kind: row.kind,
        provider: row.provider,
        model: row.model,
        status: row.status,
        reservedUsd: row.reserved_usd,
        actualUsd: row.actual_usd,
        detail: row.detail,
      })),
    };
  }
}
