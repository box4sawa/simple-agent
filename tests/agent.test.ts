import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateJobDeterministic, evaluateJobs } from '../src/agent/filter.js';
import { openDatabase } from '../src/db/client.js';
import { JobRepository } from '../src/db/repository.js';
import { parseInstructionsMarkdown } from '../src/instructions.js';
import { escapeHtml, formatJobTelegramMessage } from '../src/notify/telegram.js';
import { extractJustJoinOffersFromHtml } from '../src/scrapers/justjoin.js';
import { mapNfjPosting } from '../src/scrapers/nofluffjobs.js';
import { extractLinkedInJobsFromHtml } from '../src/scrapers/linkedin.js';
import type { JobPosting } from '../src/scrapers/types.js';

test('parseInstructionsMarkdown parses frontmatter lists and flags', () => {
  const md = `---
roles:
  - QA
  - SDET
locations:
  - Krakow
  - Kraków
include_remote_in_poland: false
exclude_keywords:
  - intern
---
# Instructions`;

  const parsed = parseInstructionsMarkdown(md);
  assert.deepEqual(parsed.roles, ['QA', 'SDET']);
  assert.deepEqual(parsed.locations, ['Krakow', 'Kraków']);
  assert.equal(parsed.includeRemoteInPoland, false);
  assert.deepEqual(parsed.excludeKeywords, ['intern']);
});

test('JobRepository deduplicates seen jobs and tracks notifications', () => {
  const db = openDatabase(':memory:');
  try {
    const repo = new JobRepository(db);
    assert.equal(repo.hasJob('justjoin:qa-1'), false);

    repo.saveJob({
      id: 'justjoin:qa-1',
      source: 'justjoin',
      title: 'QA Engineer',
      company: 'Acme',
      location: 'Kraków',
      salary: '12000–16000 PLN',
      url: 'https://justjoin.it/job-offer/qa-1',
      isRelevant: true,
      reason: 'Matches QA in Kraków',
    });

    assert.equal(repo.hasJob('justjoin:qa-1'), true);
    assert.equal(repo.countSeenJobs(), 1);

    repo.markNotified('justjoin:qa-1', '2026-12-23T16:00:00.000Z');
    const row = db
      .prepare('SELECT notified_at FROM seen_jobs WHERE id = ?')
      .get('justjoin:qa-1') as { notified_at: string | null };
    assert.equal(row.notified_at, '2026-12-23T16:00:00.000Z');
  } finally {
    db.close();
  }
});

test('evaluateJobDeterministic filters by role, location, and exclusions', () => {
  const instructions = parseInstructionsMarkdown(`---
roles:
  - QA
  - Test
locations:
  - Krakow
  - Kraków
exclude_keywords:
  - intern
---`);

  const validJob: JobPosting = {
    id: 'nfj:1',
    source: 'nofluffjobs',
    title: 'Senior QA Automation Engineer',
    company: 'TechCorp',
    location: 'Kraków',
    url: 'https://nofluffjobs.com/pl/job/1',
    tags: ['Playwright', 'TypeScript'],
  };

  const internJob: JobPosting = { ...validJob, id: 'nfj:2', title: 'QA Intern' };
  const wrongCityJob: JobPosting = { ...validJob, id: 'nfj:3', location: 'Warszawa' };
  const wrongRoleJob: JobPosting = { ...validJob, id: 'nfj:4', title: 'SAP Data Manager', tags: ['SAP'] };

  assert.equal(evaluateJobDeterministic(validJob, instructions).isRelevant, true);
  assert.equal(evaluateJobDeterministic(internJob, instructions).isRelevant, false);
  assert.equal(evaluateJobDeterministic(wrongCityJob, instructions).isRelevant, false);
  assert.equal(evaluateJobDeterministic(wrongRoleJob, instructions).isRelevant, false);
});

