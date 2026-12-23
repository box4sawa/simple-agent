import type { JobPosting } from './types.js';

interface NfjPlace {
  city?: string;
}

interface NfjPosting {
  id: string;
  name?: string; // Company name
  title: string;
  url: string;
  technology?: string;
  seniority?: string[];
  posted?: number;
  location?: {
    places?: NfjPlace[];
    fullyRemote?: boolean;
    type?: string;
  };
  salary?: {
    from?: number;
    to?: number;
    currency?: string;
    type?: string;
    period?: string;
  };
  tiles?: {
    values?: Array<{ value?: string }>;
  };
}

interface NfjSearchResponse {
  postings?: NfjPosting[];
}

function formatNfjSalary(salary?: NfjPosting['salary']): string | undefined {
  if (!salary || (!salary.from && !salary.to)) return undefined;
  const currency = salary.currency || 'PLN';
  const type = salary.type ? ` (${salary.type})` : '';
  if (salary.from && salary.to && salary.from !== salary.to) {
    return `${salary.from}–${salary.to} ${currency}${type}`;
  }
  return `${salary.from ?? salary.to} ${currency}${type}`;
}

export function mapNfjPosting(posting: NfjPosting): JobPosting {
  const cities =
    posting.location?.places
      ?.map((p) => p.city)
      .filter((c): c is string => Boolean(c)) ?? [];

  const location =
    cities.length > 0
      ? cities.join(', ')
      : posting.location?.fullyRemote
        ? 'Remote'
        : 'Poland';

  const tags =
    posting.tiles?.values
      ?.map((t) => t.value)
      .filter((v): v is string => Boolean(v)) ?? [];

  if (posting.technology && !tags.includes(posting.technology)) {
    tags.unshift(posting.technology);
  }

  return {
    id: `nofluffjobs:${posting.id}`,
    source: 'nofluffjobs',
    title: posting.title,
    company: posting.name || 'Unknown',
    location,
    workplaceType: posting.location?.type,
    salary: formatNfjSalary(posting.salary),
    url: `https://nofluffjobs.com/pl/job/${posting.url}`,
    tags,
    seniority: posting.seniority?.join(', '),
    publishedAt: posting.posted ? new Date(posting.posted).toISOString() : undefined,
  };
}

export async function fetchNoFluffJobs(): Promise<JobPosting[]> {
  const endpoint =
    'https://nofluffjobs.com/api/search/posting?withSalaryMatch=true&pageTo=1&pageSize=50&salaryCurrency=PLN&salaryPeriod=month&region=pl';

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
    body: JSON.stringify({
      criteriaSearch: {
        category: ['testing'],
        city: ['krakow'],
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    throw new Error(`NoFluffJobs returned HTTP ${response.status}`);
  }

  const data = (await response.json()) as NfjSearchResponse;
  return (data.postings ?? []).map(mapNfjPosting);
}
