import { useCallback, useEffect, useState } from 'react';
import type { DomainError } from '../../shared/contracts/errors';
import type {
  IpcChannelMap,
  PracticeRewriteResponse,
  VocabularyEdit,
} from '../../shared/contracts/ipc';
import type { AppSettings } from '../../shared/contracts/settings';
import { matchesShortcutEvent, parseShortcutChord } from '../shell/shortcuts';
import type { PageSlotProps } from '../shell/types';
import { vocabEditKey } from './diffSegments';

export type PracticeTab = 'rewrite' | 'pure-listener' | 'ai-version';
type PureListenerRes = IpcChannelMap['practice-pure-listener']['res'];
type AiVersionRes = IpcChannelMap['practice-ai-version']['res'];

type TabDataState = Readonly<{
  rewriteResult: PracticeRewriteResponse | null;
  rewriteError: DomainError | null;
  appliedKeys: ReadonlySet<string>;
  pureListenerResult: PureListenerRes | null;
  pureListenerError: DomainError | null;
  aiVersionResult: AiVersionRes | null;
  aiVersionError: DomainError | null;
}>;

const EMPTY_DATA: TabDataState = {
  rewriteResult: null,
  rewriteError: null,
  appliedKeys: new Set(),
  pureListenerResult: null,
  pureListenerError: null,
  aiVersionResult: null,
  aiVersionError: null,
};

function usePracticeShortcuts(
  settings: AppSettings | null,
  onClear: () => void,
  onNewCard: () => void,
): void {
  useEffect(() => {
    const shortcuts = settings?.customShortcuts;
    const clearChord = parseShortcutChord(shortcuts?.['practice.clear'] ?? 'Ctrl+Q');
    const newChord = parseShortcutChord(shortcuts?.['card.new'] ?? 'Ctrl+N');
    const onKeyDown = (event: KeyboardEvent): void => {
      if (clearChord !== null && matchesShortcutEvent(clearChord, event)) {
        event.preventDefault();
        onClear();
      } else if (newChord !== null && matchesShortcutEvent(newChord, event)) {
        event.preventDefault();
        onNewCard();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [settings, onClear, onNewCard]);
}

async function runTabIpc(
  tab: PracticeTab,
  draft: string,
  props: PageSlotProps,
  patch: (fn: (prev: TabDataState) => TabDataState) => void,
): Promise<boolean> {
  if (tab === 'rewrite') {
    const res = await props.client.invoke('practice-rewrite', { draft });
    props.onReportResult(res);
    patch((prev) => ({
      ...prev,
      appliedKeys: new Set(),
      rewriteResult: res.ok ? res.value : null,
      rewriteError: res.ok ? null : res.error,
    }));
    return res.ok;
  }
  if (tab === 'pure-listener') {
    const res = await props.client.invoke('practice-pure-listener', { draft });
    props.onReportResult(res);
    patch((prev) => ({
      ...prev,
      pureListenerResult: res.ok ? res.value : null,
      pureListenerError: res.ok ? null : res.error,
    }));
    return res.ok;
  }
  const res = await props.client.invoke('practice-ai-version', { draft });
  props.onReportResult(res);
  patch((prev) => ({
    ...prev,
    aiVersionResult: res.ok ? res.value : null,
    aiVersionError: res.ok ? null : res.error,
  }));
  return res.ok;
}

async function persistUsageCount(
  props: PageSlotProps,
  nextCount: number,
  setLocalCount: (count: number) => void,
): Promise<void> {
  const saved = await props.client.invoke('save-settings', { practiceUsageCount: nextCount });
  props.onReportResult(saved);
  if (!saved.ok) return;
  if (props.onSettingsSaved !== undefined) props.onSettingsSaved(saved.value);
  else setLocalCount(saved.value.practiceUsageCount);
}

async function incrementEditUseCount(props: PageSlotProps, cardId: number): Promise<boolean> {
  const res = await props.client.invoke('increment-card-counter', {
    id: cardId,
    counter: 'useCount',
  });
  props.onReportResult(res);
  return res.ok;
}

export function usePracticeWorkspace(props: PageSlotProps) {
  const [activeTab, setActiveTab] = useState<PracticeTab>('rewrite');
  const [draft, setDraft] = useState('');
  const [loadingTab, setLoadingTab] = useState<PracticeTab | null>(null);
  const [applyingKey, setApplyingKey] = useState<string | null>(null);
  const [data, setData] = useState<TabDataState>(EMPTY_DATA);
  const [previewCardId, setPreviewCardId] = useState<number | null>(null);
  const [newCardOpen, setNewCardOpen] = useState(false);
  const [localCount, setLocalCount] = useState<number | null>(null);

  const baseCount = props.settings !== null ? props.settings.practiceUsageCount : 0;
  const usageCount = props.onSettingsSaved !== undefined ? baseCount : (localCount ?? baseCount);

  const clearAll = useCallback(() => {
    setDraft('');
    setData(EMPTY_DATA);
    setPreviewCardId(null);
  }, []);
  const openNewCard = useCallback(() => {
    setNewCardOpen(true);
  }, []);
  usePracticeShortcuts(props.settings, clearAll, openNewCard);

  const runActiveTab = async (): Promise<void> => {
    const trimmed = draft.trim();
    if (trimmed.length === 0 || loadingTab !== null) return;
    setLoadingTab(activeTab);
    const succeeded = await runTabIpc(activeTab, trimmed, props, setData);
    setLoadingTab(null);
    if (succeeded) await persistUsageCount(props, usageCount + 1, setLocalCount);
  };

  const applyVocabularyEdit = async (edit: VocabularyEdit): Promise<void> => {
    const key = vocabEditKey(edit);
    if (data.appliedKeys.has(key) || applyingKey !== null) return;
    setApplyingKey(key);
    const succeeded = await incrementEditUseCount(props, edit.cardId);
    setApplyingKey(null);
    if (succeeded)
      setData((prev) => ({ ...prev, appliedKeys: new Set([...prev.appliedKeys, key]) }));
  };

  return {
    ...data,
    activeTab,
    setActiveTab,
    draft,
    setDraft,
    loadingTab,
    applyingKey,
    usageCount,
    previewCardId,
    setPreviewCardId,
    newCardOpen,
    setNewCardOpen,
    clearAll,
    runActiveTab,
    applyVocabularyEdit,
  };
}
