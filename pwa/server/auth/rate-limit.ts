import { createHash } from "node:crypto";
import type { Database } from "../db.ts";

// Durable rate limiting of sign-in attempts. Limits survive restarts because attempts are stored in SQLite. With a
// single owner account, a global limit matters more than a per-client one, since an attacker can change addresses.
// Client addresses are stored only as salted hashes and are deleted after a day.

export const signInLimits = {
  perClient: { failures: 5, windowMs: 15 * 60 * 1000 },
  global: { failures: 20, windowMs: 60 * 60 * 1000 },
  retentionMs: 24 * 60 * 60 * 1000,
} as const;

export function clientHash(client: string) {
  return createHash("sha256").update(`jlc-sign-in:${client}`).digest("hex");
}

/** Milliseconds until another attempt is allowed, or 0 when the client may try now. */
export function signInDelay(db: Database, client: string, now = Date.now()) {
  db.prepare("DELETE FROM auth_attempts WHERE at < ?").run(now - signInLimits.retentionMs);
  const delay = (rows: { at: number }[], failures: number, windowMs: number) =>
    rows.length >= failures ? Math.max(0, rows[rows.length - failures].at + windowMs - now) : 0;
  const perClient = db.prepare("SELECT at FROM auth_attempts WHERE client_hash = ? AND success = 0 AND at > ? ORDER BY at")
    .all(clientHash(client), now - signInLimits.perClient.windowMs) as { at: number }[];
  const global = db.prepare("SELECT at FROM auth_attempts WHERE success = 0 AND at > ? ORDER BY at")
    .all(now - signInLimits.global.windowMs) as { at: number }[];
  return Math.max(
    delay(perClient, signInLimits.perClient.failures, signInLimits.perClient.windowMs),
    delay(global, signInLimits.global.failures, signInLimits.global.windowMs),
  );
}

export function recordSignIn(db: Database, client: string, success: boolean, now = Date.now()) {
  db.prepare("INSERT INTO auth_attempts (client_hash, at, success) VALUES (?, ?, ?)").run(clientHash(client), now, success ? 1 : 0);
  if (success) db.prepare("DELETE FROM auth_attempts WHERE client_hash = ? AND success = 0").run(clientHash(client));
}
