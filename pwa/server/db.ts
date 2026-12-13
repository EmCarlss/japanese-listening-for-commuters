import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// The server's only durable state: sessions, sign-in attempts, the usage ledger, idempotency records for lesson
// generation and news refreshes (with their results for a day) and owner settings, including the key that signs
// verified news reports. Lessons themselves live on the learner's device. SQLite is built into Node, so this
// adds no dependency and no separate service; the file lives on the durable data volume.

const migrations: readonly string[] = [
  `
  CREATE TABLE sessions (
    id_hash TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE auth_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_hash TEXT NOT NULL,
    at INTEGER NOT NULL,
    success INTEGER NOT NULL
  );
  CREATE INDEX auth_attempts_at ON auth_attempts (at);
  CREATE TABLE usage_events (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('reserved', 'settled', 'failed', 'abandoned')),
    reserved_usd REAL NOT NULL,
    actual_usd REAL,
    detail TEXT NOT NULL DEFAULT '',
    settled_at INTEGER
  );
  CREATE INDEX usage_events_created ON usage_events (created_at);
  CREATE TABLE lesson_jobs (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    stage TEXT NOT NULL,
    result TEXT,
    error_code TEXT,
    error_message TEXT,
    cost_usd REAL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (owner, idempotency_key)
  );
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // 2: jobs of more than one kind share the job table (lesson generation, news refresh). Existing rows are lessons.
  `
  ALTER TABLE lesson_jobs ADD COLUMN kind TEXT NOT NULL DEFAULT 'lesson';
  `,
];

export type Database = DatabaseSync;

export function openDatabase(file: string): Database {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (let index = version; index < migrations.length; index++) {
    transaction(db, () => {
      db.exec(migrations[index]);
      db.exec(`PRAGMA user_version = ${index + 1}`);
    });
  }
  return db;
}

/** Runs `work` in an immediate transaction, so that concurrent writers serialize and checks stay valid. */
export function transaction<T>(db: Database, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function getSetting<T>(db: Database, key: string, fallback: T): T {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export function setSetting(db: Database, key: string, value: unknown) {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
    .run(key, JSON.stringify(value));
}
