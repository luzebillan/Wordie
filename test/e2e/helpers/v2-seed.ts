import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { EMBEDDING_DIMS } from '../../../src/main/boundary/embedder';
import { ok, type Result } from '../../../src/shared/contracts/result';

const LOCAL_ARCHIVE_DIR = 'C:\\Users\\luzeb\\Documents\\wordie-archive-2026-10-27\\appdata-wordie';
export const LOCAL_ARCHIVE_SQLITE = join(LOCAL_ARCHIVE_DIR, 'wordie.sqlite');
export const LOCAL_ARCHIVE_CONFIG = join(LOCAL_ARCHIVE_DIR, 'config.json');
export const LOCAL_HF_CACHE = 'C:\\Users\\luzeb\\Documents\\wordie-spike-cache\\hf';
const LOCAL_M1_ONNX = join(
  LOCAL_HF_CACHE,
  'Xenova',
  'paraphrase-multilingual-MiniLM-L12-v2',
  'onnx',
  'model_quantized.onnx',
);

export const SYNTHETIC_IMAGE_FILENAME = 'img_1700000001003_12345678.png';
const VALID_1X1_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

const V2_DDL = `
CREATE TABLE cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  style TEXT,
  label TEXT,
  imageUrl TEXT,
  sourceContext TEXT,
  useCount INTEGER DEFAULT 0,
  encounterCount INTEGER DEFAULT 1,
  manualReviewCount INTEGER DEFAULT 0,
  repetitions INTEGER DEFAULT 1,
  interval INTEGER DEFAULT 1,
  easeFactor REAL DEFAULT 2.5,
  nextReviewDate TEXT DEFAULT '2025-01-15T19:00:00.000Z',
  createdAt TEXT DEFAULT '2025-01-01 08:15:00',
  updatedAt TEXT DEFAULT '2025-01-10 10:38:07',
  state INTEGER DEFAULT 0,
  lapses INTEGER DEFAULT 0,
  embedding TEXT
);
CREATE TABLE card_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cardId INTEGER NOT NULL,
  domain TEXT NOT NULL COLLATE NOCASE,
  field TEXT COLLATE NOCASE
);
CREATE TABLE review_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cardId INTEGER NOT NULL,
  isCorrect BOOLEAN NOT NULL,
  rating TEXT,
  elapsedTime REAL,
  isFirstTry BOOLEAN NOT NULL,
  previousState TEXT,
  reviewDate TEXT
);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

const V2_SEED_SQL = `
INSERT INTO cards (id,type,front,back,style,label,imageUrl) VALUES
  (5,'Glossary','光子谐振'||char(10)||'photon resonance','光波共振'||char(10)||'Light wave resonance.',NULL,'Optics/Lasers, Physics/Waves',NULL),
  (10,'Useful Expressions','amber lantern glow','Soft warm lamp light.','Formal',NULL,NULL),
  (11,'Daily Words','[Image Only]','ceramic ladle',NULL,NULL,'img_1700000001001_deadbeef.png'),
  (20,'Useful Expressions','velvet hush','Quiet across'||char(10)||'  the whole hall.','General',NULL,NULL),
  (30,'Daily Words','打开开关','put on / turn on',NULL,NULL,'img_1700000001002_cafebabe.webp'),
  (31,'Daily Words','木质书架','oak bookcase',NULL,NULL,'${SYNTHETIC_IMAGE_FILENAME}'),
  (32,'Daily Words','teapot','茶壶',NULL,NULL,NULL),
  (41,'Glossary','磁通密度'||char(10)||'magnetic flux density','磁力线密度'||char(10)||'Magnetic field density.',NULL,NULL,NULL),
  (50,'Ready Versions','清晨微风','morning breeze',NULL,'Noun Phrase',NULL);
UPDATE cards
  SET useCount=3,encounterCount=5,manualReviewCount=2,repetitions=4,interval=12,easeFactor=2.65,state=2,lapses=1
  WHERE id=10;
INSERT INTO card_tags (cardId,domain,field) VALUES (5,'Optics','Lasers'),(5,'Physics','Waves');
INSERT INTO settings VALUES
  ('theme','light'),
  ('aiModel','old-model'),
  ('semanticMatchDistance','1.4'),
  ('aiKey','sk-secret'),
  ('semantic_model_version','minilm_v1');
