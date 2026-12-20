import type { Generated, Selectable } from 'kysely';

type GenNum = Generated<number>;
type CardIdentity = { id: GenNum; language_pair: Generated<string>; kind: string };
type CardContent = { expression: string; meaning: string; payload_json: string };
type CardCols = { style: string | null; syntactic_category: string | null };
type CardMedia = { image_filename: string | null; embedding_blob: Buffer; lapses: GenNum };
type CardCounts = { encounter_count: GenNum; use_count: GenNum; manual_review_count: GenNum };
type CardSrs = { state: GenNum; repetitions: GenNum; interval_days: GenNum; ease_factor: GenNum };
type CardDates = { next_review_date: string; created_at: string; updated_at: string };
type CardsTable = CardIdentity &
  CardContent &
  CardCols &
  CardMedia &
  CardCounts &
  CardSrs &
  CardDates;

type ReviewLogsCore = { id: GenNum; card_id: number; rating: string; reviewed_at: string };
type ReviewLogsTable = ReviewLogsCore & {
  is_correct: number;
  is_first_try: number;
  previous_state_json: string;
};

export interface DatabaseSchema {
  cards: CardsTable;
  taxonomy_fields: { domain: string; field: string; sort_order: Generated<number> };
  card_tags: { card_id: number; domain: string; field: string };
  review_logs: ReviewLogsTable;
  cloze_history: { id: GenNum; card_id: number; kind: 'corpus' | 'exercise'; fingerprint: string };
  settings: { key: string; value: string };
  db_meta: { key: string; value: string };
  cards_fts: { rowid: number; segmented_text: string };
}

export type CardRow = Selectable<CardsTable>;
export type CardMetaRow = Omit<CardRow, 'embedding_blob'>;
export type ReviewLogRow = Selectable<ReviewLogsTable>;
