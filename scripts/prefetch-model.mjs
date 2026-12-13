import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { env, pipeline } from '@huggingface/transformers';

const MODEL_ID = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
const targetDir = resolve(process.argv[2] ?? 'resources/models');

mkdirSync(targetDir, { recursive: true });
env.cacheDir = targetDir;
env.allowRemoteModels = true;

console.log(`Prefetching ${MODEL_ID} (dtype=q8) into ${targetDir}...`);
const extractor = await pipeline('feature-extraction', MODEL_ID, {
  dtype: 'q8',
  cache_dir: targetDir,
});
await extractor('warmup', { pooling: 'mean', normalize: true });
console.log(`Model ready in ${targetDir}`);
