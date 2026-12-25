import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startDiagnostics } from '../../src/main/boundary/fs-archive/diagnostics';
import { setLogSink } from '../../src/shared/logger';
import {
  callStructured,
  checkAiBalance,
  listAiModels,
  validateAiApi,
  type ListAiModelsResult,
  type LlmGatewayConfig,
  type ValidateAiApiInput,
  type ValidateAiApiResult,
} from '../../src/main/boundary/llm-gateway/index';
import {
  ALL_PROMPT_IDS,
  loadAllDefaultPrompts,
  loadDefaultPrompt,
  renderPromptTemplate,
  resolvePromptTemplate,
  type ResolvedPrompt,
} from '../../src/main/boundary/llm-gateway/prompts';
import type { DomainError } from '../../src/shared/contracts/errors';
import {
  PROMPT_RESPONSE_SCHEMAS,
  type CallStructuredSuccess,
  type PromptOutputMap,
} from '../../src/shared/contracts/prompts';
import type { Result } from '../../src/shared/contracts/result';
import type { PromptId } from '../../src/shared/contracts/settings';
import { withRecordReplay } from '../harness/record-replay';
type Req = { method: string; url: string; headers: IncomingMessage['headers']; body: string };
type Reply = Readonly<{ status: number; body: string; delayMs?: number }>;
type StubSrv = Readonly<{ baseUrl: string; reqs: Req[]; close: () => Promise<void> }>;
type ClozeOut = PromptOutputMap['generate-revision-exercise'];
type MissingKey = 'aiUrl' | 'aiKey' | 'aiModel';
type Timers = Set<ReturnType<typeof setTimeout>>;
type VIn = ValidateAiApiInput;
const CLOZE: PromptId = 'generate-revision-exercise';
const clozeSchema = PROMPT_RESPONSE_SCHEMAS['generate-revision-exercise'];
const clozeIn = { expression: 'pave the way', meaning: 'make future progress possible' };
const clozeData: ClozeOut = {
  sentenceWithBlank: 'These talks ___ for a lasting agreement.',
  answer: 'pave the way',
  promptZh: '这次会谈为长期协议打下了基础。',
};
const validCloze = JSON.stringify(clozeData);
const badCloze = '{"sentenceWithBlank":"No blank here.","answer":"act","promptZh":"行动"}';
const servers: StubSrv[] = [];
it('reads only New API billing endpoints and converts usage hundredths to site units', async () => {
  const srv = await startServer((_, i) => ({
    status: 200,
    body: i === 0 ? '{"hard_limit_usd":25}' : '{"total_usage":325}',
  }));
  const input = { url: srv.baseUrl + '/v1/', apiKey: 'billing-test' };
  expect(okVal(await checkAiBalance(input))).toEqual({ remaining: 21.75 });
  expect(srv.reqs.map((r) => [r.method, r.url, r.headers.authorization])).toEqual([
    ['GET', '/v1/dashboard/billing/subscription', 'Bearer billing-test'],
    ['GET', '/v1/dashboard/billing/usage', 'Bearer billing-test'],
  ]);
});
it('never shows an unlimited key sentinel or malformed usage as a balance', async () => {
  const srv = await startServer((_, i) => ({
    status: 200,
    body:
      ['{"hard_limit_usd":100000000}', '{"hard_limit_usd":10}', '{"error":"unsupported"}'][i] ??
      '{}',
  }));
  const input = { url: srv.baseUrl + '/v1', apiKey: 'billing-test' };
  expect(errVal(await checkAiBalance(input)).message).toContain('no spending limit');
  expect(errVal(await checkAiBalance(input)).message).toContain('billing data');
  expect(srv.reqs).toHaveLength(3);
});
const tempDirs: string[] = [];
afterEach(async () => {
  setLogSink(undefined);
  for (const s of servers.splice(0)) await s.close();
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const run = (aiUrl: string, ov?: Partial<LlmGatewayConfig>) =>
  callStructured(CLOZE, clozeIn, clozeSchema, { aiUrl, aiKey: 'k42', aiModel: 'm1', ...ov });
const vIn = (url: string, apiKey: string, model = 'm1'): VIn => ({ url, apiKey, model });
const openaiOk = (content: string, total = 42): Reply => ({
  status: 200,
  body: JSON.stringify({
    choices: [{ message: { role: 'assistant', content } }],
    usage: { prompt_tokens: 20, completion_tokens: total - 20, total_tokens: total },
  }),
});
const okVal = <T>(res: Result<T>): T => {
  if (!res.ok) throw new Error(`Expected ok, got ${res.error.code}`);
  return res.value;
};
const errVal = <T>(res: Result<T>): DomainError => {
  if (res.ok) throw new Error('Expected err result');
  return res.error;
};
const assertUnreachable = (e: DomainError, statusCode?: number): void => {
  expect(e.code).toBe('LLM_UNREACHABLE');
  if (e.code !== 'LLM_UNREACHABLE') return;
  expect([e.statusCode, e.endpoint.includes('/chat/completions')]).toEqual([statusCode, true]);
};
const msgContent = (s: string): string => {
  const m = /"content":"((?:\\.|[^"\\])*)"/.exec(s);
  if (m?.[1] === undefined) throw new Error('Missing message content');
  return m[1];
};
const repairTurns = (body: string | undefined): readonly [string, string] => {
  if (body === undefined) throw new Error('Missing repair body');
  const a = body.indexOf('"role":"assistant"');
  const tail = body.slice(a);
  const u = tail.indexOf('"role":"user"');
  expect([a >= 0, u > 0]).toEqual([true, true]);
  return [msgContent(tail.slice(0, u)), msgContent(tail.slice(u))];
};
const sendReply = (res: ServerResponse, r: Reply, timers: Timers): void => {
  const end = (): void => {
    if (!res.writableEnded)
      res.writeHead(r.status, { 'content-type': 'application/json' }).end(r.body);
  };
  if (r.delayMs !== undefined && r.delayMs > 0) {
    const t = setTimeout(() => {
      timers.delete(t);
      end();
    }, r.delayMs);
    timers.add(t);
    res.on('close', () => {
      clearTimeout(t);
      timers.delete(t);
    });
  } else end();
};
const startServer = async (handler: (req: Req, index: number) => Reply): Promise<StubSrv> => {
  const reqs: Req[] = [];
  const timers: Timers = new Set();
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const cap: Req = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      reqs.push(cap);
      sendReply(res, handler(cap, reqs.length - 1), timers);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  if (addr === null || typeof addr === 'string') throw new Error('No TCP address');
  let closed = false;
  const stub: StubSrv = {
    baseUrl: `http://127.0.0.1:${String(addr.port)}`,
    reqs,
    close: async () => {
      if (closed) return;
      closed = true;
      for (const t of timers) clearTimeout(t);
      timers.clear();
      server.closeAllConnections();
      await new Promise<void>((r) =>
        server.close(() => {
          r();
        }),
      );
    },
  };
  servers.push(stub);
  return stub;
};

