import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export function openDatabase(dbPath: string): Database.Database {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  // Keep a single self-contained .db file so GitHub Actions can commit it cleanly
  db.pragma('journal_mode = DELETE');

  db.exec(`
    CREATE TABLE IF NOT EXISTS seen_jobs (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      title TEXT NOT NULL,
      company TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      salary TEXT,
      url TEXT NOT NULL,
      is_relevant INTEGER NOT NULL,
      reason TEXT,
      first_seen_at TEXT NOT NULL,
      notified_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_seen_jobs_source ON seen_jobs(source);
    CREATE INDEX IF NOT EXISTS idx_seen_jobs_notified ON seen_jobs(notified_at);

    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      fetched_count INTEGER NOT NULL DEFAULT 0,
      new_count INTEGER NOT NULL DEFAULT 0,
      notified_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      error TEXT
    );
  `);

  return db;
}
