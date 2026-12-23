import { z } from 'zod';
import type { CallStructuredSuccess } from '../../../shared/contracts/prompts';
import { err, ok, type Result } from '../../../shared/contracts/result';
import type { PromptId } from '../../../shared/contracts/settings';
import { createLogger } from '../../../shared/logger/index';
import { renderPromptTemplate, resolvePromptTemplate } from './prompts';
import {
  generationError,
  generationTiming,
  httpFailure,
  invalidOutputMessage,
  type GenerationContext,
} from './generation-errors';
import { REPEATED_CLOZE_MESSAGE } from '../../../shared/contracts/prompts';

const logger = createLogger('llm-gateway');
const DEFAULT_TIMEOUT_MS = 60_000;
const REWRITE_TIMEOUT_MS = 180_000;
const DEFAULT_MODELS_TIMEOUT_MS = 15_000;
const TRAILING_SLASHES = /\/+$/;

const openAiEnvelopeSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
  usage: z.object({ total_tokens: z.number().int().nonnegative().optional() }).optional(),
});
const openAiModelsEnvelopeSchema = z.object({
  data: z.array(z.object({ id: z.string().trim().min(1) })),
});

type ChatMessage = Readonly<{
  role: 'user' | 'assistant';
  content:
    | string
    | readonly [{ type: 'text'; text: string }, { type: 'image_url'; image_url: { url: string } }];
}>;
type ValidatedConfig = Readonly<{ endpoint: string; apiKey: string; model: string }>;
type CompletionReply = Readonly<{ content: string; tokensUsed: number }>;
type CompletionRequest = ValidatedConfig & { generation?: GenerationContext } & Readonly<{
    messages: readonly ChatMessage[];
    timeoutMs: number;
    maxTokens?: number;
  }>;

export type LlmGatewayConfig = Readonly<{
  aiUrl: string;
  aiKey: string;
  aiModel: string;
  customPrompts?: Partial<Record<PromptId, string>>;
  promptsDir?: string;
  timeoutMs?: number;
}>;
export type ValidateAiApiInput = Readonly<{
  url: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
}>;
export type ValidateAiApiResult = Readonly<{ model: string; latencyMs: number }>;
type ProviderInput = Readonly<{
  url: string;
  apiKey: string;
  timeoutMs?: number;
}>;
export type ListAiModelsInput = ProviderInput;
export type ListAiModelsResult = Readonly<{ models: readonly string[] }>;

const unconfigured = (missing: 'aiUrl' | 'aiKey' | 'aiModel', message: string) =>
  err({ code: 'LLM_UNCONFIGURED', missing, message } as const);
const unreachable = (endpoint: string, message: string, statusCode?: number) =>
  err(
    statusCode !== undefined
      ? ({ code: 'LLM_UNREACHABLE', statusCode, endpoint, message } as const)
      : ({ code: 'LLM_UNREACHABLE', endpoint, message } as const),
  );

function isValidHttpUrl(rawUrl: string): boolean {
  if (rawUrl.length === 0 || !URL.canParse(rawUrl)) return false;
  const { protocol } = new URL(rawUrl);
  return protocol === 'http:' || protocol === 'https:';
}

function validateBaseCredentials(
  aiUrl: string,
  aiKey: string,
): Result<Readonly<{ baseUrl: string; apiKey: string }>> {
  const url = aiUrl.trim();
  if (!isValidHttpUrl(url)) return unconfigured('aiUrl', 'LLM API URL must be http or https');
  const apiKey = aiKey.trim();
  if (apiKey.length === 0) return unconfigured('aiKey', 'LLM API key is required');
  return ok({ baseUrl: url.replace(TRAILING_SLASHES, ''), apiKey });
}

function validateConfig(aiUrl: string, aiKey: string, aiModel: string): Result<ValidatedConfig> {
  const creds = validateBaseCredentials(aiUrl, aiKey);
  if (!creds.ok) return creds;
  const model = aiModel.trim();
  if (model.length === 0) return unconfigured('aiModel', 'LLM model name is required');
  return ok({
    endpoint: `${creds.value.baseUrl}/chat/completions`,
    apiKey: creds.value.apiKey,
    model,
  });
}

