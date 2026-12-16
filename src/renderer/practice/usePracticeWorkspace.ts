import { useCallback, useEffect, useState } from 'react';
import type { PracticeRewriteResponse, VocabularyEdit } from '../../shared/contracts/ipc';
import { err, type Result } from '../../shared/contracts/result';
import type { ProbeRewriteCardResponse } from '../../shared/contracts/rewrite-trace';
import type { AppSettings } from '../../shared/contracts/settings';
import { matchesShortcutEvent, parseShortcutChord } from '../shell/shortcuts';
import type { PageSlotProps } from '../shell/types';
import {
  EMPTY_PRACTICE_DATA,
  useWorkspaceState,
  type PracticeTab,
  type PracticeTabDataState,
} from '../shell/workspaceStore';
import { vocabEditKey } from './diffSegments';

export type { PracticeTab } from '../shell/workspaceStore';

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
  patch: (fn: (prev: PracticeTabDataState) => PracticeTabDataState) => void,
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

async function invokeRewriteProbe(
  props: PageSlotProps,
  rw: PracticeRewriteResponse | null,
  query: string,
): Promise<Result<ProbeRewriteCardResponse>> {
  const trace = rw?.trace;
  if (rw === null || trace === undefined) {
    return err({
      code: 'VALIDATION_ERROR',
      issues: [{ path: 'trace', message: 'No active rewrite trace' }],
      message: 'No active rewrite trace',
    });
  }
  const validIntents = trace.passA.intents
    .filter((i) => i.status === 'kept')
    .map(({ span, plainMeaning, synonyms }) => ({ span, plainMeaning, synonyms }));
  const res = await props.client.invoke('probe-rewrite-card', {
    query,
    correctedDraft: rw.correctedDraft,
    validIntents,
    rawPassBEdits: trace.passB.rawEdits,
    limits: trace.retrieval.limits,
  });
  props.onReportResult(res);
  return res;
}

export function usePracticeWorkspace(props: PageSlotProps) {
  const { practice, setPractice } = useWorkspaceState();
  const { activeTab, draft, loadingTab, applyingKey, data } = practice;
  const [previewCardId, setPreviewCardId] = useState<number | null>(null);
  const [newCardOpen, setNewCardOpen] = useState(false);
  const [localCount, setLocalCount] = useState<number | null>(null);

  const baseCount = props.settings !== null ? props.settings.practiceUsageCount : 0;
  const usageCount = props.onSettingsSaved !== undefined ? baseCount : (localCount ?? baseCount);

  const setActiveTab = useCallback(
    (tab: PracticeTab) => {
      setPractice((prev) => ({ ...prev, activeTab: tab }));
    },
    [setPractice],
  );
  const setDraft = useCallback(
    (next: string) => {
      setPractice((prev) => ({ ...prev, draft: next }));
    },
    [setPractice],
  );
  const patchData = useCallback(
    (fn: (prev: PracticeTabDataState) => PracticeTabDataState) => {
      setPractice((prev) => ({ ...prev, data: fn(prev.data) }));
    },
    [setPractice],
  );

  const clearAll = useCallback(() => {
    setPractice((prev) => ({ ...prev, draft: '', data: EMPTY_PRACTICE_DATA }));
    setPreviewCardId(null);
  }, [setPractice]);
  const openNewCard = useCallback(() => {
    setNewCardOpen(true);
  }, []);
  const probeRewriteCard = (query: string) => invokeRewriteProbe(props, data.rewriteResult, query);
  usePracticeShortcuts(props.settings, clearAll, openNewCard);

  const runActiveTab = async (): Promise<void> => {
    const trimmed = draft.trim();
    if (trimmed.length === 0 || loadingTab !== null) return;
    setPractice((prev) => ({ ...prev, loadingTab: activeTab }));
    const succeeded = await runTabIpc(activeTab, trimmed, props, patchData);
    setPractice((prev) => ({ ...prev, loadingTab: null }));
    if (succeeded) await persistUsageCount(props, usageCount + 1, setLocalCount);
  };

  const applyVocabularyEdit = async (edit: VocabularyEdit): Promise<void> => {
    const key = vocabEditKey(edit);
    if (data.appliedKeys.has(key) || applyingKey !== null) return;
    setPractice((prev) => ({ ...prev, applyingKey: key }));
    const succeeded = await incrementEditUseCount(props, edit.cardId);
    setPractice((prev) => ({
      ...prev,
      applyingKey: null,
      ...(succeeded
        ? { data: { ...prev.data, appliedKeys: new Set([...prev.data.appliedKeys, key]) } }
        : {}),
    }));
  };

  return {
    ...data,
    showInspector: props.settings?.developerMode === true && props.settings.showPipelineInspector,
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
    probeRewriteCard,
  };
}
