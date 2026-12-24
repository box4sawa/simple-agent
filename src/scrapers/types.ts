export type JobSource = 'justjoin' | 'nofluffjobs' | 'linkedin';

export interface JobPosting {
  id: string;
  source: JobSource;
  title: string;
  company: string;
  location: string;
  workplaceType?: string;
  salary?: string;
  url: string;
  tags: string[];
  seniority?: string;
  publishedAt?: string;
}

export interface ScraperResult {
  source: JobSource;
  jobs: JobPosting[];
  error?: string;
}
