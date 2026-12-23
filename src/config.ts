import 'dotenv/config';
import path from 'node:path';

export interface AppConfig {
  telegramBotToken: string;
  telegramChatId: string;
  llmApiKey?: string;
  llmBaseUrl: string;
  llmModel: string;
  instructionsPath: string;
  dbPath: string;
  dryRun: boolean;
  seedMode: boolean;
  maxNotificationsPerRun: number;
}

function parseBoolean(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value === '') return defaultValue;
  return value.toLowerCase() === 'true' || value === '1';
}

function parsePositiveInt(value: string | undefined, defaultValue: number): number {
  if (!value) return defaultValue;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultValue;
}

export function loadConfig(argv: string[] = process.argv.slice(2)): AppConfig {
  const dryRun = argv.includes('--dry-run') || parseBoolean(process.env.DRY_RUN, false);
  const seedMode = argv.includes('--seed') || parseBoolean(process.env.SEED_MODE, false);

  const telegramBotToken = process.env.TELEGRAM_BOT_TOKEN?.trim() ?? '';
  const telegramChatId = process.env.TELEGRAM_CHAT_ID?.trim() ?? '';

  if (!dryRun && !seedMode && (!telegramBotToken || !telegramChatId)) {
    throw new Error(
      'Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID. Set them in environment or run with --dry-run / --seed.'
    );
  }

  return {
    telegramBotToken,
    telegramChatId,
    llmApiKey: process.env.LLM_API_KEY?.trim() || undefined,
    llmBaseUrl: process.env.LLM_BASE_URL?.trim() || 'https://models.inference.ai.azure.com',
    llmModel: process.env.LLM_MODEL?.trim() || 'gpt-4o-mini',
    instructionsPath: path.resolve(process.env.INSTRUCTIONS_PATH?.trim() || 'instructions.md'),
    dbPath: path.resolve(process.env.DB_PATH?.trim() || 'data/jobs.db'),
    dryRun,
    seedMode,
    maxNotificationsPerRun: parsePositiveInt(process.env.MAX_NOTIFICATIONS_PER_RUN, 15),
  };
}
