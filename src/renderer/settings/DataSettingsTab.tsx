import { AlertTriangle, Database } from 'lucide-react';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { Result } from '../../shared/contracts/result';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { SettingsSlotProps } from '../shell/types';
import { formatSettingsError } from './constants';
import {
  ClearDataSection,
  ExportBackupSection,
  ImportBackupSection,
  type ExportBackupSummary,
  type ImportBackupSummary,
} from './DataSettingsSections';
import { SETTINGS_ALERT_CLS } from './settingsStyles';

export type DataSettingsTabProps = Pick<
  SettingsSlotProps,
  'client' | 'onReportResult' | 'onNotify' | 'onRefreshStats'
>;

type DataActionKind = 'export' | 'import' | 'clear' | null;

type DataActionDeps = Readonly<{
  props: DataSettingsTabProps;
  busyAction: DataActionKind;
  isMounted: () => boolean;
  setBusyAction: (next: DataActionKind) => void;
  setErrorText: (next: string | null) => void;
  setExportResult: (next: ExportBackupSummary | null) => void;
  setImportResult: (next: ImportBackupSummary | null) => void;
  setClearDialogOpen: (next: boolean) => void;
}>;

function runDataIpc<T>(
  deps: DataActionDeps,
  kind: Exclude<DataActionKind, null>,
  invokeCall: () => Promise<Result<T>>,
  onSuccess: (value: T) => void,
): void {
  if (deps.busyAction !== null) return;
  deps.setBusyAction(kind);
  deps.setErrorText(null);
  void invokeCall().then((res) => {
    if (!deps.isMounted()) return;
    deps.props.onReportResult(res);
    deps.setBusyAction(null);
    if (!res.ok) {
      deps.setErrorText(formatSettingsError(res.error));
      return;
    }
    onSuccess(res.value);
  });
}

function triggerRefreshStats(props: DataSettingsTabProps): void {
  if (props.onRefreshStats !== undefined) void props.onRefreshStats();
}

function runExportAction(deps: DataActionDeps, rawDestinationPath: string): void {
  const destinationPath = rawDestinationPath.trim();
  const payload = destinationPath.length > 0 ? { destinationPath } : {};
  runDataIpc(
    deps,
    'export',
    () => deps.props.client.invoke('export-data', payload),
    (value) => {
      deps.setExportResult(value);
      deps.props.onNotify('info', `Backup exported (${String(value.cardCount)} cards).`);
    },
  );
}

function runImportAction(deps: DataActionDeps, rawArchivePath: string): void {
  if (deps.busyAction !== null) return;
  const archivePath = rawArchivePath.trim();
  if (archivePath.length === 0) {
    deps.setErrorText('Backup archive path is required.');
    return;
  }
  runDataIpc(
    deps,
    'import',
    () => deps.props.client.invoke('import-data', { archivePath }),
    (value) => {
      deps.setImportResult(value);
      triggerRefreshStats(deps.props);
      deps.props.onNotify('info', `Backup imported (${String(value.cardCount)} cards restored).`);
    },
  );
}

function runClearAction(deps: DataActionDeps): void {
  runDataIpc(
    deps,
    'clear',
    () => deps.props.client.invoke('clear-data', { confirm: true }),
    () => {
      deps.setClearDialogOpen(false);
      deps.setExportResult(null);
      deps.setImportResult(null);
      triggerRefreshStats(deps.props);
      deps.props.onNotify('info', 'All local vocabulary data cleared.');
    },
  );
}

function useDataSettingsActions(props: DataSettingsTabProps) {
  const [busyAction, setBusyAction] = useState<DataActionKind>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<ExportBackupSummary | null>(null);
  const [importResult, setImportResult] = useState<ImportBackupSummary | null>(null);
  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const deps: DataActionDeps = {
    props,
    busyAction,
    isMounted: () => mountedRef.current,
    setBusyAction,
    setErrorText,
    setExportResult,
    setImportResult,
    setClearDialogOpen,
  };

  return {
    busyAction,
    errorText,
    exportResult,
    importResult,
    clearDialogOpen,
    setClearDialogOpen,
    handleExport: (destinationPath: string): void => {
      runExportAction(deps, destinationPath);
    },
    handleImport: (archivePath: string): void => {
      runImportAction(deps, archivePath);
    },
    handleConfirmClear: (): void => {
      runClearAction(deps);
    },
  };
}

export function DataSettingsTab(props: DataSettingsTabProps): ReactElement {
  const actions = useDataSettingsActions(props);
  const busy = actions.busyAction !== null;

  return (
    <div className="space-y-4" data-testid="data-settings-tab">
      <div className="flex items-center gap-2 pb-3 border-b border-gray-200/70 dark:border-gray-800">
        <Database className="w-4 h-4 text-purple-600 dark:text-purple-400" aria-hidden="true" />
        <h3 className="text-sm font-bold text-gray-900 dark:text-white m-0">Data &amp; Backup</h3>
      </div>
      {actions.errorText !== null ? (
        <div className={SETTINGS_ALERT_CLS} role="alert" data-testid="data-settings-error">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{actions.errorText}</span>
        </div>
      ) : null}
      <ExportBackupSection
        busy={busy}
        active={actions.busyAction === 'export'}
        result={actions.exportResult}
        onExport={actions.handleExport}
      />
      <ImportBackupSection
        busy={busy}
        active={actions.busyAction === 'import'}
        result={actions.importResult}
        onImport={actions.handleImport}
      />
      <ClearDataSection
        busy={busy}
        onRequestClear={() => {
          actions.setClearDialogOpen(true);
        }}
      />
      {actions.clearDialogOpen ? (
        <ConfirmDialog
          title="Clear All Data?"
          description="Permanently delete all cards, tags, review history, and local images? This cannot be undone."
          confirmLabel="Clear All Data"
          busy={actions.busyAction === 'clear'}
          onConfirm={actions.handleConfirmClear}
          onCancel={() => {
            actions.setClearDialogOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