describe('llm-gateway parser: prompt registry, overrides, and rendering', () => {
  it('loads all 9 built-in default prompts and reports missing promptsDir', async () => {
    expect(ALL_PROMPT_IDS).toHaveLength(10);
    const all = okVal(await loadAllDefaultPrompts());
    for (const id of ALL_PROMPT_IDS) expect(all[id].trim().length).toBeGreaterThan(0);
    expect(okVal(await loadDefaultPrompt('rewrite-pass-a'))).toContain('{{draft}}');
    const miss = errVal(await loadDefaultPrompt('rewrite-pass-a', join(tmpdir(), 'no-p-s502t')));
    expect(miss).toMatchObject({ code: 'FS_ARCHIVE_ERROR', action: 'read' });
  });

  it('resolves default vs custom overrides and renders single-pass templates', async () => {
    const def: ResolvedPrompt = okVal(await resolvePromptTemplate(CLOZE, {}));
    expect([def.isCustomPrompt, def.template.includes('{{expression}}')]).toEqual([false, true]);
    expect(okVal(await resolvePromptTemplate(CLOZE, { [CLOZE]: '  \n' }))).toEqual(def);
    const custom = okVal(await resolvePromptTemplate(CLOZE, { [CLOZE]: 'Custom: {{x}}' }));
    expect(custom).toEqual({ template: 'Custom: {{x}}', isCustomPrompt: true });
    const tpl = 'T={{t}} C=[{{context}}] D={{d}} K={{k}} A={{a}} B={{b}}';
    const data = { t: 'hedge', d: ['Fin', 'Law'], k: [{ id: 7, e: 'p' }], a: 'keep {{b}}', b: 'X' };
    const out = renderPromptTemplate(tpl, data);
    expect(out).toContain('T=hedge C=[] D=Fin, Law');
    expect(out).toMatch(/"id":\s*7[\s\S]*"e":\s*"p"/);
    expect(out).toContain('A=keep {{b}} B=X');
  });
});

