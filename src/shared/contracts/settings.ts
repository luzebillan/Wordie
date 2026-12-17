export type PromptId =
  | 'generate-expression'
  | 'generate-daily-word'
  | 'generate-glossary'
  | 'generate-ready-version'
  | 'generate-revision-cloze'
  | 'practice-essentials'
  | 'practice-ai-version'
  | 'rewrite-pass-a'
  | 'refine-draft-matches'
  | 'rewrite-pass-b';
export type ShortcutId =
  | 'nav.newCards'
  | 'nav.library'
  | 'nav.revision'
  | 'nav.practice'
  | 'nav.search'
  | 'nav.settings'
  | 'modal.close'
  | 'card.submit'
  | 'card.clear'
  | 'card.new'
  | 'practice.clear'
  | 'revision.flip'
  | 'revision.forget'
  | 'revision.hard'
  | 'revision.easy'
  | 'revision.undo'
  | 'revision.shuffle'
  | 'revision.edit'
  | 'revision.save'
  | 'revision.cancel'
  | 'tab.usefulExpressions'
  | 'tab.dailyWords'
  | 'tab.glossary'
  | 'tab.readyVersions';
export type RewriteLimits = Readonly<{
  rewriteMaxCandidates: number;
  rewriteMinSimilarity: number | null;
}>;
export const DEFAULT_REWRITE_LIMITS: RewriteLimits = {
  rewriteMaxCandidates: 100,
  rewriteMinSimilarity: null,
};

export type AppSettings = RewriteLimits &
  Readonly<{
    skipSplashScreen: boolean;
    theme: 'system' | 'light' | 'dark';
    themeColor: string;
    autoDownloadUpdates: boolean;
    sketchEngineUrl: string;
    sketchEngineKey: string;
    sketchEngineValidUntil: string;
    sketchEnabled: boolean;
    allowAiOnlyFallback: boolean;
    clozeLookahead: number;
    clozeConcurrency: number;
    sketchExcerptCount: number;
    sketchCheckedAt: string;
    aiUrl: string;
    aiKey: string;
    aiModel: string;
    semanticMatchDistance: number;
    developerMode: boolean;
    showPipelineInspector: boolean;
    llmRefinement: boolean;
    practiceUsageCount: number;
    customPrompts: Partial<Record<PromptId, string>>;
    customShortcuts: Record<ShortcutId, string>;
  }>;
export type V2SkippedCardReason =
  'image_only_missing_asset' | 'reversed_language_fields' | 'malformed_v2_card';
export type V2ImportReport = Readonly<{
  sourceCardCount: number;
  importedCardCount: number;
  skippedCards: ReadonlyArray<Readonly<{ id: number; reason: V2SkippedCardReason }>>;
  normalizedNewlineCardIds: readonly number[];
  untaggedGlossaryIds: readonly number[];
  clearedImageRefs: readonly number[];
  importedTagCount: number;
  importedReviewLogCount: number;
  skippedReviewLogIds: readonly number[];
}>;
