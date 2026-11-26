import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EMBEDDER_MODEL_ID,
  EMBEDDING_BYTE_LENGTH,
  EMBEDDING_DIMS,
  blobToFloat32,
  embedBatch,
  embedText,
  embedTextOrDegrade,
  float32ToBlob,
  resetEmbedderCache,
  type EmbedderOptions,
} from '../../src/main/boundary/embedder/index';
import type { DomainError } from '../../src/shared/contracts/errors';
import type { DegradedReason, Result } from '../../src/shared/contracts/result';

const LOCAL_HF_CACHE = 'C:\\Users\\luzeb\\Documents\\wordie-spike-cache\\hf';
const LOCAL_M1_ONNX = join(
  LOCAL_HF_CACHE,
  'Xenova',
  'paraphrase-multilingual-MiniLM-L12-v2',
  'onnx',
  'model_quantized.onnx',
);
const tempDirs: string[] = [];

afterEach(() => {
  resetEmbedderCache();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const mkEmptyCache = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'wordie-emb-empty-'));
  tempDirs.push(dir);
  return dir;
};

const offlineOpts = (cacheDir: string, modelId?: string): EmbedderOptions =>
  modelId === undefined
    ? { cacheDir, localFilesOnly: true }
    : { cacheDir, localFilesOnly: true, modelId };

const okVal = <T>(res: Result<T>): T => {
  if (!res.ok) throw new Error(`Expected ok, got ${res.error.code}: ${res.error.message}`);
  return res.value;
};

const errVal = <T>(res: Result<T>): DomainError => {
  if (res.ok) throw new Error('Expected err result');
  return res.error;
};

const makeVector = (): Float32Array => {
  const vec = new Float32Array(EMBEDDING_DIMS);
  for (let i = 0; i < EMBEDDING_DIMS; i += 1) {
    vec[i] = i % 3 === 0 ? 0 : (i - 192) / 128;
  }
  return vec;
};

const dotProduct = (a: Float32Array, b: Float32Array): number => {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    sum += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return sum;
};

const assertUnitFinite = (vec: Float32Array): void => {
  expect(vec).toBeInstanceOf(Float32Array);
  expect(vec.length).toBe(EMBEDDING_DIMS);
  expect(vec.every((x) => Number.isFinite(x))).toBe(true);
  expect(Math.abs(Math.sqrt(dotProduct(vec, vec)) - 1)).toBeLessThan(1e-4);
};

const assertValidationErr = (e: DomainError): void => {
  expect(e.code).toBe('VALIDATION_ERROR');
  if (e.code !== 'VALIDATION_ERROR') return;
  expect(e.issues.length).toBeGreaterThan(0);
};

const assertEmbedderErr = (e: DomainError, expectedModelId: string): void => {
  expect(e.code).toBe('EMBEDDER_ERROR');
  if (e.code !== 'EMBEDDER_ERROR') return;
  expect(e.modelId).toBe(expectedModelId);
  expect(e.cause.trim().length).toBeGreaterThan(0);
  expect(e.message.trim().length).toBeGreaterThan(0);
};

describe('embedder constants and Float32 <-> BLOB serialization', () => {
  it('exports ADR-0007 model constants and round-trips 384-d Float32Array <-> 1536-byte BLOB', () => {
    expect(EMBEDDER_MODEL_ID).toBe('Xenova/paraphrase-multilingual-MiniLM-L12-v2');
    expect(EMBEDDING_DIMS).toBe(384);
    expect(EMBEDDING_BYTE_LENGTH).toBe(1536);
    const vec = makeVector();
    const blob = okVal(float32ToBlob(vec));
    expect(Buffer.isBuffer(blob)).toBe(true);
    expect(blob.byteLength).toBe(EMBEDDING_BYTE_LENGTH);
    expect([blob.readFloatLE(0), blob.readFloatLE(4)]).toStrictEqual([vec[0], vec[1]]);
    const decoded = okVal(blobToFloat32(blob));
    expect(decoded).toBeInstanceOf(Float32Array);
    expect(decoded.length).toBe(EMBEDDING_DIMS);
    expect(decoded).toStrictEqual(vec);
  });

  it('handles non-zero and unaligned byteOffsets and returns independent copies', () => {
    const parent = new ArrayBuffer((EMBEDDING_DIMS + 8) * 4);
    new Float32Array(parent).fill(77);
    const src = makeVector();
    const view = new Float32Array(parent, 16, EMBEDDING_DIMS);
    view.set(src);
    const blob = okVal(float32ToBlob(view));
    const [origFirst, origSecond] = [src[0], src[1]];
    view[0] = 99;
    view[1] = -88;
    expect(blob.byteLength).toBe(EMBEDDING_BYTE_LENGTH);
    expect([blob.readFloatLE(0), blob.readFloatLE(4)]).toStrictEqual([origFirst, origSecond]);

    const padded = new Uint8Array(EMBEDDING_BYTE_LENGTH + 3);
    padded.fill(0xff);
    padded.set(blob, 1);
    const unaligned = padded.subarray(1, 1 + EMBEDDING_BYTE_LENGTH);
    expect(unaligned.byteOffset % 4).toBe(1);
    const decoded = okVal(blobToFloat32(unaligned));
    padded.fill(0);
    expect(decoded.byteOffset % 4).toBe(0);
    expect(decoded).toStrictEqual(src);

    const paddedBuf = Buffer.concat([Buffer.from([0xaa]), blob, Buffer.from([0xbb])]);
    expect(okVal(blobToFloat32(paddedBuf.subarray(1, 1 + EMBEDDING_BYTE_LENGTH)))).toStrictEqual(
      src,
    );
  });
});

