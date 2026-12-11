import { createHash, randomBytes } from "node:crypto";
import type { Database } from "../db.ts";

// Server-side sessions. The cookie carries a random 256-bit token; the database stores only its SHA-256 hash, so a
// leaked database file does not reveal usable session tokens. Sessions slide: each use extends them, up to a fixed
// lifetime, so the installed app does not ask the owner to sign in during a commute.

export const sessionLifetimeMs = 90 * 24 * 60 * 60 * 1000;
const slideAfterMs = 24 * 60 * 60 * 1000;

/** The single owner of the initial version. Future accounts replace this with real user identifiers. */
export const ownerId = "owner";

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function createSession(db: Database, owner: string, now = Date.now()) {
  const token = randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO sessions (id_hash, owner, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?)")
    .run(hashToken(token), owner, now, now, now + sessionLifetimeMs);
  return token;
}

/** The session's owner, or undefined for a missing, unknown or expired token. Extends a valid session. */
export function readSession(db: Database, token: string | undefined, now = Date.now()) {
  if (!token || token.length > 128) return undefined;
  const id = hashToken(token);
  const row = db.prepare("SELECT owner, last_seen_at, expires_at FROM sessions WHERE id_hash = ?").get(id) as
    | { owner: string; last_seen_at: number; expires_at: number }
    | undefined;
  if (!row) return undefined;
  if (row.expires_at <= now) {
    db.prepare("DELETE FROM sessions WHERE id_hash = ?").run(id);
    return undefined;
  }
  if (now - row.last_seen_at > slideAfterMs) {
    db.prepare("UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id_hash = ?").run(now, now + sessionLifetimeMs, id);
  }
  return { owner: row.owner };
}

export function deleteSession(db: Database, token: string | undefined) {
  if (token) db.prepare("DELETE FROM sessions WHERE id_hash = ?").run(hashToken(token));
}

export function deleteExpiredSessions(db: Database, now = Date.now()) {
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
}
