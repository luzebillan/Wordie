import { mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  getLogsSummary,
  openLogs,
  startDiagnostics,
} from '../../src/main/boundary/fs-archive/diagnostics';
import { createLogger, failureFields, setLogSink } from '../../src/shared/logger';

let dir: string;
const fixedNow = (iso: string) => () => new Date(iso);
const readLines = (filePath: string): string[] => readFileSync(filePath, 'utf8').trim().split('\n');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wordie-logs-'));
});
afterEach(() => {
  setLogSink(undefined);
  rmSync(dir, { recursive: true, force: true });
});

it('writes daily JSONL files with a session header and compact subsequent lines', () => {
  startDiagnostics(dir, {
    appVersion: '3.8.1',
    isPackaged: true,
    now: fixedNow('2026-12-25T10:00:00.000Z'),
    onFailure: vi.fn(),
  });
  createLogger('boundary/updater').info('Updater action', { action: 'check', startup: true });

  expect(readdirSync(dir)).toEqual(['wordie-2026-12-25.jsonl']);
  const lines = readLines(join(dir, 'wordie-2026-12-25.jsonl'));
  expect(lines).toHaveLength(2);
  const header = lines[0] ?? '';
  const entry = lines[1] ?? '';
  const sidMatch = /"sid":"([0-9a-f]{8})"/.exec(header);
  expect(sidMatch).not.toBeNull();
  expect(header).toContain('"event":"App started"');
  expect(header).toContain('"appVersion":"3.8.1"');
  expect(header).toContain('"isPackaged":true');
  expect(entry).toContain(`"sid":"${sidMatch?.[1] ?? ''}"`);
  expect(entry).toContain('"event":"Updater action"');
  expect(entry).toContain('"action":"check"');
  expect(entry).toContain('"startup":true');
  expect(entry).not.toContain('"appVersion"');
  expect(entry).not.toContain('"platform"');
  expect(entry).not.toContain('"pid"');
});

it('preserves structured DB, embedder, degraded IPC, and LLM diagnostics without leaking private data', () => {
  startDiagnostics(dir, {
    appVersion: '3.8.1',
    now: fixedNow('2026-12-25T10:00:00.000Z'),
    onFailure: vi.fn(),
  });
  createLogger('boundary/db').error('SQLite boundary error', {
    action: 'migrate',
    sqliteCode: 'SQLITE_CORRUPT',
    message: 'private-db-path',
  });
  createLogger('embedder').error('Embedder operation failed', {
    stage: 'load',
    model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
    cause: new Error('private-home-dir'),
  });
  createLogger('boundary/ipc-handlers').warn('IPC request degraded', {
    channel: 'search-cards',
    stage: 'handler',
    elapsedMs: 14,
    degraded: ['embedder_unavailable', 'private-reason'],
  });
  createLogger('llm-gateway').error('Rewrite request timed out', {
    stage: 'rewrite-pass-b',
    model: 'gpt-6.2-sol',
    elapsedMs: 180002,
    timeoutMs: 180000,
    draft: 'private-essay',
  });
  createLogger('llm-gateway').error('AI generation request failed', {
    stage: 'generate-expression',
    model: 'sk-private-key',
    ...failureFields({
      code: 'LLM_UNREACHABLE',
      endpoint: 'https://private.example/v1',
      failure: 'auth',
      statusCode: 401,
      message: 'private-secret',
    }),
  });
  const cause = new TypeError('private-token');
  cause.stack = 'TypeError: private-token\n    at fn (C:/private-user/app.js:10:42)';
  createLogger('boundary/ipc-handlers').error('Unhandled IPC exception', {
    channel: 'updater-control',
    cause,
    payload: 'private-card',
  });
  createLogger('boundary/updater').warn('private-dynamic-message', { endpoint: 'private-url' });

  const raw = readFileSync(join(dir, 'wordie-2026-12-25.jsonl'), 'utf8');
  expect(raw).not.toContain('private');
  const lines = readLines(join(dir, 'wordie-2026-12-25.jsonl'));
  expect(lines[1]).toContain('"event":"SQLite boundary error"');
  expect(lines[1]).toContain('"action":"migrate"');
  expect(lines[1]).toContain('"sqliteCode":"SQLITE_CORRUPT"');
  expect(lines[2]).toContain('"event":"Embedder operation failed"');
  expect(lines[2]).toContain('"stage":"load"');
  expect(lines[2]).toContain('"model":"Xenova/paraphrase-multilingual-MiniLM-L12-v2"');
  expect(lines[2]).toContain('"exception":"Error"');
  expect(lines[3]).toContain('"event":"IPC request degraded"');
  expect(lines[3]).toContain('"degraded":["embedder_unavailable"]');
  expect(lines[4]).toContain('"event":"Rewrite request timed out"');
  expect(lines[4]).toContain('"stage":"rewrite-pass-b"');
  expect(lines[4]).toContain('"model":"gpt-6.2-sol"');
  expect(lines[5]).toContain('"stage":"generate-expression"');
  expect(lines[5]).toContain('"code":"LLM_UNREACHABLE"');
  expect(lines[5]).toContain('"failure":"auth"');
  expect(lines[5]).not.toContain('"model"');
  expect(lines[6]).toContain('"exception":"TypeError"');
  expect(lines[6]).toContain('"frames":["app.js:10:42"]');
  expect(lines[7]).toContain('"event":"Diagnostic"');
});

