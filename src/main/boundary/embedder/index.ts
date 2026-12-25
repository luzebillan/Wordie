import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { createLogger } from '../../../shared/logger/index';

export const EMBEDDER_MODEL_ID = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2' as const;
export const EMBEDDING_DIMS = 384 as const;
export const EMBEDDING_BYTE_LENGTH = 1536 as const;

export type EmbedderOptions = Readonly<{
  cacheDir?: string;
  localFilesOnly?: boolean;
  modelId?: string;
}>;

const logger = createLogger('embedder');
const pipelineCache = new Map<string, Promise<Result<FeatureExtractionPipeline>>>();
let envLock: Promise<void> = Promise.resolve();

const errDetail = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

function validationErr(path: string, message: string): Result<never> {
  return err({ code: 'VALIDATION_ERROR', issues: [{ path, message }], message });
}

function toEmbedderError(modelId: string, stage: 'load' | 'embed', cause: unknown): Result<never> {
  const detail = errDetail(cause);
  const message = `Embedder ${stage} failed for ${modelId}: ${detail}`;
  logger.error('Embedder operation failed', { model: modelId, stage, cause });
  return err({ code: 'EMBEDDER_ERROR', modelId, cause: detail, message });
}

function findNonFiniteIndex(vector: Float32Array): number {
  return vector.findIndex((value) => !Number.isFinite(value));
}

export function float32ToBlob(vector: Float32Array): Result<Buffer> {
  if (vector.length !== EMBEDDING_DIMS) {
    return validationErr(
      'vector',
      `Expected ${String(EMBEDDING_DIMS)} dimensions, got ${String(vector.length)}`,
    );
  }
  const badIndex = findNonFiniteIndex(vector);
  if (badIndex !== -1) {
    return validationErr(
      `vector[${String(badIndex)}]`,
      `Embedding value at index ${String(badIndex)} must be finite`,
    );
  }
  // Slice the view range into a fresh ArrayBuffer so non-zero byteOffsets and caller mutations stay isolated.
  const copy = vector.buffer.slice(vector.byteOffset, vector.byteOffset + vector.byteLength);
  return ok(Buffer.from(copy));
}

export function blobToFloat32(blob: Buffer | Uint8Array): Result<Float32Array> {
  if (blob.byteLength !== EMBEDDING_BYTE_LENGTH) {
    return validationErr(
      'blob',
      `Expected ${String(EMBEDDING_BYTE_LENGTH)} bytes, got ${String(blob.byteLength)}`,
    );
  }
  // Copying into a fresh ArrayBuffer guarantees 4-byte alignment even when blob.byteOffset % 4 !== 0.
  const aligned = blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength);
  const vector = new Float32Array(aligned);
  const badIndex = findNonFiniteIndex(vector);
  if (badIndex !== -1) {
    return validationErr(
      `blob[${String(badIndex)}]`,
      `Decoded float at index ${String(badIndex)} must be finite`,
    );
  }
  return ok(vector);
}

