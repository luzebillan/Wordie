export type SketchFallback =
  | 'sketch_unconfigured'
  | 'sketch_no_match'
  | 'sketch_unavailable'
  | 'sketch_quota'
  | 'sketch_timeout'
  | 'sketch_custom_prompt';

type Err<C extends string, F> = Readonly<{ code: C; message: string } & F>;

export type GenerationStage = 'rewrite-pass-a' | 'rewrite-pass-b' | 'generate-revision-exercise';
export type GenerationFailure =
  'timeout' | 'network' | 'quota' | 'rate_limit' | 'auth' | 'provider' | 'response_format';

export type DomainError =
  | Err<'VALIDATION_ERROR', { issues: readonly Readonly<{ path: string; message: string }>[] }>
  | Err<'NOT_FOUND', { entity: 'card' | 'tag' | 'review_log' | 'image'; id: string | number }>
  | Err<'CONFLICT_ERROR', { reason: string }>
  | Err<'DB_ERROR', { action: string; sqliteCode?: string }>
  | Err<'EMBEDDER_ERROR', { modelId: string; cause: string }>
  | Err<'LLM_UNCONFIGURED', { missing: 'aiUrl' | 'aiKey' | 'aiModel' }>
  | Err<
      'LLM_UNREACHABLE',
      {
        statusCode?: number;
        endpoint: string;
        stage?: GenerationStage;
        failure?: GenerationFailure;
      }
    >
  | Err<
      'LLM_SCHEMA_INVALID',
      { promptId: string; attempts: 2; validationError: string; isCustomPrompt: boolean }
    >
  | Err<
      'EXTERNAL_API_ERROR',
      {
        service: 'sketch_engine' | 'image_download';
        statusCode?: number;
        timedOut?: boolean;
        sketchReason?: SketchFallback;
        retryAfterMs?: number;
      }
    >
  | Err<
      'FS_ARCHIVE_ERROR',
      { action: 'read' | 'write' | 'backup_export' | 'backup_import'; path?: string }
    >
  | Err<'UPDATER_ERROR', { stage: 'check' | 'download' | 'install' }>;

export type DomainErrorCode = DomainError['code'];
