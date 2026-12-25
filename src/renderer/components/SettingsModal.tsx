import {
  AlertTriangle,
  Database,
  Info,
  SlidersHorizontal,
  FolderTree,
  Key,
  Keyboard,
  MessageSquareCode,
  Settings,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState, type ReactElement } from 'react';
import type { PromptId, ShortcutId } from '../../shared/contracts/settings';
import { MODAL_BACKDROP_CLS, MODAL_CLOSE_BTN_CLS } from '../library/modalStyles';
import { useBackdropDismiss } from '../library/useBackdropDismiss';
import { AboutSettingsTab } from '../settings/AboutSettingsTab';
import { ApiSettingsTab } from '../settings/ApiSettingsTab';
import {
  SETTINGS_TABS,
  type SettingsTabBaseProps,
  type SettingsTabId,
} from '../settings/constants';
import { DataSettingsTab } from '../settings/DataSettingsTab';
import { DeveloperSettingsTab } from '../settings/DeveloperSettingsTab';
import { GeneralSettingsTab } from '../settings/GeneralSettingsTab';
import { GlossaryTaxonomyManager } from '../settings/GlossaryTaxonomyManager';
import { PromptsSettingsTab } from '../settings/PromptsSettingsTab';
import { SETTINGS_ALERT_CLS } from '../settings/settingsStyles';
import { ShortcutsSettingsTab } from '../settings/ShortcutsSettingsTab';
import type { SettingsSlotProps } from '../shell/types';

type Defaults = Readonly<{
  prompts: Readonly<Record<PromptId, string>> | null;
  shortcuts: Readonly<Record<ShortcutId, string>> | null;
  loadError: string | null;
}>;
const EMPTY: Defaults = { prompts: null, shortcuts: null, loadError: null };

const TAB_ICONS: Readonly<Record<SettingsTabId, LucideIcon>> = {
  general: Settings,
  developer: SlidersHorizontal,
  about: Info,
  api: Key,
  prompts: MessageSquareCode,
  shortcuts: Keyboard,
  taxonomy: FolderTree,
  data: Database,
};

const TAB_ACTIVE_CLS =
  'bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 shadow-2xs';
const TAB_IDLE_CLS =
  'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800/60 hover:text-gray-900 dark:hover:text-gray-200';

