import { evaluateJobs } from './agent/filter.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/client.js';
import { JobRepository } from './db/repository.js';
import { loadInstructions } from './instructions.js';
import { formatJobTelegramMessage, sendTelegramMessage, sleep } from './notify/telegram.js';
import { fetchJustJoinJobs } from './scrapers/justjoin.js';
import { fetchLinkedInJobs } from './scrapers/linkedin.js';
import { fetchNoFluffJobs } from './scrapers/nofluffjobs.js';
import type { JobPosting, JobSource, ScraperResult } from './scrapers/types.js';

async function collectAllJobs(): Promise<ScraperResult[]> {
  const scrapers: Array<{ source: JobSource; fetch: () => Promise<JobPosting[]> }> = [
    { source: 'justjoin', fetch: fetchJustJoinJobs },
    { source: 'nofluffjobs', fetch: fetchNoFluffJobs },
    { source: 'linkedin', fetch: fetchLinkedInJobs },
  ];

  const tasks = scrapers.map(({ source, fetch }) =>
    fetch()
      .then((jobs): ScraperResult => ({ source, jobs }))
      .catch((err): ScraperResult => ({
        source,
        jobs: [],
        error: err instanceof Error ? err.message : String(err),
      }))
  );

  return Promise.all(tasks);
}

async function main(): Promise<void> {
  const startedAt = new Date().toISOString();
  const config = loadConfig();
  const instructions = await loadInstructions(config.instructionsPath);

  const db = openDatabase(config.dbPath);
  const repo = new JobRepository(db);

  let fetchedCount = 0;
  let newCount = 0;
  let notifiedCount = 0;
  const errors: string[] = [];

  try {
    console.log(
      `[agent] Starting run (dryRun=${config.dryRun}, seedMode=${config.seedMode}, seenInDb=${repo.countSeenJobs()})`
    );

    const results = await collectAllJobs();
    const allJobs: JobPosting[] = [];

    for (const res of results) {
      if (res.error) {
        console.error(`[scraper:${res.source}] Error: ${res.error}`);
        errors.push(`${res.source}: ${res.error}`);
      } else {
        console.log(`[scraper:${res.source}] Fetched ${res.jobs.length} jobs`);
        allJobs.push(...res.jobs);
      }
    }

    fetchedCount = allJobs.length;
    const unseenJobs = allJobs.filter((job) => !repo.hasJob(job.id));
    newCount = unseenJobs.length;
    console.log(`[agent] New unseen jobs: ${newCount} / ${fetchedCount}`);

    const evaluated = await evaluateJobs(unseenJobs, instructions, config);

    for (const item of evaluated) {
      repo.saveJob({
        id: item.job.id,
        source: item.job.source,
        title: item.job.title,
        company: item.job.company,
        location: item.job.location,
        salary: item.job.salary,
        url: item.job.url,
        isRelevant: item.isRelevant,
        reason: item.reason,
      });
    }

    const relevantNewJobs = evaluated.filter((item) => item.isRelevant);
    console.log(`[agent] Relevant new jobs: ${relevantNewJobs.length}`);

    if (config.seedMode) {
      console.log('[agent] Seed mode enabled: saved all jobs to SQLite without sending Telegram notifications.');
    } else {
      const toNotify = relevantNewJobs.slice(0, config.maxNotificationsPerRun);

      for (const item of toNotify) {
        const message = formatJobTelegramMessage(item.job, item.reason);

        if (config.dryRun) {
          console.log(`\n--- [DRY_RUN] Telegram message ---\n${message}\n`);
          notifiedCount++;
        } else {
          await sendTelegramMessage(config.telegramBotToken, config.telegramChatId, message);
          repo.markNotified(item.job.id);
          notifiedCount++;
          await sleep(350);
        }
      }

      if (relevantNewJobs.length > toNotify.length) {
        console.log(
          `[agent] Notification cap reached (${config.maxNotificationsPerRun}). Remaining ${
            relevantNewJobs.length - toNotify.length
          } jobs saved as seen.`
        );
      }
    }

    const status =
      errors.length === 0 ? 'success' : errors.length < results.length ? 'partial' : 'error';

    repo.logRun({
      startedAt,
      finishedAt: new Date().toISOString(),
      fetchedCount,
      newCount,
      notifiedCount,
      status,
      error: errors.length > 0 ? errors.join('; ') : undefined,
    });

    if (status === 'error') {
      process.exitCode = 1;
    }
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error('[agent] Fatal error:', err);
  process.exitCode = 1;
});
