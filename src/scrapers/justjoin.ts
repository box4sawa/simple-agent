import type { JobPosting } from './types.js';

interface JustJoinEmploymentType {
  from?: number | null;
  to?: number | null;
  currency?: string;
  currencySource?: string;
  type?: string;
  unit?: string;
}

interface JustJoinRawOffer {
  slug?: string;
  title?: string;
  companyName?: string;
  city?: string;
  workplaceType?: string;
  experienceLevel?: string;
  requiredSkills?: string[];
  publishedAt?: string;
  employmentTypes?: JustJoinEmploymentType[];
  multilocation?: Array<{ city?: string; slug?: string }>;
}

function formatJustJoinSalary(employmentTypes?: JustJoinEmploymentType[]): string | undefined {
  if (!employmentTypes || employmentTypes.length === 0) return undefined;

  const preferred =
    employmentTypes.find((e) => e.currency?.toUpperCase() === 'PLN' && (e.from || e.to)) ??
    employmentTypes.find((e) => e.currencySource === 'original' && (e.from || e.to)) ??
    employmentTypes.find((e) => e.from || e.to);

  if (!preferred) return undefined;

  const from = preferred.from ? Math.round(preferred.from) : undefined;
  const to = preferred.to ? Math.round(preferred.to) : undefined;
  const currency = preferred.currency?.toUpperCase() || 'PLN';
  const type = preferred.type ? ` (${preferred.type})` : '';

  if (from && to && from !== to) {
    return `${from}–${to} ${currency}${type}`;
  }
  if (from || to) {
    return `${from ?? to} ${currency}${type}`;
  }
  return undefined;
}

export function extractJustJoinOffersFromHtml(html: string): JobPosting[] {
  const chunks: string[] = [];
  const pushRegex = /self\.__next_f\.push\(\[1,("(?:\\.|[^"\\])*")\]\)/g;

  for (const match of html.matchAll(pushRegex)) {
    const rawJsonStr = match[1];
    if (!rawJsonStr) continue;
    try {
      const decoded = JSON.parse(rawJsonStr) as string;
      chunks.push(decoded);
    } catch {
      // Skip malformed chunk
    }
  }

  const combined = chunks.join('\n');
  const seenSlugs = new Set<string>();
  const jobs: JobPosting[] = [];

  // Match JSON objects containing offer fields
  const offerRegex = /\{[^{}]*"slug":"([^"]+)","street":"[^"]*","title":"((?:\\.|[^"\\])*)"[^{}]*\}/g;

  // Fallback: walk occurrences of "requiredSkills": to parse full offer objects cleanly
  let searchFrom = 0;
  while (true) {
    const idx = combined.indexOf('"requiredSkills":', searchFrom);
    if (idx === -1) break;
    searchFrom = idx + 17;

    // Walk backwards from just before "requiredSkills": to find the opening '{' of this offer object
    let depth = 0;
    let start = -1;
    let inString = false;

    for (let i = idx - 1; i >= 0; i--) {
      const ch = combined[i];
      if (ch === '"' && !isEscaped(combined, i)) {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === '}') depth++;
      if (ch === '{') {
        if (depth === 0) {
          start = i;
          break;
        }
        depth--;
      }
    }

    if (start === -1) continue;

    // Walk forwards from start to find matching '}'
    depth = 0;
    inString = false;
    let escaped = false;
    let end = -1;
    for (let i = start; i < combined.length; i++) {
      const ch = combined[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\' && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === '{') depth++;
      if (ch === '}') {
        depth--;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }

    if (end === -1) continue;

    try {
      const offer = JSON.parse(combined.slice(start, end)) as JustJoinRawOffer;
      if (!offer.slug || !offer.title || seenSlugs.has(offer.slug)) continue;
      seenSlugs.add(offer.slug);

      const cities = offer.multilocation?.map((m) => m.city).filter(Boolean) as string[] | undefined;
      const location = offer.city || cities?.[0] || 'Kraków';

      jobs.push({
        id: `justjoin:${offer.slug}`,
        source: 'justjoin',
        title: offer.title,
        company: offer.companyName || 'Unknown',
        location: cities && cities.length > 1 ? `${location} (+${cities.length - 1})` : location,
        workplaceType: offer.workplaceType,
        salary: formatJustJoinSalary(offer.employmentTypes),
        url: `https://justjoin.it/job-offer/${offer.slug}`,
        tags: Array.isArray(offer.requiredSkills) ? offer.requiredSkills : [],
        seniority: offer.experienceLevel,
        publishedAt: offer.publishedAt,
      });
    } catch {
      // Ignore non-offer JSON fragments
    }
  }

  // Silence unused regex if not needed
  void offerRegex;

  return jobs;
}

function isEscaped(str: string, quoteIdx: number): boolean {
  let backslashes = 0;
  for (let i = quoteIdx - 1; i >= 0 && str[i] === '\\'; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

export async function fetchJustJoinJobs(): Promise<JobPosting[]> {
  const url = 'https://justjoin.it/job-offers/krakow/testing';
  const response = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml',
    },
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    throw new Error(`JustJoin returned HTTP ${response.status}`);
  }

  const html = await response.text();
  return extractJustJoinOffersFromHtml(html);
}
