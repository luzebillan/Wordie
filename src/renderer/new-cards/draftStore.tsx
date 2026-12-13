import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import type {
  CardKind,
  RegisterStyle,
  SyntacticCategory,
  TaxonomyTag,
} from '../../shared/contracts/cards';

export type DailyRow = Readonly<{ id: number; expression: string; nuance: string }>;
export type DailyDraft = Readonly<{
  promptZh: string;
  context: string;
  rows: readonly DailyRow[];
  localPath: string;
  imageUrl: string;
  imageFilename: string | null;
}>;

export type UsefulExpressionDraft = Readonly<{
  expression: string;
  context: string;
  definition: string;
  nuance: string;
  examplesText: string;
  style: RegisterStyle;
}>;

export type GlossaryDraft = Readonly<{
  termCn: string;
  termEn: string;
  context: string;
  defCn: string;
  defEn: string;
  tags: readonly TaxonomyTag[];
}>;

type ReadyTranslationRow = Readonly<{ id: number; text: string }>;

export type ReadyDraft = Readonly<{
  sourceZh: string;
  rows: readonly ReadyTranslationRow[];
  syntacticCategory: SyntacticCategory;
}>;

type DraftMap = Readonly<{
  useful_expression: UsefulExpressionDraft;
  daily_word: DailyDraft;
  glossary: GlossaryDraft;
  ready_version: ReadyDraft;
}>;

type FormStatus = Readonly<{ busy: string | null; error: string | null }>;
type StatusMap = Readonly<Record<CardKind, FormStatus>>;
type DirtyMap = Readonly<Record<CardKind, boolean>>;
type DraftUpdater<K extends CardKind> = DraftMap[K] | ((prev: DraftMap[K]) => DraftMap[K]);

const EMPTY_EXPRESSION: UsefulExpressionDraft = {
  expression: '',
  context: '',
  definition: '',
  nuance: '',
  examplesText: '',
  style: 'General',
};

const EMPTY_GLOSSARY: GlossaryDraft = {
  termCn: '',
  termEn: '',
  context: '',
  defCn: '',
  defEn: '',
  tags: [],
};

const emptyDailyDraft = (id: number): DailyDraft => ({
  promptZh: '',
  context: '',
  rows: [{ id, expression: '', nuance: '' }],
  localPath: '',
  imageUrl: '',
  imageFilename: null,
});

const emptyReadyDraft = (id: number): ReadyDraft => ({
  sourceZh: '',
  rows: [{ id, text: '' }],
  syntacticCategory: 'Noun Phrase',
});

const INITIAL_STATUS: StatusMap = {
  useful_expression: { busy: null, error: null },
  daily_word: { busy: null, error: null },
  glossary: { busy: null, error: null },
  ready_version: { busy: null, error: null },
};

const hasText = (s: string): boolean => s.trim().length > 0;

function isExpressionDirty(d: UsefulExpressionDraft): boolean {
  return (
    hasText(d.expression) ||
    hasText(d.context) ||
    hasText(d.definition) ||
    hasText(d.nuance) ||
    hasText(d.examplesText) ||
    d.style !== 'General'
  );
}

function isDailyDirty(d: DailyDraft): boolean {
  return (
    hasText(d.promptZh) ||
    hasText(d.context) ||
    hasText(d.localPath) ||
    hasText(d.imageUrl) ||
    d.imageFilename !== null ||
    d.rows.some((r) => hasText(r.expression) || hasText(r.nuance))
  );
}

function isGlossaryDirty(d: GlossaryDraft): boolean {
  return (
    hasText(d.termCn) ||
    hasText(d.termEn) ||
    hasText(d.context) ||
    hasText(d.defCn) ||
    hasText(d.defEn) ||
    d.tags.length > 0
  );
}

function isReadyDirty(d: ReadyDraft): boolean {
  return (
    hasText(d.sourceZh) ||
    d.syntacticCategory !== 'Noun Phrase' ||
    d.rows.some((r) => hasText(r.text))
  );
}