describe('llm-gateway parser: config validation and attempt-1 wire contract', () => {
  it('returns LLM_UNCONFIGURED without network traffic for blank or invalid config', async () => {
    const srv = await startServer(() => openaiOk(validCloze));
    const u = `${srv.baseUrl}/v1`;
    const bad: readonly [Partial<LlmGatewayConfig>, MissingKey][] = [
      [{ aiUrl: '   ' }, 'aiUrl'],
      [{ aiUrl: 'ftp://invalid.example/v1' }, 'aiUrl'],
      [{ aiUrl: 'not-a-url' }, 'aiUrl'],
      [{ aiKey: '  ' }, 'aiKey'],
      [{ aiModel: '' }, 'aiModel'],
    ];
    for (const [ov, missing] of bad)
      expect(errVal(await run(u, ov))).toMatchObject({ code: 'LLM_UNCONFIGURED', missing });
    expect(srv.reqs).toHaveLength(0);
  });

  it('sends OpenAI wire format on attempt 1 and parses schema-valid response', async () => {
    const srv = await startServer(() => openaiOk(validCloze, 64));
    const res: CallStructuredSuccess<ClozeOut> = okVal(await run(`${srv.baseUrl}/v1/`));
    expect(res).toEqual({ data: clozeData, attempts: 1, tokensUsed: 64, isCustomPrompt: false });
    expect(srv.reqs).toHaveLength(1);
    const r = srv.reqs[0];
    const meta = [r?.method, r?.url, r?.headers.authorization];
    expect(meta).toEqual(['POST', '/v1/chat/completions', 'Bearer k42']);
    expect(r?.headers['content-type']).toContain('application/json');
    const parts = ['"model":"m1"', '"temperature":0', '"type":"json_object"', 'pave the way'];
    for (const p of parts) expect(r?.body).toContain(p);
  });
});

describe('llm-gateway parser: single-retry schema repair and exhaustion', () => {
  it('repairs markdown-fenced non-JSON and zod failures in 2 attempts summing tokens', async () => {
    const seq = (first: string, t1: number, t2: number) =>
      startServer((_r, i) => openaiOk(i === 0 ? first : validCloze, i === 0 ? t1 : t2));
    const srv1 = await seq(`\`\`\`json\n${validCloze}\n\`\`\``, 40, 55);
    const ok1 = okVal(await run(`${srv1.baseUrl}/v1`));
    expect(srv1.reqs).toHaveLength(2);
    const [asst1, user1] = repairTurns(srv1.reqs[1]?.body);
    expect(asst1).toContain('```json');
    expect(user1).toMatch(/json|token|syntax|parse|valid/i);
    expect([ok1.attempts, ok1.tokensUsed, ok1.isCustomPrompt]).toEqual([2, 95, false]);
    const srv2 = await seq(badCloze, 30, 45);
    const ok2 = okVal(await run(`${srv2.baseUrl}/v1`));
    expect(srv2.reqs).toHaveLength(2);
    const [asst2, user2] = repairTurns(srv2.reqs[1]?.body);
    expect(asst2).toContain('No blank here.');
    expect(user2).toContain('sentenceWithBlank');
    expect(user2).toContain('___');
    expect([ok2.attempts, ok2.tokensUsed]).toEqual([2, 75]);
  });

  it('returns LLM_SCHEMA_INVALID after 2 failed attempts with custom prompt flag', async () => {
    const srv = await startServer((_r, i) => openaiOk(i < 2 ? badCloze : validCloze, 25));
    const ov = { customPrompts: { [CLOZE]: 'Override for {{expression}}' } };
    const e = errVal(await run(`${srv.baseUrl}/v1`, ov));
    expect(srv.reqs).toHaveLength(2);
    expect(srv.reqs[0]?.body).toContain('Override for pave the way');
    const exp = { code: 'LLM_SCHEMA_INVALID', promptId: CLOZE, attempts: 2, isCustomPrompt: true };
    expect(e).toMatchObject(exp);
    expect(e.message).toContain('复习题');
    expect(e.message).toContain('格式');
    if (e.code === 'LLM_SCHEMA_INVALID') expect(e.validationError.trim().length).toBeGreaterThan(0);
  });
});