test('evaluateJobs sends LLM requests in batches of 20', async () => {
  const instructions = parseInstructionsMarkdown(`---
roles:
  - QA
locations:
  - Krakow
---`);
  const jobs: JobPosting[] = Array.from({ length: 45 }, (_, i) => ({
    id: `nfj:${i}`,
    source: 'nofluffjobs',
    title: 'QA Engineer',
    company: 'Acme',
    location: 'Kraków',
    url: `https://nofluffjobs.com/pl/job/${i}`,
    tags: ['QA'],
  }));

  const originalFetch = globalThis.fetch;
  const batchSizes: number[] = [];
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
    const sent = (JSON.parse(payload.messages[1]!.content) as { jobs: Array<{ id: string }> }).jobs;
    batchSizes.push(sent.length);
    const results = sent.map((j) => ({ id: j.id, relevant: true, reason: 'ok' }));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ results }) } }] }), {
      status: 200,
    });
  }) as typeof fetch;

  try {
    const evaluated = await evaluateJobs(jobs, instructions, {
      llmApiKey: 'test-key',
      llmBaseUrl: 'https://llm.example/v1',
      llmModel: 'test-model',
    });
    assert.deepEqual(batchSizes, [20, 20, 5]);
    assert.equal(evaluated.length, 45);
    assert.ok(evaluated.every((e) => e.isRelevant && e.reason === 'ok'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('formatJobTelegramMessage escapes HTML special characters', () => {
  const job: JobPosting = {
    id: 'justjoin:1',
    source: 'justjoin',
    title: 'QA <Lead> & SDET',
    company: 'R&D Corp',
    location: 'Kraków',
    salary: '15000–20000 PLN',
    url: 'https://justjoin.it/job-offer/1',
    tags: ['Playwright', 'TS'],
  };

  assert.equal(escapeHtml('<script>&'), '&lt;script&gt;&amp;');
  const msg = formatJobTelegramMessage(job, 'Matches <QA>');
  assert.ok(msg.includes('<b>QA &lt;Lead&gt; &amp; SDET</b>'));
  assert.ok(msg.includes('R&amp;D Corp'));
  assert.ok(msg.includes('Matches &lt;QA&gt;'));
});

test('extractJustJoinOffersFromHtml and mapNfjPosting parse payloads', () => {
  const embedded = JSON.stringify({
    slug: 'acme-qa-krakow',
    title: 'QA Engineer',
    companyName: 'Acme',
    city: 'Kraków',
    workplaceType: 'hybrid',
    experienceLevel: 'mid',
    requiredSkills: ['Playwright', 'SQL'],
    employmentTypes: [{ from: 10000, to: 15000, currency: 'PLN', type: 'b2b' }],
  });
  const html = `<script>self.__next_f.push([1,${JSON.stringify(embedded)}])</script>`;
  const jjJobs = extractJustJoinOffersFromHtml(html);
  assert.equal(jjJobs.length, 1);
  assert.equal(jjJobs[0]?.id, 'justjoin:acme-qa-krakow');
  assert.equal(jjJobs[0]?.salary, '10000–15000 PLN (b2b)');

  const nfjJob = mapNfjPosting({
    id: 'qa-gft-1',
    name: 'GFT',
    title: 'QA Engineer',
    url: 'qa-gft-1',
    technology: 'Java',
    location: { places: [{ city: 'Kraków' }], type: 'hybrid' },
    salary: { from: 15000, to: 20000, currency: 'PLN', type: 'permanent' },
    tiles: { values: [{ value: 'Selenium' }] },
  });
  assert.equal(nfjJob.id, 'nofluffjobs:qa-gft-1');
  assert.deepEqual(nfjJob.tags, ['Java', 'Selenium']);
});

test('extractLinkedInJobsFromHtml parses search cards and normalizes location', () => {
  const html = `
<div class="base-card job-search-card" data-entity-urn="urn:li:jobPosting:111"><h3 class="base-search-card__title">
  QA Lead &amp; SDET
</h3><h4 class="base-search-card__subtitle"><a href="https://www.linkedin.com/company/acme">Acme &amp; Co</a></h4>
<span class="job-search-card__location">
  Cracow, Małopolskie, Poland
</span><time datetime="2026-12-23">1 day ago</time></div>
<div class="base-card job-search-card" data-entity-urn="urn:li:jobPosting:111"><h3 class="base-search-card__title">Duplicate</h3></div>
<div class="base-card job-search-card" data-entity-urn="urn:li:jobPosting:222"><h3 class="base-search-card__title">Principal QA</h3></div>`;

  const jobs = extractLinkedInJobsFromHtml(html);
  assert.equal(jobs.length, 2);
  assert.deepEqual(
    { id: jobs[0]?.id, title: jobs[0]?.title, company: jobs[0]?.company, location: jobs[0]?.location, publishedAt: jobs[0]?.publishedAt },
    {
      id: 'linkedin:111',
      title: 'QA Lead & SDET',
      company: 'Acme & Co',
      location: 'Kraków, Małopolskie, Poland',
      publishedAt: '2026-12-23',
    }
  );
  assert.equal(jobs[0]?.url, 'https://www.linkedin.com/jobs/view/111');
  assert.equal(jobs[1]?.company, 'Unknown');
  assert.equal(jobs[1]?.location, 'Kraków');
});
