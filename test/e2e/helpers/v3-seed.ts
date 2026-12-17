import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createNewCardDefaults, validateCreateCardInput } from '../../../src/domain/cards';
import { openDatabase } from '../../../src/main/boundary/db/connection';
import { insertCard } from '../../../src/main/boundary/db/repos/cards-repo';
import { importReviewLog } from '../../../src/main/boundary/db/repos/review-logs-repo';
import { setSettings } from '../../../src/main/boundary/db/repos/settings-repo';
import { EMBEDDING_DIMS } from '../../../src/main/boundary/embedder';
import type { Result } from '../../../src/shared/contracts/result';
export const LOCAL_HF_CACHE = 'C:\\Users\\luzeb\\Documents\\wordie-spike-cache\\hf';
const LOCAL_M1_ONNX = join(
  LOCAL_HF_CACHE,
  'Xenova',
  'paraphrase-multilingual-MiniLM-L12-v2',
  'onnx',
  'model_quantized.onnx',
);

const SYNTHETIC_IMAGE_FILENAME = 'img_1700000001003_12345678.png';
const VALID_1X1_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

export function hasLocalM1Cache(): boolean {
  return existsSync(LOCAL_M1_ONNX);
}

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

const tags = [
  { domain: 'Optics', field: 'Lasers' },
  { domain: 'Physics', field: 'Waves' },
];
const cards = [
  [
    5,
    {
      kind: 'glossary',
      termCn: '光子谐振',
      termEn: 'photon resonance',
      defCn: '光波共振',
      defEn: 'Light wave resonance.',
      tags,
    },
  ],
  [
    10,
    {
      kind: 'useful_expression',
      expression: 'amber lantern glow',
      definition: 'Soft warm lamp light.',
      style: 'Formal',
    },
  ],
  [
    20,
    {
      kind: 'useful_expression',
      expression: 'velvet hush',
      definition: 'Quiet across the whole hall.',
      style: 'General',
    },
  ],
  [30, { kind: 'daily_word', promptZh: '打开开关', candidates: ['put on', 'turn on'] }],
  [
    31,
    {
      kind: 'daily_word',
      promptZh: '木质书架',
      candidates: ['oak bookcase'],
      imageFilename: SYNTHETIC_IMAGE_FILENAME,
    },
  ],
  [
    41,
    {
      kind: 'glossary',
      termCn: '磁通密度',
      termEn: 'magnetic flux density',
      defCn: '磁力线密度',
      defEn: 'Magnetic field density.',
      tags: [],
    },
  ],
  [
    50,
    {
      kind: 'ready_version',
      sourceZh: '清晨微风',
      translationsEn: ['morning breeze'],
      syntacticCategory: 'Noun Phrase',
    },
  ],
] as const;

export async function seedV3Database(targetDir: string): Promise<void> {
  const images = join(targetDir, 'images');
  mkdirSync(images, { recursive: true });
  writeFileSync(
    join(images, SYNTHETIC_IMAGE_FILENAME),
    Buffer.from(VALID_1X1_PNG_BASE64, 'base64'),
  );
  const db = unwrap(openDatabase(join(targetDir, 'wordie.sqlite')));
  try {
    const nowIso = '2025-01-01T08:15:00.000Z';
    const base = createNewCardDefaults(nowIso);
    for (const [id, input] of cards) {
      const draft = unwrap(validateCreateCardInput(input));
      const vector = new Float32Array(EMBEDDING_DIMS);
      vector[id] = 1;
      const initial =
        id === 10
          ? {
              ...base,
              encounterCount: 5,
              state: 2 as const,
              repetitions: 4,
              intervalDays: 12,
              easeFactor: 2.65,
              lapses: 1,
            }
          : base;
      unwrap(
        await insertCard(db, {
          id,
          draft,
          embeddingBlob: Buffer.from(vector.buffer),
          nowIso,
          initial,
        }),
      );
    }
    const { state, repetitions, intervalDays, easeFactor, lapses, nextReviewDate } = base;
    for (const cardId of [5, 10]) {
      unwrap(
        await importReviewLog(db, {
          cardId,
          rating: 'good',
          isCorrect: true,
          isFirstTry: true,
          reviewedAt: nowIso,
          previousState: { state, repetitions, intervalDays, easeFactor, lapses, nextReviewDate },
        }),
      );
    }
    unwrap(
      await setSettings(db, {
        theme: 'light',
        skipSplashScreen: false,
        semanticMatchDistance: 1.4,
      }),
    );
  } finally {
    unwrap(await db.close());
  }
}
