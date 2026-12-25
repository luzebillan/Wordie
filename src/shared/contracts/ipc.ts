import type {
  CardEntity,
  CardKind,
  CreateCardInput,
  LibraryQueryInput,
  LibraryQueryResult,
  SrsState,
} from './cards';
import type { TaxonomyTag, UpdateCardInput } from './cards';
import type { DomainError } from './errors';
import type { PromptOutputMap as P } from './prompts';
import type { Result, SketchFallback } from './result';
import type {
  ProbeRewriteCardRequest,
  ProbeRewriteCardResponse,
  RewritePipelineTrace,
} from './rewrite-trace';
import type { AppSettings, PromptId, ShortcutId } from './settings';

type EditBase = Readonly<{
  span: string;
  start: number;
  end: number;
  replacement: string;
  explanation: string;
}>;
export type CorrectionEdit = EditBase & Readonly<{ kind: 'correction' }>;
export type VocabularyEdit = EditBase & Readonly<{ kind: 'vocabulary'; cardId: number }>;
export type PracticeRewriteResponse = Readonly<{
  originalDraft: string;
  correctedDraft: string;
  corrections: readonly CorrectionEdit[];
  vocabularyEdits: readonly VocabularyEdit[];
  emptyReason?: 'no_matching_cards_in_bank';
  diagnostics: Readonly<{
    candidateCount: number;
    rejectedByValidator: Readonly<{
      rw21aSpanMissing: number;
      rw21bNoOp: number;
      rw21cCardMismatch: number;
      rw22AlreadyUsed: number;
      overlappingSpan: number;
    }>;
  }>;
  trace?: RewritePipelineTrace;
}>;
export type ReviewRating = 'forgot' | 'hard' | 'good' | 'easy';
export type RevisionCloze = P['generate-revision-exercise'] &
  Readonly<{ source?: { excerpts: number; fallback?: SketchFallback } }>;
export type RevisionClozeEntry =
  | Readonly<{ cardId: number; epoch: number; status: 'pending' }>
  | Readonly<{
      cardId: number;
      epoch: number;
      status: 'ready';
      cloze: RevisionCloze;
    }>
  | Readonly<{ cardId: number; epoch: number; status: 'failed'; error: DomainError }>;
export type RevisionPrefetchSnapshot = Readonly<{
  entries: readonly RevisionClozeEntry[];
  circuitPaused: boolean;
  pauseError?: DomainError;
}>;
export type RevisionClozeEvent =
  | Readonly<{ type: 'entry-removed'; cardId: number; epoch: number }>
  | Readonly<{ type: 'entry-updated'; entry: RevisionClozeEntry }>
  | Readonly<{ type: 'circuit-paused'; error: DomainError }>
  | Readonly<{ type: 'circuit-resumed' }>;
export type WindowMaximizedEvent = Readonly<{ isMaximized: boolean }>;
export type PickFileMode = 'save-backup' | 'open-backup' | 'open-image';
export type AppLogsSummary = Readonly<{
  fileCount: number;
  totalBytes: number;
  retentionDays: number;
}>;
export type AppInfo = Readonly<{
  appVersion: string;
  isPackaged: boolean;
  platform: string;
  arch: string;
  versions: Readonly<{
    electron: string;
    chrome: string;
    node: string;
  }>;
  dataVersion: number;
  embedderModel: string;
  logs: AppLogsSummary;
}>;
export type UpdaterEvent = Readonly<{
  type: 'update-available' | 'download-progress' | 'update-downloaded' | 'update-error';
  version?: string;
  percent?: number;
  error?: DomainError;
}>;

type Ipc<Req, Res> = Readonly<{ req: Readonly<Req>; res: Readonly<Res> }>;
type Ids = { ids: readonly [number, ...number[]] };
type Updated = { updatedCards: number };
type TaxItem = Readonly<{ domain: string; field: string; sortOrder: number }>;
type Counter = 'encounterCount' | 'useCount' | 'manualReviewCount';