describe('llm-gateway parser: HTTP, envelope, timeout, and network errors', () => {
  it('distinguishes quota, throttling, permissions and bad responses on Rewrite and Cloze', async () => {
    for (const [status, body, failure, hint] of [
      [402, '', 'quota', '额度'],
      [400, '{"error":{"type":"insufficient_balance"}}', 'quota', '余额'],
      [408, '', 'timeout', '超时'],
      [504, '', 'timeout', '超时'],
      [429, '{"error":{"code":"insufficient_quota"}}', 'quota', '额度'],
      [429, '', 'rate_limit', '频繁'],
      [429, 'private-output', 'rate_limit', '频繁'],
      [401, '', 'auth', '密钥'],
      [403, '', 'auth', '权限'],
      [503, '', 'provider', '服务'],
      [200, 'private-output', 'response_format', '格式'],
      [200, '{}', 'response_format', '格式'],
    ] as const) {
      const srv = await startServer(() => ({ status, body }));
      for (const id of [
        'generate-revision-exercise',
        'rewrite-pass-a',
        'rewrite-pass-b',
      ] as const) {
        const result = await callStructured<unknown>(id, {}, PROMPT_RESPONSE_SCHEMAS[id], {
          aiUrl: srv.baseUrl,
          aiKey: 'test',
          aiModel: 'test',
        });
        const error = errVal(result);
        assertUnreachable(error, status);
        expect(error).toMatchObject({ stage: id, failure });
        expect(error.message).toContain(hint);
        expect(error.message).not.toContain('private-output');
      }
    }
  });
  it('logs a safe timed Cloze stage and distinguishes timeout from connection failure', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wordie-cloze-log-'));
    tempDirs.push(dir);
    startDiagnostics(dir, { appVersion: '3.8.1', onFailure: vi.fn() });
    const slow = await startServer(() => ({ status: 503, body: '', delayMs: 500 }));
    const failure = errVal(
      await run(slow.baseUrl + '/private-path', { timeoutMs: 80, aiKey: 'sk-private' }),
    );
    expect(failure).toMatchObject({ stage: CLOZE, failure: 'timeout' });
    expect(failure.message).toContain('复习题生成超时');
    await slow.close();
    const offline = errVal(await run(slow.baseUrl));
    expect(offline).toMatchObject({ failure: 'network' });
    expect(offline.message).toContain('网络');
    const logFile = readdirSync(dir).find((name) => name.endsWith('.jsonl'));
    expect(logFile).toBeDefined();
    const log = readFileSync(join(dir, logFile ?? ''), 'utf8');
    expect(log).toContain('"stage":"generate-revision-exercise"');
    expect(log).toContain('"failure":"timeout"');
    expect(log).toContain('"failure":"network"');
    expect(log).toContain('"elapsedMs":');
    expect(log).toContain('"timeoutMs":80');
    expect(log).not.toMatch(/private|pave the way/u);
  });
  it('identifies the timed out Rewrite stage and honors an explicit deadline', async () => {
    const slow = await startServer(() => ({ status: 500, body: '', delayMs: 400 }));
    for (const id of ['rewrite-pass-a', 'rewrite-pass-b'] as const) {
      const result = await callStructured<unknown>(
        id,
        { draft: 'Test.', correctedDraft: 'Test.', candidates: [] },
        PROMPT_RESPONSE_SCHEMAS[id],
        {
          aiUrl: slow.baseUrl + '/v1',
          aiKey: 'test',
          aiModel: 'm1',
          timeoutMs: 80,
        },
      );
      const failure = errVal(result);
      assertUnreachable(failure);
      expect(failure.message).toContain(id === 'rewrite-pass-a' ? '纠错超时' : '润色超时');
    }
  });
  it('maps HTTP 401/429/500 and malformed 200 envelopes to LLM_UNREACHABLE once', async () => {
    for (const status of [401, 429, 500]) {
      const srv = await startServer(() => ({ status, body: '{"error":"upstream"}' }));
      assertUnreachable(errVal(await run(`${srv.baseUrl}/v1`)), status);
      expect(srv.reqs).toHaveLength(1);
    }
    for (const body of ['<html>bad gateway</html>', '{"id":"x","choices":[]}']) {
      const srv = await startServer(() => ({ status: 200, body }));
      assertUnreachable(errVal(await run(`${srv.baseUrl}/v1`)), 200);
      expect(srv.reqs).toHaveLength(1);
    }
  });

  it('maps timeout and closed-port errors to LLM_UNREACHABLE with undefined statusCode', async () => {
    const slow = await startServer(() => ({ ...openaiOk(validCloze), delayMs: 400 }));
    assertUnreachable(errVal(await run(`${slow.baseUrl}/v1`, { timeoutMs: 80 })));
    const dead = await startServer(() => openaiOk(validCloze));
    await dead.close();
    assertUnreachable(errVal(await run(`${dead.baseUrl}/v1`)));
    expect(dead.reqs).toHaveLength(0);
  });
});

