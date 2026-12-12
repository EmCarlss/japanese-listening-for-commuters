import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { openDatabase } from "../../server/db.ts";
import { UsageLedger } from "../../server/usage/ledger.ts";
import { openaiTextCost, Pricing, UnknownPriceError } from "../../server/usage/pricing.ts";

const limits = { dailyUsd: 1, monthlyUsd: 5, dailyLessons: 3, concurrentLessons: 1, concurrentSpeech: 2 };

describe("usage ledger", () => {
  test("reservations count against the daily limit until settled, and settle at the actual cost", () => {
    const ledger = new UsageLedger(openDatabase(":memory:"), limits);
    const first = ledger.reserve({ owner: "owner", kind: "speech", provider: "x", model: "m", estimateUsd: 0.6 });
    expect(first.ok).toBe(true);
    const second = ledger.reserve({ owner: "owner", kind: "speech", provider: "x", model: "m", estimateUsd: 0.6 });
    expect(second).toMatchObject({ ok: false, code: "BUDGET_DAILY" });
    if (first.ok) ledger.settle(first.id, 0.1);
    expect(ledger.reserve({ owner: "owner", kind: "speech", provider: "x", model: "m", estimateUsd: 0.6 }).ok).toBe(true);
    expect(ledger.summary("owner").today.usd).toBeCloseTo(0.7, 9);
  });

  test("concurrent requests of a kind are capped", () => {
    const ledger = new UsageLedger(openDatabase(":memory:"), limits);
    const reserve = () => ledger.reserve({ owner: "owner", kind: "speech", provider: "x", model: "m", estimateUsd: 0.01 });
    expect(reserve().ok).toBe(true);
    expect(reserve().ok).toBe(true);
    expect(reserve()).toMatchObject({ ok: false, code: "BUSY" });
  });

  test("failures count conservatively unless the provider certainly did not charge", () => {
    const ledger = new UsageLedger(openDatabase(":memory:"), limits);
    const unknown = ledger.reserve({ owner: "owner", kind: "speech", provider: "x", model: "m", estimateUsd: 0.2 });
    const none = ledger.reserve({ owner: "owner", kind: "speech", provider: "x", model: "m", estimateUsd: 0.3 });
    if (unknown.ok) ledger.fail(unknown.id, null);
    if (none.ok) ledger.fail(none.id, 0);
    expect(ledger.summary("owner").today.usd).toBeCloseTo(0.2, 9);
  });

  test("the daily lesson count is limited", () => {
    const ledger = new UsageLedger(openDatabase(":memory:"), { ...limits, concurrentLessons: 4 });
    for (let index = 0; index < 3; index++) {
      const reservation = ledger.reserve({ owner: "owner", kind: "lesson", provider: "x", model: "m", estimateUsd: 0 });
      if (reservation.ok) ledger.settle(reservation.id, 0);
    }
    expect(ledger.reserve({ owner: "owner", kind: "lesson", provider: "x", model: "m", estimateUsd: 0 })).toMatchObject({ ok: false, code: "LESSON_LIMIT" });
  });

  test("limits survive a restart, and reservations left by a crash keep counting", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "jlc-ledger-"));
    const file = path.join(dir, "app.sqlite");
    try {
      const before = new UsageLedger(openDatabase(file), limits);
      const settled = before.reserve({ owner: "owner", kind: "speech", provider: "x", model: "m", estimateUsd: 0.5 });
      if (settled.ok) before.settle(settled.id, 0.5);
      before.reserve({ owner: "owner", kind: "speech", provider: "x", model: "m", estimateUsd: 0.4 });
      const after = new UsageLedger(openDatabase(file), limits);
      after.abandonStale();
      expect(after.summary("owner").today.usd).toBeCloseTo(0.9, 9);
      expect(after.reserve({ owner: "owner", kind: "speech", provider: "x", model: "m", estimateUsd: 0.2 })).toMatchObject({ ok: false, code: "BUDGET_DAILY" });
      // The abandoned reservation no longer blocks concurrency.
      expect(after.reserve({ owner: "owner", kind: "speech", provider: "x", model: "m", estimateUsd: 0.05 }).ok).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("days and months reset by UTC calendar", () => {
    let now = Date.UTC(2026, 11, 31, 23, 0);
    const ledger = new UsageLedger(openDatabase(":memory:"), limits, () => now);
    const reservation = ledger.reserve({ owner: "owner", kind: "speech", provider: "x", model: "m", estimateUsd: 0.9 });
    if (reservation.ok) ledger.settle(reservation.id, 0.9);
    expect(ledger.reserve({ owner: "owner", kind: "speech", provider: "x", model: "m", estimateUsd: 0.2 }).ok).toBe(false);
    now = Date.UTC(2027, 0, 1, 0, 30);
    expect(ledger.reserve({ owner: "owner", kind: "speech", provider: "x", model: "m", estimateUsd: 0.2 }).ok).toBe(true);
  });
});

describe("pricing", () => {
  test("prices are configurable, scheduled changes apply, and unknown prices block requests", () => {
    const pricing = new Pricing({ "openai:custom:input": 3, "openai:custom:output": 6 });
    expect(pricing.price("openai:custom:input")).toBe(3);
    expect(pricing.price("gemini:gemini-3.8-flash-tts:audio_output", new Date("2026-12-31T12:00:00Z"))).toBe(9);
    expect(pricing.price("gemini:gemini-3.8-flash-tts:audio_output", new Date("2027-01-01T00:00:00Z"))).toBe(18);
    expect(() => pricing.require("openai:unknown-model:input")).toThrow(UnknownPriceError);
    expect(openaiTextCost(new Pricing(), "gpt-6-luna", { inputTokens: 1_000_000, outputTokens: 100_000, searchCalls: 3 })).toBeCloseTo(0.1 + 0.05 + 0.03, 9);
    // Reasoning tokens are already part of output_tokens; cached tokens are part of input_tokens.
    expect(openaiTextCost(new Pricing(), "gpt-6-luna", { inputTokens: 1_000_000, cachedInputTokens: 200_000, outputTokens: 100_000, searchCalls: 0 })).toBeCloseTo(0.8 * 0.1 + 0.2 * 0.01 + 0.05, 9);
    expect(openaiTextCost(new Pricing(), "gpt-6-luna", { inputTokens: 1_000_000, cachedInputTokens: 200_000, cacheWrite30mTokens: 100_000, cacheWrite12hTokens: 50_000, outputTokens: 100_000, searchCalls: 0 })).toBeCloseTo(0.65 * 0.1 + 0.2 * 0.01 + 0.1 * 0.125 + 0.05 * 0.25 + 0.05, 9);
    expect(() => openaiTextCost(new Pricing(), "gpt-6-luna", { inputTokens: 100, cachedInputTokens: 101, outputTokens: 0, searchCalls: 0 })).toThrow(/exceed/);
  });
});