export type IpcChannelMap = Readonly<{
  'get-cards': Ipc<{ kind?: CardKind; state?: SrsState; tag?: TaxonomyTag }, readonly CardEntity[]>;
  'query-library-cards': Ipc<LibraryQueryInput, LibraryQueryResult>;
  'get-card': Ipc<{ id: number }, CardEntity>;
  'create-card': Ipc<CreateCardInput, CardEntity>;
  'update-card': Ipc<UpdateCardInput, CardEntity>;
  'delete-cards': Ipc<Ids, { deletedCount: number }>;
  'reset-cards-progress': Ipc<Ids, { resetCount: number }>;
  'search-cards': Ipc<{ query: string; limit?: number }, readonly CardEntity[]>;
  'match-draft': Ipc<
    { kind: CardKind; terms: readonly string[]; text: string; semantic: boolean },
    readonly { card: CardEntity; exact: boolean; similarity: number | null }[]
  >;
  'refine-draft-matches': Ipc<{ text: string; ids: readonly number[] }, readonly number[]>;
  'find-similar-cards': Ipc<
    { text: string; limit?: number; excludeId?: number },
    readonly Readonly<{ card: CardEntity; similarity: number }>[]
  >;
  'get-random-cards': Ipc<{ limit: number; kind?: CardKind }, readonly CardEntity[]>;
  'increment-card-counter': Ipc<{ id: number; counter: Counter }, CardEntity>;
  'upload-local-image': Ipc<{ sourcePath: string }, { imageFilename: string }>;
  'download-image': Ipc<{ url: string }, { imageFilename: string }>;
  'get-due-cards': Ipc<{ limit?: number }, readonly CardEntity[]>;
  'review-card': Ipc<
    { id: number; rating: ReviewRating },
    { card: CardEntity; reviewLogId: number; rating: ReviewRating; requeueInSession: boolean }
  >;
  'undo-review': Ipc<{ reviewLogId: number }, CardEntity>;
  'sync-revision-prefetch': Ipc<
    {
      upcomingCardIds: readonly number[];
      activeCardId?: number;
      resumePaused?: boolean;
      retryFailed?: boolean;
    },
    RevisionPrefetchSnapshot
  >;
  'get-dashboard-stats': Ipc<
    void,
    {
      dueCount: number;
      reviewedTodayCount: number;
      retentionRate: number | null;
      nextDueAt: string | null;
      totalCards: number;
      byKind: Record<CardKind, Readonly<{ total: number; due: number; reviewedToday: number }>>;
    }
  >;
  'generate-expression': Ipc<{ expression: string; context?: string }, P['generate-expression']>;
  'generate-daily-word': Ipc<
    { promptZh: string; imageFilename?: string; context?: string },
    P['generate-daily-word']
  >;
  'generate-glossary': Ipc<{ term: string; context?: string }, P['generate-glossary']>;
  'generate-ready-version': Ipc<{ text: string }, P['generate-ready-version']>;
  'generate-revision-cloze': Ipc<{ cardId: number; forceRegenerate?: boolean }, RevisionCloze>;
  'practice-essentials': Ipc<{ draft: string }, P['practice-essentials']>;
  'practice-ai-version': Ipc<{ draft: string }, P['practice-ai-version']>;
  'practice-rewrite': Ipc<{ draft: string }, PracticeRewriteResponse>;
  'probe-rewrite-card': Ipc<ProbeRewriteCardRequest, ProbeRewriteCardResponse>;
  'get-settings': Ipc<
    void,
    {
      settings: AppSettings;
      defaultPrompts: Record<PromptId, string>;
      defaultShortcuts: Record<ShortcutId, string>;
    }
  >;
  'save-settings': Ipc<Partial<AppSettings>, AppSettings>;
  'validate-sketch-engine': Ipc<{ url: string; apiKey: string }, { checkedAt: string }>;
  'validate-ai-api': Ipc<
    { url: string; apiKey: string; model: string },
    { model: string; latencyMs: number }
  >;
  'list-ai-models': Ipc<{ url: string; apiKey: string }, { models: readonly string[] }>;
  'check-ai-balance': Ipc<{ url: string; apiKey: string }, { remaining: number }>;
  'get-taxonomy-counts': Ipc<void, readonly (TaxItem & Readonly<{ cardCount: number }>)[]>;
  'upsert-taxonomy-field': Ipc<TaxonomyTag & { sortOrder?: number }, TaxonomyTag>;
  'delete-taxonomy-field': Ipc<{ domain: string; field?: string }, { deletedCount: number }>;
  'reorder-taxonomy-fields': Ipc<{ items: readonly TaxItem[] }, { updatedCount: number }>;
  'migrate-glossary-domain': Ipc<{ fromDomain: string; toDomain: string }, Updated>;
  'migrate-glossary-field': Ipc<
    { domain: string; fromField: string; toField: string; targetDomain?: string },
    Updated
  >;
  'get-orphaned-glossary-tags': Ipc<
    void,
    readonly (TaxonomyTag & { readonly cardCount: number })[]
  >;
  'batch-migrate-glossary-tags': Ipc<
    { mappings: readonly Readonly<{ from: TaxonomyTag; to: TaxonomyTag | null }>[] },
    Updated
  >;
  'restore-default-taxonomy': Ipc<void, { addedCount: number }>;
  'export-data': Ipc<
    { destinationPath?: string },
    { archivePath: string; cardCount: number; imageCount: number }
  >;
  'import-data': Ipc<
    { archivePath: string },
    { cardCount: number; tagCount: number; reviewLogCount: number; imageCount: number }
  >;
  'pick-file': Ipc<{ mode: PickFileMode; defaultPath?: string }, { filePath: string | null }>;
  'clear-data': Ipc<{ confirm: true }, { cleared: true }>;
  'window-control': Ipc<
    { action: 'minimize' | 'toggle-maximize' | 'close' | 'is-maximized' },
    { isMaximized: boolean }
  >;
  'updater-control': Ipc<
    { action: 'get-version' | 'check' | 'start-download' | 'cancel-download' | 'quit-and-install' },
    { version: string; updateAvailable?: boolean }
  >;
  'open-logs': Ipc<void, { opened: true }>;
  'get-app-info': Ipc<void, AppInfo>;
  ping: Ipc<void, 'pong'>;
}>;
export type IpcChannel = keyof IpcChannelMap;
export type WordieApi = Readonly<{
  invoke: <C extends IpcChannel>(
    channel: C,
    ...args: [undefined] extends [IpcChannelMap[C]['req']] ? [] : [payload: IpcChannelMap[C]['req']]
  ) => Promise<Result<IpcChannelMap[C]['res']>>;
  onWindowMaximized: (listener: (event: WindowMaximizedEvent) => void) => () => void;
  onUpdaterEvent: (listener: (event: UpdaterEvent) => void) => () => void;
  onRevisionClozeEvent: (listener: (event: RevisionClozeEvent) => void) => () => void;
  getPathForFile?: (file: File) => string;
}>;
