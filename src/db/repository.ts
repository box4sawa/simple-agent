import type Database from 'better-sqlite3';

export interface SeenJobRecord {
  id: string;
  source: string;
  title: string;
  company: string;
  location: string;
  salary?: string;
  url: string;
  isRelevant: boolean;
  reason?: string;
  firstSeenAt?: string;
  notifiedAt?: string | null;
}

export interface RunSummary {
  startedAt: string;
  finishedAt: string;
  fetchedCount: number;
  newCount: number;
  notifiedCount: number;
  status: 'success' | 'partial' | 'error';
  error?: string;
}

export class JobRepository {
  private readonly hasJobStmt: Database.Statement<[string], { 1: number }>;
  private readonly insertJobStmt: Database.Statement<{
    id: string;
    source: string;
    title: string;
    company: string;
    location: string;
    salary: string | null;
    url: string;
    isRelevant: number;
    reason: string | null;
    firstSeenAt: string;
    notifiedAt: string | null;
  }>;
  private readonly markNotifiedStmt: Database.Statement<{ id: string; notifiedAt: string }>;
  private readonly insertRunStmt: Database.Statement<{
    startedAt: string;
    finishedAt: string;
    fetchedCount: number;
    newCount: number;
    notifiedCount: number;
    status: string;
    error: string | null;
  }>;

  constructor(private readonly db: Database.Database) {
    this.hasJobStmt = db.prepare('SELECT 1 FROM seen_jobs WHERE id = ? LIMIT 1');
    this.insertJobStmt = db.prepare(`
      INSERT OR IGNORE INTO seen_jobs (
        id, source, title, company, location, salary, url,
        is_relevant, reason, first_seen_at, notified_at
      ) VALUES (
        @id, @source, @title, @company, @location, @salary, @url,
        @isRelevant, @reason, @firstSeenAt, @notifiedAt
      )
    `);
    this.markNotifiedStmt = db.prepare(
      'UPDATE seen_jobs SET notified_at = @notifiedAt WHERE id = @id'
    );
    this.insertRunStmt = db.prepare(`
      INSERT INTO runs (
        started_at, finished_at, fetched_count, new_count, notified_count, status, error
      ) VALUES (
        @startedAt, @finishedAt, @fetchedCount, @newCount, @notifiedCount, @status, @error
      )
    `);
  }

  hasJob(id: string): boolean {
    return this.hasJobStmt.get(id) !== undefined;
  }

  saveJob(job: SeenJobRecord): void {
    this.insertJobStmt.run({
      id: job.id,
      source: job.source,
      title: job.title,
      company: job.company,
      location: job.location,
      salary: job.salary ?? null,
      url: job.url,
      isRelevant: job.isRelevant ? 1 : 0,
      reason: job.reason ?? null,
      firstSeenAt: job.firstSeenAt ?? new Date().toISOString(),
      notifiedAt: job.notifiedAt ?? null,
    });
  }

  markNotified(id: string, notifiedAt: string = new Date().toISOString()): void {
    this.markNotifiedStmt.run({ id, notifiedAt });
  }

  logRun(run: RunSummary): void {
    this.insertRunStmt.run({
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      fetchedCount: run.fetchedCount,
      newCount: run.newCount,
      notifiedCount: run.notifiedCount,
      status: run.status,
      error: run.error ?? null,
    });
  }

  countSeenJobs(): number {
    const row = this.db.prepare('SELECT COUNT(*) as cnt FROM seen_jobs').get() as { cnt: number };
    return row.cnt;
  }
}
