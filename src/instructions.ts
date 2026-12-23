import fs from 'node:fs/promises';

export interface AgentInstructions {
  rawMarkdown: string;
  roles: string[];
  locations: string[];
  includeRemoteInPoland: boolean;
  excludeKeywords: string[];
}

function parseListField(frontmatter: string, key: string): string[] {
  const regex = new RegExp(`^${key}:\\s*\\n((?:\\s+-\\s+.*\\n?)*)`, 'm');
  const match = frontmatter.match(regex);
  if (!match?.[1]) return [];

  return match[1]
    .split('\n')
    .map((line) => line.replace(/^\s*-\s+/, '').trim())
    .filter(Boolean);
}

function parseBooleanField(frontmatter: string, key: string, defaultValue: boolean): boolean {
  const regex = new RegExp(`^${key}:\\s*(true|false)\\s*$`, 'im');
  const match = frontmatter.match(regex);
  if (!match?.[1]) return defaultValue;
  return match[1].toLowerCase() === 'true';
}

export function parseInstructionsMarkdown(rawMarkdown: string): AgentInstructions {
  const fmMatch = rawMarkdown.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
  const frontmatter = fmMatch?.[1] ?? '';

  const roles = parseListField(frontmatter, 'roles');
  const locations = parseListField(frontmatter, 'locations');
  const excludeKeywords = parseListField(frontmatter, 'exclude_keywords');
  const includeRemoteInPoland = parseBooleanField(frontmatter, 'include_remote_in_poland', false);

  return {
    rawMarkdown,
    roles: roles.length > 0 ? roles : ['QA', 'Quality Assurance', 'Test', 'SDET'],
    locations: locations.length > 0 ? locations : ['Krakow', 'Kraków'],
    includeRemoteInPoland,
    excludeKeywords,
  };
}

export async function loadInstructions(filePath: string): Promise<AgentInstructions> {
  const rawMarkdown = await fs.readFile(filePath, 'utf-8');
  return parseInstructionsMarkdown(rawMarkdown);
}