// Serialize global transformers.js env mutations across concurrent loads of distinct cache keys.
async function withEnvLock(
  fn: () => Promise<Result<FeatureExtractionPipeline>>,
): Promise<Result<FeatureExtractionPipeline>> {
  const prev = envLock;
  let release: () => void = () => undefined;
  envLock = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

function loadPipeline(
  modelId: string,
  cacheDir: string | undefined,
  localFilesOnly: boolean,
): Promise<Result<FeatureExtractionPipeline>> {
  return withEnvLock(async () => {
    const prevCacheDir = env.cacheDir;
    const prevAllowRemote = env.allowRemoteModels;
    if (cacheDir !== undefined) env.cacheDir = cacheDir;
    env.allowRemoteModels = !localFilesOnly;
    try {
      const extractor = await pipeline(
        'feature-extraction',
        modelId,
        cacheDir !== undefined
          ? { dtype: 'q8', local_files_only: localFilesOnly, cache_dir: cacheDir }
          : { dtype: 'q8', local_files_only: localFilesOnly },
      );
      return ok(extractor);
    } catch (cause) {
      return toEmbedderError(modelId, 'load', cause);
    } finally {
      env.cacheDir = prevCacheDir;
      env.allowRemoteModels = prevAllowRemote;
    }
  });
}

async function getPipeline(
  modelId: string,
  cacheDir: string | undefined,
  localFilesOnly: boolean,
): Promise<Result<FeatureExtractionPipeline>> {
  const key = JSON.stringify([modelId, cacheDir ?? null, localFilesOnly]);
  let pending = pipelineCache.get(key);
  if (pending === undefined) {
    pending = loadPipeline(modelId, cacheDir, localFilesOnly);
    pipelineCache.set(key, pending);
  }
  const res = await pending;
  // Evict failed loads so transient offline or bad-cache errors never poison later calls.
  if (!res.ok && pipelineCache.get(key) === pending) {
    pipelineCache.delete(key);
  }
  return res;
}

async function runSingleEmbedding(
  extractor: FeatureExtractionPipeline,
  text: string,
  modelId: string,
): Promise<Result<Float32Array>> {
  try {
    const output = await extractor(text, { pooling: 'mean', normalize: true });
    const rawData: unknown = output.data;
    if (!(rawData instanceof Float32Array) || rawData.length !== EMBEDDING_DIMS) {
      return toEmbedderError(
        modelId,
        'embed',
        new Error(`Unexpected tensor output shape for ${modelId}`),
      );
    }
    const vector = new Float32Array(rawData);
    const badIndex = findNonFiniteIndex(vector);
    if (badIndex !== -1) {
      return toEmbedderError(
        modelId,
        'embed',
        new Error(`Non-finite embedding value at index ${String(badIndex)}`),
      );
    }
    return ok(vector);
  } catch (cause) {
    return toEmbedderError(modelId, 'embed', cause);
  }
}

export async function embedBatch(
  texts: readonly string[],
  options?: EmbedderOptions,
): Promise<Result<readonly Float32Array[]>> {
  if (texts.length === 0) return ok([]);
  const blankIndex = texts.findIndex((entry) => entry.trim().length === 0);
  if (blankIndex !== -1) {
    return validationErr(`texts[${String(blankIndex)}]`, 'Embedding input text must not be blank');
  }
  const modelId = options?.modelId ?? EMBEDDER_MODEL_ID;
  const localFilesOnly = options?.localFilesOnly ?? false;
  const pipeRes = await getPipeline(modelId, options?.cacheDir, localFilesOnly);
  if (!pipeRes.ok) return pipeRes;

  const vectors: Float32Array[] = [];
  for (const text of texts) {
    const vecRes = await runSingleEmbedding(pipeRes.value, text, modelId);
    if (!vecRes.ok) return vecRes;
    vectors.push(vecRes.value);
  }
  return ok(vectors);
}

export async function embedText(
  text: string,
  options?: EmbedderOptions,
): Promise<Result<Float32Array>> {
  if (text.trim().length === 0) {
    return validationErr('text', 'Embedding input text must not be blank');
  }
  const batchRes = await embedBatch([text], options);
  if (!batchRes.ok) return batchRes;
  const first = batchRes.value[0];
  if (first === undefined) {
    return toEmbedderError(
      options?.modelId ?? EMBEDDER_MODEL_ID,
      'embed',
      new Error('Embedder returned empty batch for single text'),
    );
  }
  return ok(first);
}

export async function embedTextOrDegrade(
  text: string,
  options?: EmbedderOptions,
): Promise<Result<Float32Array | null>> {
  const res = await embedText(text, options);
  if (res.ok) return res;
  if (res.error.code === 'EMBEDDER_ERROR') {
    return ok(null, ['embedder_unavailable']);
  }
  return res;
}

export function resetEmbedderCache(): void {
  pipelineCache.clear();
}