function useSettingsDefaults(props: SettingsSlotProps): Defaults {
  const { client, onReportResult } = props;
  const [state, setState] = useState<Defaults>(EMPTY);
  useEffect(() => {
    let cancelled = false;
    void client.invoke('get-settings').then((res) => {
      if (cancelled) return;
      onReportResult(res);
      setState(
        res.ok
          ? {
              prompts: res.value.defaultPrompts,
              shortcuts: res.value.defaultShortcuts,
              loadError: null,
            }
          : { ...EMPTY, loadError: `[${res.error.code}] ${res.error.message}` },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [client, onReportResult]);
  return state;
}

function ActivePanel({
  activeTab,
  base,
  defaults,
  onRefreshStats,
  updater,
  onUpdaterAction,
}: Readonly<{
  activeTab: SettingsTabId;
  base: SettingsTabBaseProps;
  defaults: Defaults;
  onRefreshStats?: (() => Promise<void>) | undefined;
  updater?: SettingsSlotProps['updater'];
  onUpdaterAction?: SettingsSlotProps['onUpdaterAction'];
}>): ReactElement {
  if (activeTab === 'about') {
    return <AboutSettingsTab {...base} updater={updater} onUpdaterAction={onUpdaterAction} />;
  }
  if (activeTab === 'developer')
    return base.settings.developerMode ? (
      <DeveloperSettingsTab {...base} />
    ) : (
      <AboutSettingsTab {...base} updater={updater} onUpdaterAction={onUpdaterAction} />
    );
  if (activeTab === 'general') return <GeneralSettingsTab {...base} />;
  if (activeTab === 'api') return <ApiSettingsTab {...base} />;
  if (activeTab === 'prompts')
    return <PromptsSettingsTab {...base} defaultPrompts={defaults.prompts} />;
  if (activeTab === 'shortcuts') {
    return <ShortcutsSettingsTab {...base} defaultShortcuts={defaults.shortcuts} />;
  }
  if (activeTab === 'taxonomy') {
    return (
      <GlossaryTaxonomyManager
        client={base.client}
        onReportResult={base.onReportResult}
        onNotify={base.onNotify}
      />
    );
  }
  return (
    <DataSettingsTab
      client={base.client}
      onReportResult={base.onReportResult}
      onNotify={base.onNotify}
      {...(onRefreshStats !== undefined ? { onRefreshStats } : {})}
    />
  );
}

function SettingsNavRail({
  developerMode,
  activeTab,
  onSelect,
}: Readonly<{
  activeTab: SettingsTabId;
  developerMode: boolean;
  onSelect: (tab: SettingsTabId) => void;
}>): ReactElement {
  return (
    <aside className="w-52 bg-gray-50/80 dark:bg-black/20 border-r border-gray-200 dark:border-gray-800 p-4 flex flex-col gap-4 shrink-0">
      <div className="flex items-center gap-2.5 px-2 pt-1">
        <div className="p-1.5 rounded-lg bg-purple-100 dark:bg-purple-900/40 text-purple-600 dark:text-purple-400">
          <Settings className="w-4 h-4" aria-hidden="true" />
        </div>
        <h2 className="text-base font-bold tracking-normal text-gray-900 dark:text-white m-0">
          Settings
        </h2>
      </div>
      <div
        role="tablist"
        aria-label="Settings sections"
        className="flex flex-col gap-1 flex-1 overflow-y-auto"
      >
        {SETTINGS_TABS.map(([id, label]) => {
          if (id === 'developer' && !developerMode) return null;
          const Icon = TAB_ICONS[id];
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={`settings-tab-${id}`}
              aria-selected={isActive}
              aria-controls={`settings-panel-${id}`}
              className={`${id === 'about' ? 'mt-auto' : ''} w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-all cursor-pointer text-left ${isActive ? TAB_ACTIVE_CLS : TAB_IDLE_CLS}`}
              onClick={() => {
                onSelect(id);
              }}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}

function SettingsModal(props: SettingsSlotProps): ReactElement {
  const [activeTab, setActiveTab] = useState<SettingsTabId>(props.initialTab ?? 'general');
  const defaults = useSettingsDefaults(props);
  const { onClose, onRefreshStats, initialTab, updater, onUpdaterAction, ...base } = props;
  useEffect(() => {
    if (initialTab !== undefined) setActiveTab(initialTab);
  }, [initialTab]);
  const activeLabel = SETTINGS_TABS.find(([id]) => id === activeTab)?.[1] ?? 'Settings';
  const backdropHandlers = useBackdropDismiss(onClose);

  return (
    <div className={MODAL_BACKDROP_CLS} {...backdropHandlers}>
      <div
        className="w-[860px] max-w-[92vw] h-[640px] max-h-[86vh] bg-white dark:bg-[#1a1b23] border border-gray-200 dark:border-gray-800 rounded-2xl shadow-2xl overflow-hidden flex animate-in zoom-in-95 duration-200"
        data-testid="settings-modal"
      >
        <SettingsNavRail
          developerMode={props.settings.developerMode}
          activeTab={activeTab}
          onSelect={setActiveTab}
        />
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <header className="px-6 py-3.5 border-b border-gray-100 dark:border-gray-800/80 flex items-center justify-between gap-3 shrink-0 bg-gray-50/30 dark:bg-white/[0.02]">
            <span className="text-sm font-semibold text-gray-800 dark:text-gray-200">
              {activeLabel}
            </span>
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className={MODAL_CLOSE_BTN_CLS}
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </header>
          <div
            role="tabpanel"
            id={`settings-panel-${activeTab}`}
            aria-labelledby={`settings-tab-${activeTab}`}
            className="flex-1 overflow-y-auto p-6 space-y-5"
          >
            {defaults.loadError !== null ? (
              <div className={SETTINGS_ALERT_CLS} role="alert">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{defaults.loadError}</span>
              </div>
            ) : null}
            <ActivePanel
              activeTab={activeTab}
              base={base}
              defaults={defaults}
              onRefreshStats={onRefreshStats}
              updater={updater}
              onUpdaterAction={onUpdaterAction}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export const renderSettingsModal = (props: SettingsSlotProps): ReactElement => (
  <SettingsModal {...props} />
);