it('rolls to numbered daily parts without renaming when exceeding maxFileBytes', () => {
  const warn = vi.fn();
  startDiagnostics(dir, {
    appVersion: '3.8.1',
    maxFileBytes: 240,
    now: fixedNow('2026-12-25T10:00:00.000Z'),
    onFailure: warn,
  });
  const log = createLogger('boundary/updater');
  for (let i = 0; i < 4; i++) log.info('Updater action', { action: 'check' });

  expect(warn).not.toHaveBeenCalled();
  const files = readdirSync(dir);
  expect(files.length).toBeGreaterThanOrEqual(2);
  expect(files).toContain('wordie-2026-12-25.jsonl');
  expect(files).toContain('wordie-2026-12-25.2.jsonl');
});

it('prunes expired daily and legacy logs and reports accurate summary stats', () => {
  const oldDaily = join(dir, 'wordie-2026-12-01.jsonl');
  const recentDaily = join(dir, 'wordie-2026-12-20.jsonl');
  const oldLegacy = join(dir, 'wordie.log');
  writeFileSync(oldDaily, '{"old":1}\n');
  writeFileSync(recentDaily, '{"recent":1}\n');
  writeFileSync(oldLegacy, '{"legacy":1}\n');
  const oldDate = new Date('2026-12-01T00:00:00.000Z');
  utimesSync(oldLegacy, oldDate, oldDate);

  startDiagnostics(dir, {
    appVersion: '3.8.1',
    retentionDays: 14,
    now: fixedNow('2026-12-25T10:00:00.000Z'),
    onFailure: vi.fn(),
  });

  const files = readdirSync(dir).sort();
  expect(files).toEqual(['wordie-2026-12-20.jsonl', 'wordie-2026-12-25.jsonl']);
  const summary = getLogsSummary(dir);
  expect(summary.fileCount).toBe(2);
  expect(summary.totalBytes).toBeGreaterThan(20);
  expect(summary.retentionDays).toBe(14);
});

it('warns once and allows work to continue after a failed write', () => {
  const warn = vi.fn();
  const log = createLogger('boundary/updater');
  startDiagnostics(dir, { appVersion: '3.8.1', onFailure: warn });
  rmSync(dir, { recursive: true });
  log.error('Update event failed');
  log.error('Update event failed');
  expect(warn).toHaveBeenCalledTimes(1);
  writeFileSync(dir, 'occupied');
  startDiagnostics(dir, { appVersion: '3.8.1', onFailure: warn });
  expect(warn).toHaveBeenCalledTimes(2);
});

it('reports opening failures without returning system paths', async () => {
  const open = vi.fn().mockResolvedValue('');
  expect(await openLogs(dir, open)).toEqual({ ok: true, value: { opened: true } });
  expect(open).toHaveBeenCalledWith(dir);
  open.mockResolvedValueOnce('private-path').mockRejectedValueOnce(new Error('private-path'));
  for (let i = 0; i < 2; i++) {
    const result = await openLogs(dir, open);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('private-path');
  }
});
