import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { logicalDayAt3AM } from '../../domain/srs';
import type { DomainError } from '../../shared/contracts/errors';
import type { UpdaterEvent } from '../../shared/contracts/ipc';
import type { DegradedReason, Result } from '../../shared/contracts/result';
import type { AppSettings } from '../../shared/contracts/settings';
import type { IpcClient } from '../boundary/ipc-client';
import { matchGlobalShortcut, type GlobalShortcutId } from './shortcuts';
import type {
  DashboardStats,
  DashboardView,
  SettingsTabId,
  SubmittedSearch,
  ToastItem,
  ToastKind,
  UpdaterBarState,
} from './types';

function reduceUpdaterEvent(prev: UpdaterBarState, event: UpdaterEvent): UpdaterBarState {
  if (event.type === 'update-available') {
    return { status: 'available', version: event.version ?? 'latest' };
  }
  if (event.type === 'update-downloaded') {
    return { status: 'downloaded', version: event.version ?? 'latest' };
  }
  if (event.type === 'download-progress') {
    const prevVer =
      prev.status === 'available' || prev.status === 'downloading' ? prev.version : undefined;
    const version = event.version ?? prevVer;
    return {
      status: 'downloading',
      ...(version !== undefined ? { version } : {}),
      percent: Math.round(event.percent ?? 0),
    };
  }
  return { status: 'idle' };
}

const SHORTCUT_VIEWS: Readonly<Partial<Record<GlobalShortcutId, DashboardView>>> = {
  'nav.newCards': 'new-cards',
  'nav.library': 'library',
  'nav.revision': 'revision',
  'nav.practice': 'practice',
};

const TOAST_AUTO_DISMISS_MS: Readonly<Record<ToastKind, number>> = {
  info: 3000,
  error: 5000,
};

function useNotifications() {
  const [toasts, setToasts] = useState<readonly ToastItem[]>([]);
  const [degradedReasons, setDegradedReasons] = useState<readonly DegradedReason[]>([]);
  const nextId = useRef(1);
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  const dismissToast = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback((kind: ToastKind, message: string, code?: DomainError['code']) => {
    const id = nextId.current;
    nextId.current += 1;
    setToasts((prev) => [...prev, { id, kind, message, ...(code !== undefined ? { code } : {}) }]);
    const timer = setTimeout(() => {
      timersRef.current.delete(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, TOAST_AUTO_DISMISS_MS[kind]);
    timersRef.current.set(id, timer);
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const reportResult = useCallback(
    <T>(result: Result<T>) => {
      if (!result.ok) {
        notify('error', result.error.message, result.error.code);
        return;
      }
      const incoming = result.degraded;
      if (incoming === undefined || incoming.length === 0) return;
      setDegradedReasons((prev) => {
        const added = incoming.filter((r) => !prev.includes(r));
        return added.length > 0 ? [...prev, ...added] : prev;
      });
    },
    [notify],
  );

  const dismissDegraded = useCallback((reason: DegradedReason) => {
    setDegradedReasons((prev) => prev.filter((item) => item !== reason));
  }, []);

  return { toasts, degradedReasons, notify, reportResult, dismissToast, dismissDegraded };
}

function useBootAndEvents(
  client: IpcClient,
  reportResult: <T>(result: Result<T>) => void,
  notify: (kind: ToastKind, message: string, code?: DomainError['code']) => void,
) {
  const [bootReady, setBootReady] = useState(false);
  const [showSplash, setShowSplash] = useState(true);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const [updater, setUpdater] = useState<UpdaterBarState>({ status: 'idle' });

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      client.invoke('ping'),
      client.invoke('get-settings'),
      client.invoke('get-dashboard-stats'),
      client.invoke('window-control', { action: 'is-maximized' }),
    ]).then(([pingRes, setRes, statsRes, winRes]) => {
      if (cancelled) return;
      reportResult(pingRes);
      reportResult(setRes);
      reportResult(statsRes);
      reportResult(winRes);
      if (setRes.ok) {
        setSettings(setRes.value.settings);
        setShowSplash(!setRes.value.settings.skipSplashScreen);
      }
      if (statsRes.ok) setStats(statsRes.value);
      if (winRes.ok) setIsMaximized(winRes.value.isMaximized);
      setBootReady(true);
    });
    const unsubWin = client.onWindowMaximized((ev) => {
      setIsMaximized(ev.isMaximized);
    });
    const unsubUpd = client.onUpdaterEvent((ev) => {
      if (ev.type === 'update-error') {
        notify(
          'error',
          ev.error !== undefined ? ev.error.message : 'Updater error.',
          ev.error?.code,
        );
      }
      setUpdater((prev) => reduceUpdaterEvent(prev, ev));
    });
    return () => {
      cancelled = true;
      unsubWin();
      unsubUpd();
    };
  }, [client, notify, reportResult]);

  return {
    bootReady,
    showSplash,
    setShowSplash,
    settings,
    setSettings,
    stats,
    setStats,
    isMaximized,
    setIsMaximized,
    updater,
    setUpdater,
  };
}

