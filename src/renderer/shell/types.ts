import type { DomainError } from '../../shared/contracts/errors';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import type { DegradedReason, Result } from '../../shared/contracts/result';
import type { AppSettings } from '../../shared/contracts/settings';
import type { IpcClient } from '../boundary/ipc-client';

export type DashboardView = 'new-cards' | 'library' | 'revision' | 'practice';
export type SettingsTabId =
  'general' | 'api' | 'prompts' | 'shortcuts' | 'taxonomy' | 'data' | 'developer' | 'about';
export type SubmittedSearch = Readonly<{ query: string; seq: number }>;
export type DashboardStats = IpcChannelMap['get-dashboard-stats']['res'];
export type ToastKind = 'error' | 'info';
export type ToastItem = Readonly<{
  id: number;
  kind: ToastKind;
  message: string;
  code?: DomainError['code'];
}>;

export type UpdaterBarState =
  | Readonly<{ status: 'idle' }>
  | Readonly<{ status: 'available'; version: string }>
  | Readonly<{ status: 'downloading'; version?: string; percent: number }>
  | Readonly<{ status: 'downloaded'; version: string }>;

export type PracticeActivity = Readonly<{
  hasContent: boolean;
  running: boolean;
}>;

export type PageSlotProps = Readonly<{
  view: DashboardView;
  client: IpcClient;
  settings: AppSettings | null;
  stats: DashboardStats | null;
  searchQuery: string;
  submittedSearch?: SubmittedSearch | null;
  onNavigate: (view: DashboardView) => void;
  onSearchSubmit: (query: string) => void;
  onReportResult: <T>(result: Result<T>) => void;
  onDismissDegraded?: (reason: DegradedReason) => void;
  onNotify: (kind: ToastKind, message: string) => void;
  onRefreshStats: () => Promise<void>;
  onSettingsSaved?: (next: AppSettings) => void;
  onOpenSettings?: (tab?: SettingsTabId) => void;
  drillCardId?: number | null;
  onStartDrill?: (cardId: number) => void;
  onClearDrill?: () => void;
}>;

export type SettingsSlotProps = Readonly<{
  client: IpcClient;
  settings: AppSettings;
  onSettingsSaved: (next: AppSettings) => void;
  onClose: () => void;
  onReportResult: <T>(result: Result<T>) => void;
  onNotify: (kind: ToastKind, message: string) => void;
  onRefreshStats?: () => Promise<void>;
  initialTab?: SettingsTabId;
  updater?: UpdaterBarState;
  onUpdaterAction?: (action: 'start-download' | 'cancel-download' | 'quit-and-install') => void;
}>;

export const DEGRADED_MESSAGES: Readonly<Record<DegradedReason, string>> = {
  sketch_unconfigured: 'Sketch Engine is not configured. Using AI alone for cloze exercises.',
  sketch_no_match: 'No suitable corpus example found. Using AI alone for this exercise.',
  sketch_unavailable: 'Sketch Engine unavailable. Using AI alone for cloze exercises.',
  sketch_quota: 'Sketch Engine usage limit reached. Using AI alone for cloze exercises.',
  sketch_timeout: 'Sketch Engine timed out. Using AI alone for this exercise.',
  sketch_custom_prompt: 'The custom cloze prompt lacks {{corpus}}. Using AI alone.',
  semantic_matches_unavailable: 'Semantic search failed. Showing local text matches.',
  refinement_unavailable:
    'LLM refinement unavailable. Showing local matches. Check AI & Models or try again.',
  embedder_unavailable:
    'Degraded mode (embedder_unavailable): Local embedding model is offline; lexical search only.',
  intent_extraction_empty:
    'Degraded mode (intent_extraction_empty): Rewrite intent extraction was empty; using window fallback.',
};