`;

export function hasLocalM1Cache(): boolean {
  return existsSync(LOCAL_M1_ONNX);
}

export function hasRealArchiveAndModel(): boolean {
  return (
    existsSync(LOCAL_ARCHIVE_SQLITE) &&
    existsSync(LOCAL_ARCHIVE_CONFIG) &&
    existsSync(LOCAL_M1_ONNX)
  );
}

export function createValidPngBuffer(): Buffer {
  return Buffer.from(VALID_1X1_PNG_BASE64, 'base64');
}

export function sha256File(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

export function makeSyntheticUnitVec(text: string): Float32Array {
  const digest = createHash('sha256').update(text).digest();
  const vec = new Float32Array(EMBEDDING_DIMS);
  let normSq = 0;
  for (let i = 0; i < EMBEDDING_DIMS; i += 1) {
    const byte = digest[i % digest.length] ?? 0;
    const val = (byte - 127.5) / 127.5;
    vec[i] = val;
    normSq += val * val;
  }
  const inv = 1 / Math.sqrt(normSq);
  for (let i = 0; i < EMBEDDING_DIMS; i += 1) {
    vec[i] = (vec[i] ?? 0) * inv;
  }
  return vec;
}

export function syntheticEmbedBatch(
  texts: readonly string[],
): Promise<Result<readonly Float32Array[]>> {
  return Promise.resolve(ok(texts.map((text) => makeSyntheticUnitVec(text))));
}

function buildPreviousStateJson(
  state: number,
  repetitions: number,
  interval: number,
  encounterCount: number,
): string {
  return JSON.stringify({
    state,
    repetitions,
    interval,
    easeFactor: 2.5,
    lapses: 0,
    nextReviewDate: '2025-01-14T19:00:00.000Z',
    encounterCount,
  });
}

export type SeededV2Archive = Readonly<{
  sqlitePath: string;
  configJsonPath: string;
  imagePath: string;
}>;

function insertSyntheticReviewLogs(db: Database.Database): void {
  const insertLog = db.prepare(
    'INSERT INTO review_logs (id,cardId,isCorrect,rating,elapsedTime,isFirstTry,previousState,reviewDate) VALUES (?,?,?,?,?,?,?,?)',
  );
  insertLog.run(
    1,
    10,
    0,
    'again',
    1.9,
    1,
    buildPreviousStateJson(2, 3, 8, 4),
    '2025-01-20T05:48:09.630Z',
  );
  insertLog.run(
    2,
    30,
    1,
    'easy',
    1.1,
    1,
    buildPreviousStateJson(0, 1, 1, 1),
    '2025-01-20T05:49:27.232Z',
  );
  insertLog.run(
    3,
    11,
    1,
    'good',
    2.2,
    1,
    buildPreviousStateJson(0, 1, 1, 1),
    '2025-01-20T05:49:30.478Z',
  );
}

export function seedSyntheticV2Archive(
  targetDir: string,
  opts?: Readonly<{ aiKey?: string }>,
): SeededV2Archive {
  mkdirSync(join(targetDir, 'images'), { recursive: true });
  const sqlitePath = join(targetDir, 'wordie.sqlite');
  const configJsonPath = join(targetDir, 'config.json');
  const imagePath = join(targetDir, 'images', SYNTHETIC_IMAGE_FILENAME);
  writeFileSync(imagePath, createValidPngBuffer());

  const db = new Database(sqlitePath);
  try {
    db.exec(`${V2_DDL}\n${V2_SEED_SQL}`);
    if (opts?.aiKey !== undefined) {
      db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(opts.aiKey, 'aiKey');
    }
    insertSyntheticReviewLogs(db);
  } finally {
    db.close();
  }

  const configPayload = {
    aiModel: 'gemini-3.8-flash',
    skipSplashScreen: 'false',
    practiceUsageCount: '4',
    sketchEngineKey: 'se-secret',
  };
  writeFileSync(configJsonPath, JSON.stringify(configPayload));
  return { sqlitePath, configJsonPath, imagePath };
}
