import { useEffect, useState, type ReactElement } from 'react';
import type { PromptId, ShortcutId } from '../../shared/contracts/settings';
import { ApiSettingsTab } from '../settings/ApiSettingsTab';
import {
  SETTINGS_TABS,
  type SettingsTabBaseProps,
  type SettingsTabId,
} from '../settings/constants';
import { DataSettingsTab } from '../settings/DataSettingsTab';
import { GeneralSettingsTab } from '../settings/GeneralSettingsTab';
import { GlossaryTaxonomyManager } from '../settings/GlossaryTaxonomyManager';
import { PromptsSettingsTab } from '../settings/PromptsSettingsTab';
import { ShortcutsSettingsTab } from '../settings/ShortcutsSettingsTab';
import type { SettingsSlotProps } from '../shell/types';

type Defaults = Readonly<{
  prompts: Readonly<Record<PromptId, string>> | null;
  shortcuts: Readonly<Record<ShortcutId, string>> | null;
  loadError: string | null;
}>;
const EMPTY: Defaults = { prompts: null, shortcuts: null, loadError: null };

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
}: Readonly<{
  activeTab: SettingsTabId;
  base: SettingsTabBaseProps;
  defaults: Defaults;
  onRefreshStats?: (() => Promise<void>) | undefined;
}>): ReactElement {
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

function SettingsModal(props: SettingsSlotProps): ReactElement {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('general');
  const defaults = useSettingsDefaults(props);
  const { onClose, onRefreshStats, ...base } = props;
  return (
    <div className="modal-backdrop">
      <div className="modal-card settings-modal col-gap" data-testid="settings-modal">
        <header className="modal-header row-between">
          <h2>Settings</h2>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </header>
        <div role="tablist" aria-label="Settings sections" className="settings-tabs row-gap">
          {SETTINGS_TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`settings-tab-${id}`}
              aria-selected={activeTab === id}
              aria-controls={`settings-panel-${id}`}
              className={activeTab === id ? 'btn-primary' : ''}
              onClick={() => {
                setActiveTab(id);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {defaults.loadError !== null ? (
          <div className="modal-alert" role="alert">
            {defaults.loadError}
          </div>
        ) : null}
        <div
          role="tabpanel"
          id={`settings-panel-${activeTab}`}
          aria-labelledby={`settings-tab-${activeTab}`}
          className="settings-panel col-gap"
        >
          <ActivePanel
            activeTab={activeTab}
            base={base}
            defaults={defaults}
            onRefreshStats={onRefreshStats}
          />
        </div>
      </div>
    </div>
  );
}

export const renderSettingsModal = (props: SettingsSlotProps): ReactElement => (
  <SettingsModal {...props} />
);