function computeDirtyByKind(drafts: DraftMap): DirtyMap {
  return {
    useful_expression: isExpressionDirty(drafts.useful_expression),
    daily_word: isDailyDirty(drafts.daily_word),
    glossary: isGlossaryDirty(drafts.glossary),
    ready_version: isReadyDirty(drafts.ready_version),
  };
}

export type NewCardDraftsContextValue = Readonly<{
  activeTab: CardKind;
  setActiveTab: (kind: CardKind) => void;
  drafts: DraftMap;
  setDraft: <K extends CardKind>(kind: K, next: DraftUpdater<K>) => void;
  resetDraft: (kind: CardKind) => void;
  statusByKind: StatusMap;
  setBusy: (kind: CardKind, busy: string | null) => void;
  setError: (kind: CardKind, error: string | null) => void;
  dirtyByKind: DirtyMap;
  hasAnyDraft: boolean;
  allocRowId: () => number;
}>;

const NewCardDraftsContext = createContext<NewCardDraftsContextValue | null>(null);

export function NewCardDraftsProvider({
  children,
}: Readonly<{ children: ReactNode }>): ReactElement {
  const nextRowIdRef = useRef(3);
  const [activeTab, setActiveTab] = useState<CardKind>('useful_expression');
  const [drafts, setDrafts] = useState<DraftMap>(() => ({
    useful_expression: EMPTY_EXPRESSION,
    daily_word: emptyDailyDraft(1),
    glossary: EMPTY_GLOSSARY,
    ready_version: emptyReadyDraft(2),
  }));
  const [statusByKind, setStatusByKind] = useState<StatusMap>(INITIAL_STATUS);

  const allocRowId = useCallback(() => {
    const id = nextRowIdRef.current;
    nextRowIdRef.current += 1;
    return id;
  }, []);

  const setDraft = useCallback(<K extends CardKind>(kind: K, next: DraftUpdater<K>) => {
    setDrafts((prev) => {
      const current = prev[kind];
      const updated = typeof next === 'function' ? next(current) : next;
      return { ...prev, [kind]: updated };
    });
  }, []);

  const resetDraft = useCallback(
    (kind: CardKind) => {
      setDrafts((prev) => {
        if (kind === 'useful_expression') return { ...prev, useful_expression: EMPTY_EXPRESSION };
        if (kind === 'daily_word') return { ...prev, daily_word: emptyDailyDraft(allocRowId()) };
        if (kind === 'glossary') return { ...prev, glossary: EMPTY_GLOSSARY };
        return { ...prev, ready_version: emptyReadyDraft(allocRowId()) };
      });
    },
    [allocRowId],
  );

  const setBusy = useCallback((kind: CardKind, busy: string | null) => {
    setStatusByKind((prev) => ({ ...prev, [kind]: { ...prev[kind], busy } }));
  }, []);

  const setError = useCallback((kind: CardKind, error: string | null) => {
    setStatusByKind((prev) => ({ ...prev, [kind]: { ...prev[kind], error } }));
  }, []);

  const dirtyByKind = useMemo<DirtyMap>(() => computeDirtyByKind(drafts), [drafts]);
  const hasAnyDraft = Object.values(dirtyByKind).some(Boolean);

  const value = useMemo<NewCardDraftsContextValue>(
    () => ({
      activeTab,
      setActiveTab,
      drafts,
      setDraft,
      resetDraft,
      statusByKind,
      setBusy,
      setError,
      dirtyByKind,
      hasAnyDraft,
      allocRowId,
    }),
    [
      activeTab,
      drafts,
      setDraft,
      resetDraft,
      statusByKind,
      setBusy,
      setError,
      dirtyByKind,
      hasAnyDraft,
      allocRowId,
    ],
  );

  return <NewCardDraftsContext.Provider value={value}>{children}</NewCardDraftsContext.Provider>;
}

export function useNewCardDrafts(): NewCardDraftsContextValue {
  const ctx = useContext(NewCardDraftsContext);
  if (ctx === null) {
    throw new Error('useNewCardDrafts must be used within NewCardDraftsProvider');
  }
  return ctx;
}
