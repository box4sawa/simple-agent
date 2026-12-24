import type { JobPosting } from './types.js';

const SEARCH_URL =
  'https://www.linkedin.com/jobs/search?keywords=QA&location=Krak%C3%B3w%2C%20Lesser%20Poland%20Voivodeship%2C%20Poland&f_TPR=r604800&sortBy=DD&position=1&pageNum=0';

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function decodeHtml(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function cleanText(html: string): string {
  return decodeHtml(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function matchText(block: string, pattern: RegExp): string | undefined {
  const value = pattern.exec(block)?.[1];
  return value ? cleanText(value) || undefined : undefined;
}

// LinkedIn often writes the English spelling "Cracow", which the Krakow/Kraków location filter would miss.
function normalizeLocation(location: string): string {
  return location.replace(/\bCracow\b/gi, 'Kraków');
}

export function extractLinkedInJobsFromHtml(html: string): JobPosting[] {
  // Each public search card starts with its job URN; split on it to isolate per-card markup.
  const cards = html.split('data-entity-urn="urn:li:jobPosting:').slice(1);
  const seenIds = new Set<string>();
  const jobs: JobPosting[] = [];

  for (const card of cards) {
    const jobId = /^(\d+)"/.exec(card)?.[1];
    if (!jobId || seenIds.has(jobId)) continue;

    const title = matchText(card, /<h3[^>]*base-search-card__title[^>]*>([\s\S]*?)<\/h3>/);
    if (!title) continue;
    seenIds.add(jobId);

    const company = matchText(card, /<h4[^>]*base-search-card__subtitle[^>]*>([\s\S]*?)<\/h4>/);
    const location = matchText(card, /<span class="job-search-card__location">([\s\S]*?)<\/span>/);
    const publishedAt = /<time[^>]*datetime="([^"]+)"/.exec(card)?.[1];

    jobs.push({
      id: `linkedin:${jobId}`,
      source: 'linkedin',
      title,
      company: company ?? 'Unknown',
      location: normalizeLocation(location ?? 'Kraków'),
      url: `https://www.linkedin.com/jobs/view/${jobId}`,
      tags: [],
      publishedAt,
    });
  }

  return jobs;
}

export async function fetchLinkedInJobs(): Promise<JobPosting[]> {
  const response = await fetch(SEARCH_URL, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    throw new Error(`LinkedIn returned HTTP ${response.status}`);
  }

  const html = await response.text();
  return extractLinkedInJobsFromHtml(html);
}