function buildRequestBody(req: CompletionRequest): string {
  const base = { model: req.model, temperature: 0, response_format: { type: 'json_object' } };
  return JSON.stringify(
    req.maxTokens !== undefined
      ? { ...base, max_tokens: req.maxTokens, messages: req.messages }
      : { ...base, messages: req.messages },
  );
}

function parseJsonBody(rawText: string, endpoint: string, statusCode: number): Result<unknown> {
  try {
    return ok(JSON.parse(rawText));
  } catch {
    return unreachable(endpoint, `LLM non-JSON body (HTTP ${String(statusCode)})`, statusCode);
  }
}

function parseOpenAiEnvelope(
  rawText: string,
  endpoint: string,
  statusCode: number,
): Result<CompletionReply> {
  const json = parseJsonBody(rawText, endpoint, statusCode);
  if (!json.ok) return json;
  const parsed = openAiEnvelopeSchema.safeParse(json.value);
  const firstChoice = parsed.success ? parsed.data.choices[0] : undefined;
  if (!parsed.success || firstChoice === undefined) {
    return unreachable(
      endpoint,
      `Malformed OpenAI envelope (HTTP ${String(statusCode)})`,
      statusCode,
    );
  }
  return ok({
    content: firstChoice.message.content,
    tokensUsed: parsed.data.usage?.total_tokens ?? 0,
  });
}

function parseModelsEnvelope(
  rawText: string,
  endpoint: string,
  statusCode: number,
): Result<ListAiModelsResult> {
  const json = parseJsonBody(rawText, endpoint, statusCode);
  if (!json.ok) return json;
  const parsed = openAiModelsEnvelopeSchema.safeParse(json.value);
  if (!parsed.success) {
    logger.warn('LLM endpoint returned malformed OpenAI models envelope', { statusCode });
    return unreachable(
      endpoint,
      `Malformed OpenAI models envelope (HTTP ${String(statusCode)})`,
      statusCode,
    );
  }
  const models = Array.from(new Set(parsed.data.data.map((m) => m.id))).sort((a, b) =>
    a.localeCompare(b),
  );
  return ok({ models });
}

async function fetchTextWithTimeout(
  endpoint: string,
  init: RequestInit,
  timeoutMs: number,
  generation?: GenerationContext,
): Promise<Result<Readonly<{ status: number; body: string }>>> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  let response: Response;
  let body: string;
  try {
    response = await globalThis.fetch(endpoint, { ...init, signal: controller.signal });
    body = await response.text();
  } catch (cause) {
    const timedOut = controller.signal.aborted;
    if (generation)
      return generationError(
        generation,
        endpoint,
        timedOut ? 'timeout' : 'network',
        undefined,
        cause,
      );
    logger.error('LLM HTTP request failed', { cause });
    return unreachable(
      endpoint,
      timedOut ? 'LLM request timed out.' : 'Could not connect to the AI service.',
    );
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    if (generation)
      return generationError(
        generation,
        endpoint,
        httpFailure(response.status, body),
        response.status,
      );
    logger.warn('LLM endpoint returned non-2xx HTTP status', { statusCode: response.status });
    return unreachable(endpoint, `LLM HTTP ${String(response.status)}`, response.status);
  }
  return ok({ status: response.status, body });
}

