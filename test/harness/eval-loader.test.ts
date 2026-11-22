import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  loadRewriteEvalSet,
  type AcceptableEdit,
  type ExpectedCorrection,
  type RewriteEvalCase,
} from './eval-loader';

const withTempDir = (fn: (dir: string) => void): void => {
  const dir = mkdtempSync(join(tmpdir(), 'wordie-eval-'));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
const writeJson = (dir: string, name: string, data: unknown): string => {
  const filePath = join(dir, name);
  writeFileSync(filePath, typeof data === 'string' ? data : JSON.stringify(data), 'utf8');
  return filePath;
};
const catchErr = (fn: () => unknown): Error => {
  try {
    fn();
  } catch (err) {
    return err instanceof Error ? err : new Error(String(err));
  }
  throw new Error('Expected call to throw');
};

const CORR: ExpectedCorrection = {
  span: 'teh x',
  acceptableReplacements: ['the x'],
  errorType: 'spelling',
};
const EDIT: AcceptableEdit = {
  targetSpan: 'x phrase',
  acceptableCardIds: [12, 34],
  referenceReplacements: ['y phrase'],
  cardKind: 'useful_expression',
};
const mk = (p: Partial<RewriteEvalCase> = {}): RewriteEvalCase => ({
  id: 'RW-VIS-001',
  split: 'visible',
  category: 'positive_fit',
  draft: 'This is teh x phrase.',
  cleanDraft: 'This is the x phrase.',
  expectedCorrections: [CORR],
  acceptableEdits: [EDIT],
  forbiddenCardIds: [56],
  notes: 'Synthetic test fixture.',
  ...p,
});
const editCase = (p: Partial<AcceptableEdit>): RewriteEvalCase =>
  mk({ acceptableEdits: [{ ...EDIT, ...p }] });

describe('loadRewriteEvalSet on eval/rewrite-visible.json', () => {
  it('loads 50 visible cases satisfying ADR-0006 quotas', () => {
    const cases = loadRewriteEvalSet('eval/rewrite-visible.json');
    expect(cases).toHaveLength(50);
    expect(cases.every((c) => c.split === 'visible')).toBe(true);
    const isReg = (c: RewriteEvalCase): boolean => c.category === 'real_regression';
    const pos = cases.filter((c) => c.acceptableEdits.length > 0);
    const traps = cases.filter(
      (c) => c.category === 'collision_trap' || (isReg(c) && c.forbiddenCardIds.length > 0),
    );
    const zero = cases.filter((c) => c.category === 'zero_fit');
    expect([pos.length, traps.length, zero.length]).toEqual([30, 10, 10]);
    expect(pos.filter((c) => c.category === 'positive_fit')).toHaveLength(29);
    expect(pos.filter(isReg).map((c) => c.id)).toEqual(['RW-VIS-002']);
    expect(traps.filter((c) => c.category === 'collision_trap')).toHaveLength(9);
    expect(traps.filter(isReg).map((c) => c.id)).toEqual(['RW-VIS-001']);
    expect(traps.every((c) => c.forbiddenCardIds.length > 0)).toBe(true);
    expect([...traps, ...zero].every((c) => c.acceptableEdits.length === 0)).toBe(true);
    const dirty = cases.filter((c) => c.expectedCorrections.length > 0).length;
    expect([dirty, cases.length - dirty]).toEqual([25, 25]);
  });
});

describe('loadRewriteEvalSet schema and I/O errors', () => {
  it('rejects I/O, JSON, empty, extra-key, duplicate, split, and card-ID errors', () => {
    withTempDir((dir) => {
      const ioErr = catchErr(() => loadRewriteEvalSet(join(dir, 'missing.json')));
      expect(ioErr.message).toMatch(/Failed to read/);
      expect(ioErr.cause).toBeInstanceOf(Error);
      const jsonErr = catchErr(() => loadRewriteEvalSet(writeJson(dir, 'bad.json', '{bad')));
      expect(jsonErr.message).toMatch(/Invalid eval dataset JSON/);
      expect(jsonErr.cause).toBeInstanceOf(SyntaxError);
      const bad: readonly [string, unknown, RegExp][] = [
        ['empty.json', [], /Invalid eval dataset schema/],
        ['extra.json', [{ ...mk(), extra: 1 }], /unrecognized/i],
        ['extra-edit.json', [{ ...mk(), acceptableEdits: [{ ...EDIT, x: 1 }] }], /unrecognized/i],
        ['dup-acc.json', [editCase({ acceptableCardIds: [5, 5] })], /acceptableCardIds/],
        ['dup-forb.json', [mk({ forbiddenCardIds: [9, 9] })], /forbiddenCardIds/],
        ['dup-id.json', [mk(), mk()], /duplicate case id/],
        ['vis-hid.json', [mk({ id: 'RW-HID-001', split: 'visible' })], /does not match/],
        ['hid-vis.json', [mk({ id: 'RW-VIS-001', split: 'hidden' })], /does not match/],
        ['id-0.json', [editCase({ acceptableCardIds: [0] })], /greater than or equal to 1/i],
        ['id-1067.json', [mk({ forbiddenCardIds: [1067] })], /less than or equal to 1066/i],
      ];
      for (const [f, data, re] of bad) {
        expect(() => loadRewriteEvalSet(writeJson(dir, f, data))).toThrow(re);
      }
    });
  });
});

describe('loadRewriteEvalSet substring invariants and holdout safety', () => {
  it('enforces draft/cleanDraft invariants without leaking case text', () => {
    withTempDir((dir) => {
      const s = 'PRIVATE_MARKER_7741';
      const same = `Same ${s} teh x.`;
      const noCorr = { ...CORR, span: 'absent' };
      const noSpan = { ...EDIT, targetSpan: 'absent' };
      const bad: readonly [string, unknown, RegExp][] = [
        ['corr.json', [mk({ draft: `X ${s}.`, expectedCorrections: [noCorr] })], /in draft/],
        ['span.json', [mk({ cleanDraft: `X ${s}.`, acceptableEdits: [noSpan] })], /in cleanDraft/],
        ['diff.json', [mk({ draft: `D ${s}.`, cleanDraft: 'O.', expectedCorrections: [] })], /iff/],
        ['same.json', [mk({ draft: same, cleanDraft: same, acceptableEdits: [] })], /iff/],
        ['enum.json', [{ ...mk(), category: s }], /invalid enum value/],
      ];
      for (const [f, data, re] of bad) {
        const err = catchErr(() => loadRewriteEvalSet(writeJson(dir, f, data)));
        expect(err.message).toMatch(re);
        expect(err.message).not.toContain(s);
      }
    });
  });
});
