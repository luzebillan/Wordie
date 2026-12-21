import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openLogs, startDiagnostics } from '../../src/main/boundary/fs-archive/diagnostics';
import { createLogger, setLogSink } from '../../src/shared/logger';

let dir: string;
const log = createLogger('boundary/updater');
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wordie-logs-'));
});
afterEach(() => {
  setLogSink(undefined);
  rmSync(dir, { recursive: true, force: true });
});

it('keeps corpus scheduling metrics without query text or credentials', () => {
  startDiagnostics(dir, '3.7.0', vi.fn());
  createLogger('revision-prefetch').info('Revision corpus lookup', {
    stage: 'sketch_engine',
    elapsedMs: 20,
    queueMs: 800,
    inFlight: 2,
    matched: 3,
    paused: false,
    sampled: true,
    expression: 'private-term',
    url: 'private-url',
    apiKey: 'private-key',
  });
  const data = readFileSync(join(dir, 'wordie.log'), 'utf8');
  expect(data).toContain('"event":"Revision corpus lookup"');
  expect(data).toContain('"queueMs":800');
  expect(data).toContain('"inFlight":2');
  expect(data).toContain('"matched":3');
  expect(data).not.toContain('private');
});

it('records Rewrite timing and stage without saving credentials or drafts', () => {
  startDiagnostics(dir, '3.6.1', vi.fn());
  const context = { stage: 'rewrite-pass-b', elapsedMs: 180002, timeoutMs: 180000 };
  const gateway = createLogger('llm-gateway');
  gateway.error('Rewrite request timed out', {
    ...context,
    model: 'gpt-6.2-sol',
    draft: 'private',
  });
  gateway.error('Rewrite request timed out', { ...context, model: 'bo-private' });
  const data = readFileSync(join(dir, 'wordie.log'), 'utf8');
  expect(data).not.toContain('private');
  expect(data).toContain('"event":"Rewrite request timed out"');
  expect(data).toContain('"stage":"rewrite-pass-b"');
  expect(data).toContain('"model":"gpt-6.2-sol"');
  expect(data).toContain('"elapsedMs":180002');
  expect(data).toContain('"timeoutMs":180000');
});

it('keeps actionable updater context without raw exceptions, keys, paths or user content', () => {
  startDiagnostics(dir, '3.5.0', vi.fn());
  log.info('Updater action', { action: 'check' });
  const cause = new TypeError('private-token');
  cause.stack = 'TypeError: private-token\n    at fn (C:/private-user/app.js:10:42)';
  log.error('Unhandled IPC exception', {
    channel: 'updater-control',
    cause,
    detail: 'private-key',
    payload: 'private-card',
  });
  log.warn('private-dynamic-message', { endpoint: 'private-url' });
  const data = readFileSync(join(dir, 'wordie.log'), 'utf8');
  expect(data).not.toContain('private');
  expect(data).toContain('"action":"check"');
  const record = data.split('\n')[2];
  expect(record).toContain('"appVersion":"3.5.0"');
  expect(record).toContain('"channel":"updater-control"');
  expect(record).toContain('"exception":"TypeError"');
  expect(record).toContain('"frames":["10:42"]');
});

it('keeps the latest five files across restarts', () => {
  const warn = vi.fn();
  for (let n = 0; n < 8; n++) startDiagnostics(dir, `3.5.${String(n)}`, warn, 210);
  expect(warn).not.toHaveBeenCalled();
  expect(readdirSync(dir)).toHaveLength(5);
  expect(readFileSync(join(dir, 'wordie.4.log'), 'utf8')).toContain('3.5.3');
  expect(readFileSync(join(dir, 'wordie.log'), 'utf8')).toContain('3.5.7');
});

it('warns once and allows work to continue after a failed write', () => {
  const warn = vi.fn();
  startDiagnostics(dir, '3.5.0', warn);
  rmSync(dir, { recursive: true });
  log.error('Update event failed');
  log.error('Update event failed');
  expect(warn).toHaveBeenCalledTimes(1);
  writeFileSync(dir, 'occupied');
  startDiagnostics(dir, '3.5.0', warn);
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