function useStatsClock(stats: DashboardStats | null, refresh: () => Promise<void>) {
  const callback = useRef(refresh);
  callback.current = refresh;
  useEffect(() => {
    const nextDay = Date.parse(logicalDayAt3AM(new Date(), 1));
    const next = stats?.nextDueAt;
    const target = next == null ? nextDay : Math.min(nextDay, Date.parse(next));
    let fired = false;
    const run = () => {
      if (fired) return;
      fired = true;
      void callback.current();
    };
    const onFocus = () => {
      if (Date.now() >= target) run();
    };
    const timer = window.setTimeout(run, Math.max(0, target - Date.now()));
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [stats]);
}

function useShellIpcActions(
  client: IpcClient,
  notes: ReturnType<typeof useNotifications>,
  boot: ReturnType<typeof useBootAndEvents>,
) {
  const sequence = useRef(0);
  const refreshStats = async (): Promise<void> => {
    const request = ++sequence.current;
    const res = await client.invoke('get-dashboard-stats');
    if (sequence.current !== request) return;
    notes.reportResult(res);
    if (res.ok) boot.setStats(res.value);
  };
  useStatsClock(boot.stats, refreshStats);
  const handleWindowAction = async (
    action: 'minimize' | 'toggle-maximize' | 'close',
  ): Promise<void> => {
    const res = await client.invoke('window-control', { action });
    notes.reportResult(res);
    if (res.ok) boot.setIsMaximized(res.value.isMaximized);
  };
  const handleUpdaterAction = async (
    action: 'check' | 'start-download' | 'cancel-download' | 'quit-and-install',
  ): Promise<void> => {
    const res = await client.invoke('updater-control', { action });
    notes.reportResult(res);
    if (!res.ok) return;
    if (action === 'check' && res.value.updateAvailable === false) {
      notes.notify('info', `Wordie v${res.value.version} is up to date.`);
    } else if (action === 'cancel-download') {
      boot.setUpdater({ status: 'idle' });
      notes.notify('info', 'Update download cancelled.');
    }
  };
  return { refreshStats, handleWindowAction, handleUpdaterAction };
}

function useViewNav() {
  const [activeView, setActiveViewRaw] = useState<DashboardView>('new-cards');
  const activeViewRef = useRef<DashboardView>('new-cards');
  const [drillCardId, setDrillCardId] = useState<number | null>(null);
  const [submittedSearch, setSubmittedSearch] = useState<SubmittedSearch | null>(null);
  const searchSeq = useRef(0);
  const setActiveView = useCallback((view: DashboardView) => {
    const prev = activeViewRef.current;
    activeViewRef.current = view;
    if (view === 'revision') setDrillCardId(null);
    if (view === 'library' && prev === 'library') setSubmittedSearch(null);
    setActiveViewRaw(view);
  }, []);
  const openSearchInLibrary = useCallback((query: string) => {
    searchSeq.current += 1;
    activeViewRef.current = 'library';
    setDrillCardId(null);
    setSubmittedSearch({ query, seq: searchSeq.current });
    setActiveViewRaw('library');
  }, []);
  const startDrill = useCallback((cardId: number) => {
    activeViewRef.current = 'revision';
    setDrillCardId(cardId);
    setActiveViewRaw('revision');
  }, []);
  const clearDrill = useCallback(() => {
    setDrillCardId(null);
  }, []);
  return {
    activeView,
    drillCardId,
    submittedSearch,
    setActiveView,
    openSearchInLibrary,
    startDrill,
    clearDrill,
  };
}

function commitFocusedSetting(): void {
  // Keyboard dismissal can unmount the field before the browser fires blur.
  const active = document.activeElement;
  if (active instanceof HTMLInputElement && active.closest('[role=dialog][aria-label=Settings]'))
    active.blur();
}

export function useAppShell(client: IpcClient) {
  const { openSearchInLibrary, ...nav } = useViewNav();
  const [searchQuery, setSearchQuery] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTabId>('general');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const notes = useNotifications();
  const boot = useBootAndEvents(client, notes.reportResult, notes.notify);
  const actions = useShellIpcActions(client, notes, boot);

  useLayoutEffect(() => {
    if (boot.settings === null || boot.showSplash) return;
    const shortcuts = boot.settings.customShortcuts;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.defaultPrevented ||
        (event.key === 'Escape' && document.querySelector('[role=alertdialog]') !== null)
      )
        return;
      const hit = matchGlobalShortcut(shortcuts, event);
      if (hit === null) return;
      event.preventDefault();
      if (hit === 'modal.close' || hit === 'nav.settings') commitFocusedSetting();
      const view = SHORTCUT_VIEWS[hit];
      if (view !== undefined) nav.setActiveView(view);
      else if (hit === 'nav.search') searchInputRef.current?.focus();
      else if (hit === 'nav.settings') setSettingsOpen((open) => !open);
      else setSettingsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [boot.settings, boot.showSplash, nav.setActiveView]);

  return {
    ...boot,
    ...notes,
    ...actions,
    ...nav,
    searchQuery,
    settingsOpen,
    settingsInitialTab,
    searchInputRef,
    setSearchQuery,
    submitSearch: (q: string) => {
      setSearchQuery(q);
      openSearchInLibrary(q);
    },
    dismissSplash: () => {
      boot.setShowSplash(false);
    },
    openSettings: (tab: SettingsTabId = 'general') => {
      setSettingsInitialTab(tab);
      setSettingsOpen(true);
    },
    toggleSettings: () => {
      setSettingsInitialTab('general');
      setSettingsOpen((open) => !open);
    },
    closeSettings: () => {
      setSettingsOpen(false);
      setSettingsInitialTab('general');
    },
  };
}

export type AppShellState = ReturnType<typeof useAppShell>;