describe('embedder binary serialization validation', () => {
  it('rejects wrong lengths and non-finite values on float32ToBlob and blobToFloat32', () => {
    for (const len of [0, EMBEDDING_DIMS - 1, EMBEDDING_DIMS + 1]) {
      assertValidationErr(errVal(float32ToBlob(new Float32Array(len))));
    }
    for (const len of [0, EMBEDDING_BYTE_LENGTH - 4, EMBEDDING_BYTE_LENGTH + 4]) {
      assertValidationErr(errVal(blobToFloat32(Buffer.alloc(len))));
    }
    const base = makeVector();
    const baseBlob = okVal(float32ToBlob(base));
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const badVec = new Float32Array(base);
      badVec[17] = bad;
      assertValidationErr(errVal(float32ToBlob(badVec)));
      const badBlob = Buffer.from(baseBlob);
      badBlob.writeFloatLE(bad, 17 * 4);
      assertValidationErr(errVal(blobToFloat32(badBlob)));
    }
    expect(errVal(blobToFloat32(new Uint8Array(10))).code).toBe('VALIDATION_ERROR');
  });
});

describe('embedder input validation and offline failure modes', () => {
  it('returns ok([]) for empty batch and VALIDATION_ERROR for blank text before ONNX load', async () => {
    const opts = offlineOpts(mkEmptyCache());
    const emptyRes = await embedBatch([], opts);
    expect(emptyRes).toStrictEqual({ ok: true, value: [] });
    if (emptyRes.ok) expect(emptyRes.degraded).toBeUndefined();

    const blankResults: readonly Result<unknown>[] = [
      await embedText('', opts),
      await embedText('  \n\t ', opts),
      await embedBatch(['lantern glow', '   '], opts),
      await embedBatch(['\n'], opts),
      await embedTextOrDegrade('', opts),
      await embedTextOrDegrade('   ', opts),
    ];
    for (const res of blankResults) assertValidationErr(errVal(res));
    expect(blankResults.every((r) => !r.ok && r.error.code === 'VALIDATION_ERROR')).toBe(true);
  });

  it('maps offline load failure to EMBEDDER_ERROR and declared embedder_unavailable degradation', async () => {
    const opts = offlineOpts(mkEmptyCache());
    assertEmbedderErr(errVal(await embedText('lantern glow', opts)), EMBEDDER_MODEL_ID);
    assertEmbedderErr(
      errVal(await embedBatch(['lantern glow', 'velvet hush'], opts)),
      EMBEDDER_MODEL_ID,
    );
    const wantDegraded: readonly DegradedReason[] = ['embedder_unavailable'];
    expect(await embedTextOrDegrade('lantern glow', opts)).toStrictEqual({
      ok: true,
      value: null,
      degraded: wantDegraded,
    });

    const customModel = 'Xenova/nonexistent-wordie-test-model';
    const customOpts = offlineOpts(mkEmptyCache(), customModel);
    assertEmbedderErr(errVal(await embedText('lantern glow', customOpts)), customModel);
    assertEmbedderErr(errVal(await embedBatch(['lantern glow'], customOpts)), customModel);
    expect(await embedTextOrDegrade('lantern glow', customOpts)).toStrictEqual({
      ok: true,
      value: null,
      degraded: wantDegraded,
    });
  });
});

describe('embedder real offline M1 q8 ONNX inference', () => {
  it('produces deterministic L2-normalized 384-d vectors, semantic ordering, and healthy results', async () => {
    if (!existsSync(LOCAL_M1_ONNX)) {
      expect(existsSync(LOCAL_M1_ONNX)).toBe(false);
      return;
    }
    resetEmbedderCache();
    const brokenOpts = offlineOpts(mkEmptyCache());
    assertEmbedderErr(errVal(await embedText('warm lantern', brokenOpts)), EMBEDDER_MODEL_ID);

    const validOpts = offlineOpts(LOCAL_HF_CACHE);
    const enPhrase = 'wooden sailboat crossing a calm harbor at sunrise';
    const zhPhrase = '清晨木制帆船驶过平静的海港';
    const unrelated = 'quarterly semiconductor wafer lithography inspection';

    const single = okVal(await embedText(enPhrase, validOpts));
    assertUnitFinite(single);
    const batchOne = okVal(await embedBatch([enPhrase], validOpts));
    expect(batchOne).toHaveLength(1);
    expect(batchOne[0]).toStrictEqual(single);

    const blob = okVal(float32ToBlob(single));
    expect(blob.byteLength).toBe(EMBEDDING_BYTE_LENGTH);
    expect(okVal(blobToFloat32(blob))).toStrictEqual(single);

    const healthy = await embedTextOrDegrade(enPhrase, validOpts);
    expect(healthy.ok).toBe(true);
    if (healthy.ok) {
      expect(healthy.degraded).toBeUndefined();
      expect(healthy.value).toStrictEqual(single);
    }

    const batch = okVal(await embedBatch([enPhrase, zhPhrase, unrelated], validOpts));
    expect(batch).toHaveLength(3);
    for (const vec of batch) assertUnitFinite(vec);
    const [vEn, vZh, vOther] = batch;
    if (vEn === undefined || vZh === undefined || vOther === undefined) {
      throw new Error('Expected 3 batch vectors');
    }
    const relatedSim = dotProduct(vEn, vZh);
    const unrelatedSim = dotProduct(vEn, vOther);
    expect(relatedSim).toBeGreaterThan(unrelatedSim + 0.2);
    expect(relatedSim).toBeGreaterThan(0.45);
  }, 30_000);
});