describe('llm-gateway parser: validateAiApi and record/replay integration', () => {
  it('validates blank fields, succeeds on HTTP 200, and reports HTTP 403 via validateAiApi', async () => {
    const blanks: readonly [VIn, MissingKey][] = [
      [vIn(' ', 'k', 'm'), 'aiUrl'],
      [vIn('http://127.0.0.1/v1', '  ', 'm'), 'aiKey'],
      [vIn('http://127.0.0.1/v1', 'k', ''), 'aiModel'],
    ];
    for (const [inp, missing] of blanks)
      expect(errVal(await validateAiApi(inp))).toMatchObject({ code: 'LLM_UNCONFIGURED', missing });
    const okSrv = await startServer(() => openaiOk('{"ok":true}', 12));
    const okRes: ValidateAiApiResult = okVal(await validateAiApi(vIn(`${okSrv.baseUrl}/v1`, 'k1')));
    expect([okRes.model, okRes.latencyMs >= 0]).toEqual(['m1', true]);
    expect(okSrv.reqs[0]?.headers.authorization).toBe('Bearer k1');
    const failSrv = await startServer(() => ({ status: 403, body: '{"error":"forbidden"}' }));
    assertUnreachable(errVal(await validateAiApi(vIn(`${failSrv.baseUrl}/v1`, 'bad'))), 403);
  });

  it('lists deduplicated sorted models via GET /models and rejects invalid credentials or payloads', async () => {
    expect(errVal(await listAiModels({ url: 'ftp://bad', apiKey: 'k1' }))).toMatchObject({
      code: 'LLM_UNCONFIGURED',
      missing: 'aiUrl',
    });
    expect(errVal(await listAiModels({ url: 'http://127.0.0.1/v1', apiKey: '  ' }))).toMatchObject({
      code: 'LLM_UNCONFIGURED',
      missing: 'aiKey',
    });
    const okSrv = await startServer(() => ({
      status: 200,
      body: JSON.stringify({
        data: [{ id: 'gpt-4o-mini' }, { id: 'claude-sonnet-4' }, { id: 'gpt-4o-mini' }],
      }),
    }));
    const listed: ListAiModelsResult = okVal(
      await listAiModels({ url: `${okSrv.baseUrl}/v1/`, apiKey: 'k-list' }),
    );
    expect(listed.models).toEqual(['claude-sonnet-4', 'gpt-4o-mini']);
    expect([
      okSrv.reqs[0]?.method,
      okSrv.reqs[0]?.url,
      okSrv.reqs[0]?.headers.authorization,
    ]).toEqual(['GET', '/v1/models', 'Bearer k-list']);
    const badSrv = await startServer(() => ({ status: 404, body: '{"error":"not found"}' }));
    const err404 = errVal(await listAiModels({ url: `${badSrv.baseUrl}/v1`, apiKey: 'k1' }));
    expect(err404).toMatchObject({ code: 'LLM_UNREACHABLE', statusCode: 404 });
    const malSrv = await startServer(() => ({ status: 200, body: '{"data":"invalid"}' }));
    const errMal = errVal(await listAiModels({ url: `${malSrv.baseUrl}/v1`, apiKey: 'k1' }));
    expect(errMal).toMatchObject({ code: 'LLM_UNREACHABLE', statusCode: 200 });
  });

  it('records a live callStructured exchange and replays it identically offline', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wordie-llm-gw-'));
    tempDirs.push(dir);
    const fixturePath = join(dir, 'gateway-tape.json');
    const srv = await startServer(() => openaiOk(validCloze, 50));
    const rec = (mode: 'record' | 'replay') =>
      withRecordReplay({ fixturePath, mode }, async (h) => {
        const out = await run(`${srv.baseUrl}/v1`);
        expect(h.getCallCount()).toBe(1);
        return out;
      });
    const recorded = await rec('record');
    expect(recorded.ok).toBe(true);
    expect(srv.reqs).toHaveLength(1);
    await srv.close();
    expect(await rec('replay')).toEqual(recorded);
  });
});
