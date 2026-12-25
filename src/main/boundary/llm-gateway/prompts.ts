import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { err, ok, type Result } from '../../../shared/contracts/result';
import type { PromptId } from '../../../shared/contracts/settings';
import { createLogger } from '../../../shared/logger/index';

const logger = createLogger('llm-gateway');
// Resolve relative to module URL so built-in prompts load regardless of process.cwd().
const DEFAULT_PROMPTS_DIR = fileURLToPath(new URL('../../../../prompts', import.meta.url));
const PLACEHOLDER_PATTERN = /\{\{(\w+)\}\}/g;

export type ResolvedPrompt = Readonly<{ template: string; isCustomPrompt: boolean }>;

export const ALL_PROMPT_IDS: readonly PromptId[] = [
  'generate-expression',
  'generate-daily-word',
  'generate-glossary',
  'generate-ready-version',
  'generate-revision-exercise',
  'practice-essentials',
  'practice-ai-version',
  'rewrite-pass-a',
  'rewrite-pass-b',
  'refine-draft-matches',
] as const;

const readErr = (path: string, message: string) =>
  err({ code: 'FS_ARCHIVE_ERROR', action: 'read', path, message } as const);

export async function loadDefaultPrompt(
  promptId: PromptId,
  promptsDir?: string,
): Promise<Result<string>> {
  const filePath = join(promptsDir ?? DEFAULT_PROMPTS_DIR, `${promptId}.txt`);
  let content: string;
  try {
    content = await readFile(filePath, 'utf8');
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    logger.error('Failed to read built-in prompt template', {
      stage: promptId,
      path: filePath,
      detail,
      cause,
    });
    return readErr(filePath, `Failed to read prompt template ${promptId}: ${detail}`);
  }
  if (content.trim().length === 0) {
    logger.error('Built-in prompt template is empty', { stage: promptId, path: filePath });
    return readErr(filePath, `Built-in prompt template ${promptId} is empty`);
  }
  return ok(content);
}

export async function loadAllDefaultPrompts(
  promptsDir?: string,
): Promise<Result<Readonly<Record<PromptId, string>>>> {
  const loaded = await Promise.all(
    ALL_PROMPT_IDS.map(async (id) => [id, await loadDefaultPrompt(id, promptsDir)] as const),
  );
  const prompts = {} as Record<PromptId, string>;
  for (const [id, result] of loaded) {
    if (!result.ok) return result;
    prompts[id] = result.value;
  }
  return ok(prompts);
}

export async function resolvePromptTemplate(
  promptId: PromptId,
  customPrompts: Partial<Record<PromptId, string>>,
  promptsDir?: string,
): Promise<Result<ResolvedPrompt>> {
  const override = customPrompts[promptId];
  if (override !== undefined && override.trim().length > 0) {
    return ok({ template: override, isCustomPrompt: true });
  }
  const builtIn = await loadDefaultPrompt(promptId, promptsDir);
  return builtIn.ok ? ok({ template: builtIn.value, isCustomPrompt: false }) : builtIn;
}

function formatPlaceholderValue(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value) && value.every((item): item is string => typeof item === 'string')) {
    return value.join(', ');
  }
  return JSON.stringify(value);
}

export function renderPromptTemplate(
  template: string,
  input: Readonly<Record<string, unknown>>,
): string {
  return template.replace(PLACEHOLDER_PATTERN, (_match, key: string) =>
    formatPlaceholderValue(Object.hasOwn(input, key) ? input[key] : undefined),
  );
}