async function sendChatCompletion(req: CompletionRequest): Promise<Result<CompletionReply>> {
  const fetched = await fetchTextWithTimeout(
    req.endpoint,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${req.apiKey}`, 'Content-Type': 'application/json' },
      body: buildRequestBody(req),
    },
    req.timeoutMs,
    req.generation,
  );
  if (!fetched.ok) return fetched;
  const parsed = parseOpenAiEnvelope(fetched.value.body, req.endpoint, fetched.value.status);
  if (!parsed.ok && req.generation) {
    return generationError(req.generation, req.endpoint, 'response_format', fetched.value.status);
  }
  return parsed;
}

function parseStructuredContent<T>(
  content: string,
  schema: z.ZodType<T>,
  promptId: PromptId,
  attempt: 1 | 2,
  generation?: GenerationContext,
): Result<T> {
  const context = { attempt, ...(generation ? generationTiming(generation) : { stage: promptId }) };
  let parsed: unknown;
  try {
    // Strict W3 parsing: never strip fences; let invalid JSON trigger the single repair turn.
    parsed = JSON.parse(content);
  } catch {
    const msg = 'Invalid JSON. Return exactly one valid JSON object.';
    logger.warn('LLM output was not valid JSON', context);
    return err({ code: 'VALIDATION_ERROR', issues: [{ path: '', message: msg }], message: msg });
  }
  const validated = schema.safeParse(parsed);
  if (!validated.success) {
    const issues = validated.error.issues.map((i) => ({
      path: i.path.join('.'),
      message: i.message,
    }));
    const summary = issues
      .map((i) => `${i.path.length > 0 ? `${i.path}: ` : ''}${i.message}`)
      .join('; ');
    const message = summary.length > 0 ? summary : validated.error.message;
    logger.warn('LLM output failed response schema validation', context);
    return err({ code: 'VALIDATION_ERROR', issues, message });
  }
  return ok(validated.data);
}

const buildRepairPrompt = (validationError: string): string =>
  `Your previous response failed JSON/schema validation: ${validationError}. Reply with raw valid JSON only, with no markdown fences, matching the required schema.`;

function requestOptions(stage: PromptId, model: string, override?: number) {
  const rewrite = stage === 'rewrite-pass-a' || stage === 'rewrite-pass-b';
  const timeoutMs = override ?? (rewrite ? REWRITE_TIMEOUT_MS : DEFAULT_TIMEOUT_MS);
  if (rewrite || stage === 'generate-revision-exercise') {
    const generation: GenerationContext = { stage, model, timeoutMs, started: performance.now() };
    return { generation, timeoutMs };
  }
  return { timeoutMs };
}

function userMessage(text: string, imageUrl?: string): ChatMessage {
  if (imageUrl === undefined) return { role: 'user', content: text };
  return {
    role: 'user',
    content: [
      { type: 'text', text },
      { type: 'image_url', image_url: { url: imageUrl } },
    ],
  };
}

export async function callStructured<T>(
  promptId: PromptId,
  input: Readonly<Record<string, unknown>>,
  schema: z.ZodType<T>,
  config: LlmGatewayConfig,
  imageUrl?: string,
): Promise<Result<CallStructuredSuccess<T>>> {
  const cfg = validateConfig(config.aiUrl, config.aiKey, config.aiModel);
  if (!cfg.ok) return cfg;
  const resolved = await resolvePromptTemplate(
    promptId,
    config.customPrompts ?? {},
    config.promptsDir,
  );
  if (!resolved.ok) return resolved;

  const { isCustomPrompt, template } = resolved.value;
  const userTurn = userMessage(renderPromptTemplate(template, input), imageUrl);
  const initial = requestOptions(promptId, cfg.value.model, config.timeoutMs);
  const first = await sendChatCompletion({ ...cfg.value, ...initial, messages: [userTurn] });
  if (!first.ok) return first;

  const parsed1 = parseStructuredContent(
    first.value.content,
    schema,
    promptId,
    1,
    initial.generation,
  );
  if (parsed1.ok) {
    return ok({
      data: parsed1.value,
      attempts: 1,
      tokensUsed: first.value.tokensUsed,
      isCustomPrompt,
    });
  }

  const messages: readonly ChatMessage[] = [
    userTurn,
    { role: 'assistant', content: first.value.content },
    { role: 'user', content: buildRepairPrompt(parsed1.error.message) },
  ];
  const repair = requestOptions(promptId, cfg.value.model, config.timeoutMs);
  const second = await sendChatCompletion({ ...cfg.value, ...repair, messages });
  if (!second.ok) return second;

  const parsed2 = parseStructuredContent(
    second.value.content,
    schema,
    promptId,
    2,
    repair.generation,
  );
  if (parsed2.ok) {
    const tokensUsed = first.value.tokensUsed + second.value.tokensUsed;
    return ok({ data: parsed2.value, attempts: 2, tokensUsed, isCustomPrompt });
  }
  const validationError = parsed2.error.message;
  const repeated =
    promptId === 'generate-revision-exercise' && validationError.includes(REPEATED_CLOZE_MESSAGE);
  logger.warn('LLM schema validation exhausted after repair', {
    ...(repair.generation ? generationTiming(repair.generation) : { stage: promptId }),
    code: 'LLM_SCHEMA_INVALID',
    failure: repeated ? 'duplicate' : 'response_format',
  });
  return err({
    code: 'LLM_SCHEMA_INVALID',
    promptId,
    attempts: 2,
    validationError,
    isCustomPrompt,
    message: repair.generation
      ? invalidOutputMessage(repair.generation.stage, repeated)
      : `LLM output for ${promptId} failed schema validation after 2 attempts: ${validationError}`,
  });
}

export async function listAiModels(input: ListAiModelsInput): Promise<Result<ListAiModelsResult>> {
  const creds = validateBaseCredentials(input.url, input.apiKey);
  if (!creds.ok) return creds;
  const endpoint = `${creds.value.baseUrl}/models`;
  const fetched = await fetchTextWithTimeout(
    endpoint,
    { method: 'GET', headers: { Authorization: `Bearer ${creds.value.apiKey}` } },
    input.timeoutMs ?? DEFAULT_MODELS_TIMEOUT_MS,
  );
  if (!fetched.ok) return fetched;
  return parseModelsEnvelope(fetched.value.body, endpoint, fetched.value.status);
}

async function readBilling<T>(
  credentials: Readonly<{ baseUrl: string; apiKey: string }>,
  resource: 'subscription' | 'usage',
  schema: z.ZodType<T>,
  timeoutMs: number,
): Promise<Result<T>> {
  const endpoint = credentials.baseUrl + '/dashboard/billing/' + resource;
  const fetched = await fetchTextWithTimeout(
    endpoint,
    {
      method: 'GET',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + credentials.apiKey, 'Cache-Control': 'no-store' },
    },
    timeoutMs,
  );
  if (!fetched.ok) return fetched;
  const body = parseJsonBody(fetched.value.body, endpoint, fetched.value.status);
  if (!body.ok) return body;
  const parsed = schema.safeParse(body.value);
  return parsed.success
    ? ok(parsed.data)
    : unreachable(endpoint, 'This provider did not return valid New API billing data.');
}

export async function checkAiBalance(input: ProviderInput): Promise<Result<{ remaining: number }>> {
  const creds = validateBaseCredentials(input.url, input.apiKey);
  if (!creds.ok) return creds;
  const timeout = input.timeoutMs ?? DEFAULT_MODELS_TIMEOUT_MS;
  const limit = await readBilling(
    creds.value,
    'subscription',
    z.object({ hard_limit_usd: z.number().finite().nonnegative() }),
    timeout,
  );
  if (!limit.ok) return limit;
  // New API uses a sentinel for unlimited keys and reports usage in hundredths of site units.
  if (limit.value.hard_limit_usd === 100_000_000) {
    return unreachable(
      creds.value.baseUrl,
      'This key has no spending limit. Account balance is unavailable.',
    );
  }
  const usage = await readBilling(
    creds.value,
    'usage',
    z.object({ total_usage: z.number().finite().nonnegative() }),
    timeout,
  );
  if (!usage.ok) return usage;
  return ok({ remaining: limit.value.hard_limit_usd - usage.value.total_usage / 100 });
}

export async function validateAiApi(
  input: ValidateAiApiInput,
): Promise<Result<ValidateAiApiResult>> {
  const cfg = validateConfig(input.url, input.apiKey, input.model);
  if (!cfg.ok) return cfg;
  const startedAt = performance.now();
  const reply = await sendChatCompletion({
    ...cfg.value,
    messages: [{ role: 'user', content: 'Reply with {"ok":true}.' }],
    timeoutMs: input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxTokens: 16,
  });
  if (!reply.ok) return reply;
  return ok({
    model: cfg.value.model,
    latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
  });
}
