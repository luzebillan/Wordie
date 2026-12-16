import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactElement,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { logicalDayAt3AM } from '../../domain/srs';
import type { CardEntity, LibrarySort, SrsState } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type { IpcChannelMap, PracticeRewriteResponse } from '../../shared/contracts/ipc';
import {
  DEFAULT_LIBRARY_SORT,
  EMPTY_STAGE_COUNTS,
  INITIAL_LIBRARY_FILTER,
  type LibraryFilterState,
} from '../library/libraryFilters';
import type { LibraryLayout } from '../library/LibraryViews';
import type { ClozeState, HistoryItem } from '../revision/revisionModel';
import type { DashboardView, PracticeActivity } from './types';

export type PracticeTab = 'rewrite' | 'pure-listener' | 'ai-version';
type PureListenerRes = IpcChannelMap['practice-pure-listener']['res'];
type AiVersionRes = IpcChannelMap['practice-ai-version']['res'];
type TaxItem = IpcChannelMap['get-taxonomy-counts']['res'][number];

export type PracticeTabDataState = Readonly<{
  rewriteResult: PracticeRewriteResponse | null;
  rewriteError: DomainError | null;
  appliedKeys: ReadonlySet<string>;
  pureListenerResult: PureListenerRes | null;
  pureListenerError: DomainError | null;
  aiVersionResult: AiVersionRes | null;
  aiVersionError: DomainError | null;
}>;

export const EMPTY_PRACTICE_DATA: PracticeTabDataState = {
  rewriteResult: null,
  rewriteError: null,
  appliedKeys: new Set(),
  pureListenerResult: null,
  pureListenerError: null,
  aiVersionResult: null,
  aiVersionError: null,
};

type PracticeStoreState = Readonly<{
  activeTab: PracticeTab;
  draft: string;
  loadingTab: PracticeTab | null;
  applyingKey: string | null;
  data: PracticeTabDataState;
}>;

const INIT_PRACTICE: PracticeStoreState = {
  activeTab: 'rewrite',
  draft: '',
  loadingTab: null,
  applyingKey: null,
  data: EMPTY_PRACTICE_DATA,
};

type LibraryStoreState = Readonly<{
  layout: LibraryLayout;
  sort: LibrarySort;
  filter: LibraryFilterState;
  lastSubmittedSeq: number | null;
  cards: readonly CardEntity[];
  totalFiltered: number;
  hasMore: boolean;
  stageCounts: Readonly<Record<SrsState, number>>;
  taxonomyCounts: readonly TaxItem[];
  hasLoaded: boolean;
}>;

const INIT_LIBRARY: LibraryStoreState = {
  layout: 'grid',
  sort: DEFAULT_LIBRARY_SORT,
  filter: INITIAL_LIBRARY_FILTER,
  lastSubmittedSeq: null,
  cards: [],
  totalFiltered: 0,
  hasMore: false,
  stageCounts: EMPTY_STAGE_COUNTS,
  taxonomyCounts: [],
  hasLoaded: false,
};

export type RevisionStoreState = Readonly<{
  queue: readonly CardEntity[];
  initialTotal: number;
  load: 'loading' | 'ready' | DomainError;
  revealed: boolean;
  editing: boolean;
  reversed: boolean;
  plainId: number | null;
  busy: boolean;
  done: number;
  history: readonly HistoryItem[];
}>;

export const INIT_REVISION_STATE: RevisionStoreState = {
  queue: [],
  initialTotal: 0,
  load: 'loading',
  revealed: false,
  editing: false,
  reversed: false,
  plainId: null,
  busy: false,
  done: 0,
  history: [],
};

const INIT_CLOZE_STATE: ClozeState = {
  entries: {},
  paused: false,
  pauseError: null,
};

export type RevisionMeta = {
  initialized: boolean;
  loadedDay: string;
  lastDrillCardId: number | null;
  chimed: Set<string>;
};

export type WorkspaceStateContextValue = Readonly<{
  practice: PracticeStoreState;
  setPractice: Dispatch<SetStateAction<PracticeStoreState>>;
  practiceActivity: PracticeActivity;
  library: LibraryStoreState;
  setLibrary: Dispatch<SetStateAction<LibraryStoreState>>;
  revision: RevisionStoreState;
  setRevision: Dispatch<SetStateAction<RevisionStoreState>>;
  cloze: ClozeState;
  setCloze: Dispatch<SetStateAction<ClozeState>>;
  revisionMetaRef: { current: RevisionMeta };
  getScrollTop: (view: DashboardView) => number;
  setScrollTop: (view: DashboardView, top: number) => void;
}>;

const WorkspaceStateContext = createContext<WorkspaceStateContextValue | null>(null);

export function WorkspaceStateProvider({
  children,
}: Readonly<{ children: ReactNode }>): ReactElement {
  const [practice, setPractice] = useState<PracticeStoreState>(INIT_PRACTICE);
  const [library, setLibrary] = useState<LibraryStoreState>(INIT_LIBRARY);
  const [revision, setRevision] = useState<RevisionStoreState>(INIT_REVISION_STATE);
  const [cloze, setCloze] = useState<ClozeState>(INIT_CLOZE_STATE);
  const revisionMetaRef = useRef<RevisionMeta>({
    initialized: false,
    loadedDay: logicalDayAt3AM(new Date(), 0),
    lastDrillCardId: null,
    chimed: new Set<string>(),
  });
  const scrollMapRef = useRef<Partial<Record<DashboardView, number>>>({});

  const getScrollTop = useCallback((view: DashboardView) => scrollMapRef.current[view] ?? 0, []);
  const setScrollTop = useCallback((view: DashboardView, top: number) => {
    scrollMapRef.current[view] = top;
  }, []);

  const practiceActivity = useMemo<PracticeActivity>(() => {
    const { draft, data, loadingTab } = practice;
    const hasContent =
      draft.trim().length > 0 ||
      data.rewriteResult !== null ||
      data.rewriteError !== null ||
      data.pureListenerResult !== null ||
      data.pureListenerError !== null ||
      data.aiVersionResult !== null ||
      data.aiVersionError !== null;
    return { hasContent, running: loadingTab !== null };
  }, [practice]);

  const value = useMemo<WorkspaceStateContextValue>(
    () => ({
      practice,
      setPractice,
      practiceActivity,
      library,
      setLibrary,
      revision,
      setRevision,
      cloze,
      setCloze,
      revisionMetaRef,
      getScrollTop,
      setScrollTop,
    }),
    [practice, practiceActivity, library, revision, cloze, getScrollTop, setScrollTop],
  );

  return <WorkspaceStateContext.Provider value={value}>{children}</WorkspaceStateContext.Provider>;
}

export function useWorkspaceState(): WorkspaceStateContextValue {
  const ctx = useContext(WorkspaceStateContext);
  if (ctx === null) {
    throw new Error('useWorkspaceState must be used within WorkspaceStateProvider');
  }
  return ctx;
}
