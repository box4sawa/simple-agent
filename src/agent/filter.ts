import type { AppConfig } from '../config.js';
import type { AgentInstructions } from '../instructions.js';
import type { JobPosting } from '../scrapers/types.js';

export interface EvaluatedJob {
  job: JobPosting;
  isRelevant: boolean;
  reason: string;
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l');
}

export function evaluateJobDeterministic(
  job: JobPosting,
  instructions: AgentInstructions
): EvaluatedJob {
  const titleNorm = normalizeText(job.title);
  const seniorityNorm = normalizeText(job.seniority ?? '');
  const locationNorm = normalizeText(job.location);
  const tagsNorm = normalizeText(job.tags.join(' '));

  for (const kw of instructions.excludeKeywords) {
    const kwNorm = normalizeText(kw);
    if (kwNorm && (titleNorm.includes(kwNorm) || seniorityNorm.includes(kwNorm))) {
      return {
        job,
        isRelevant: false,
        reason: `Excluded by keyword: "${kw}"`,
      };
    }
  }

  const locationMatched =
    instructions.locations.some((loc) => locationNorm.includes(normalizeText(loc))) ||
    (instructions.includeRemoteInPoland &&
      normalizeText(job.workplaceType ?? '') === 'remote');

  if (!locationMatched) {
    return {
      job,
      isRelevant: false,
      reason: `Location "${job.location}" does not match ${instructions.locations.join(', ')}`,
    };
  }

  const roleMatched = instructions.roles.some((role) => {
    const roleNorm = normalizeText(role);
    return titleNorm.includes(roleNorm) || tagsNorm.includes(roleNorm);
  });

  if (!roleMatched) {
    return {
      job,
      isRelevant: false,
      reason: `Title/tags do not match target roles (${instructions.roles.join(', ')})`,
    };
  }

  return {
    job,
    isRelevant: true,
    reason: `Matches QA role and location (${job.location})`,
  };
}

interface LlmBatchResponse {
  results?: Array<{
    id: string;
    relevant: boolean;
    reason?: string;
  }>;
}

const LLM_BATCH_SIZE = 20;

async function evaluateBatchWithLlm(
  jobs: JobPosting[],
  instructions: AgentInstructions,
  config: Pick<AppConfig, 'llmApiKey' | 'llmBaseUrl' | 'llmModel'>
): Promise<EvaluatedJob[]> {
  try {
    const payloadJobs = jobs.map((j) => ({
      id: j.id,
      source: j.source,
      title: j.title,
      company: j.company,
      location: j.location,
      workplaceType: j.workplaceType,
      salary: j.salary,
      seniority: j.seniority,
      tags: j.tags,
    }));

    const baseUrl = config.llmBaseUrl.replace(/\/+$/, '');
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.llmApiKey}`,
      },
      body: JSON.stringify({
        model: config.llmModel,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You are a job-filtering agent. Evaluate each job strictly against the user instructions. ' +
              'Return JSON: {"results":[{"id":"...","relevant":true|false,"reason":"short reason in Russian"}]}.\n\n' +
              instructions.rawMarkdown,
          },
          {
            role: 'user',
            content: JSON.stringify({ jobs: payloadJobs }),
          },
        ],
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) {
      throw new Error(`LLM API returned HTTP ${response.status}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('Empty LLM response');
    }

    const parsed = JSON.parse(content) as LlmBatchResponse;
    const byId = new Map((parsed.results ?? []).map((r) => [r.id, r]));

    return jobs.map((job) => {
      const llmDecision = byId.get(job.id);
      if (!llmDecision) {
        return evaluateJobDeterministic(job, instructions);
      }
      return {
        job,
        isRelevant: Boolean(llmDecision.relevant),
        reason: llmDecision.reason || 'Evaluated by LLM',
      };
    });
  } catch (error) {
    console.warn(
      `[filter] LLM evaluation failed for batch of ${jobs.length} (${error instanceof Error ? error.message : String(error)}), falling back to deterministic rules.`
    );
    return jobs.map((job) => evaluateJobDeterministic(job, instructions));
  }
}

export async function evaluateJobs(
  jobs: JobPosting[],
  instructions: AgentInstructions,
  config: Pick<AppConfig, 'llmApiKey' | 'llmBaseUrl' | 'llmModel'>
): Promise<EvaluatedJob[]> {
  if (jobs.length === 0) return [];

  if (!config.llmApiKey) {
    return jobs.map((job) => evaluateJobDeterministic(job, instructions));
  }

  const results: EvaluatedJob[] = [];
  for (let i = 0; i < jobs.length; i += LLM_BATCH_SIZE) {
    const batch = jobs.slice(i, i + LLM_BATCH_SIZE);
    results.push(...(await evaluateBatchWithLlm(batch, instructions, config)));
  }
  return results;
}
