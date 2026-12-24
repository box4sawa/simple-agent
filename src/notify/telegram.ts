import type { JobPosting, JobSource } from '../scrapers/types.js';

const SOURCE_LABELS: Record<JobSource, string> = {
  justjoin: 'JustJoin.it',
  nofluffjobs: 'NoFluffJobs',
  linkedin: 'LinkedIn',
};

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatJobTelegramMessage(job: JobPosting, reason?: string): string {
  const sourceLabel = SOURCE_LABELS[job.source];
  const lines = [
    `<b>${escapeHtml(job.title)}</b>`,
    `🏢 ${escapeHtml(job.company)} · 📍 ${escapeHtml(job.location)}${
      job.workplaceType ? ` (${escapeHtml(job.workplaceType)})` : ''
    }`,
  ];

  if (job.salary) {
    lines.push(`💰 ${escapeHtml(job.salary)}`);
  }

  if (job.tags.length > 0) {
    lines.push(`🛠 ${escapeHtml(job.tags.slice(0, 6).join(', '))}`);
  }

  if (reason) {
    lines.push(`🤖 ${escapeHtml(reason)}`);
  }

  lines.push(`🔗 <a href="${escapeHtml(job.url)}">Открыть на ${sourceLabel}</a>`);
  return lines.join('\n');
}

export async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  htmlText: string
): Promise<void> {
  const endpoint = `https://api.telegram.org/bot${botToken}/sendMessage`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: htmlText,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Telegram API error ${response.status}: ${body}`);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
