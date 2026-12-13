import { AlertTriangle, Database } from 'lucide-react';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { PickFileMode } from '../../shared/contracts/ipc';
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
  setPendingImportPath: (next: string | null) => void;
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

function runConfirmImportAction(deps: DataActionDeps, archivePath: string): void {
  runDataIpc(
    deps,
    'import',
    () => deps.props.client.invoke('import-data', { archivePath }),
    (value) => {
      deps.setPendingImportPath(null);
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

async function runPickFileAction(
  deps: DataActionDeps,
  mode: PickFileMode,
  currentPath?: string,
): Promise<string | null> {
  const trimmed = currentPath?.trim() ?? '';
  const req = trimmed.length > 0 ? { mode, defaultPath: trimmed } : { mode };
  const res = await deps.props.client.invoke('pick-file', req);
  if (!deps.isMounted()) return null;
  deps.props.onReportResult(res);
  if (!res.ok) {
    deps.setErrorText(formatSettingsError(res.error));
    return null;
  }
  if (res.value.filePath !== null) deps.setErrorText(null);
  return res.value.filePath;
}

function resolveDroppedBackupFile(deps: DataActionDeps, file: File): string | null {
  const resolved = deps.props.client.getPathForFile?.(file).trim() ?? '';
  if (resolved.length === 0) {
    deps.setErrorText('Unable to read dropped file path. Use Browse... instead.');
    return null;
  }
  if (!resolved.toLowerCase().endsWith('.zip')) {
    deps.setErrorText('Drop a .wordie-backup.zip archive file.');
    return null;
  }
  deps.setErrorText(null);
  return resolved;
}

function useDataSettingsActions(props: DataSettingsTabProps) {
  const [busyAction, setBusyAction] = useState<DataActionKind>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<ExportBackupSummary | null>(null);
  const [importResult, setImportResult] = useState<ImportBackupSummary | null>(null);
  const [pendingImportPath, setPendingImportPath] = useState<string | null>(null);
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
    setPendingImportPath,
    setClearDialogOpen,
  };

  return {
    busyAction,
    errorText,
    exportResult,
    importResult,
    pendingImportPath,
    clearDialogOpen,
    setPendingImportPath,
    setClearDialogOpen,
    handlePickExport: (currentPath: string) => runPickFileAction(deps, 'save-backup', currentPath),
    handlePickImport: () => runPickFileAction(deps, 'open-backup'),
    handleDropBackup: (file: File) => resolveDroppedBackupFile(deps, file),
    handleExport: (destinationPath: string): void => {
      runExportAction(deps, destinationPath);
    },
    handleRequestImport: (rawArchivePath: string): void => {
      if (busyAction !== null) return;
      const archivePath = rawArchivePath.trim();
      if (archivePath.length === 0) {
        setErrorText('Backup archive path is required.');
        return;
      }
      setErrorText(null);
      setPendingImportPath(archivePath);
    },
    handleConfirmImport: (): void => {
      if (pendingImportPath !== null) runConfirmImportAction(deps, pendingImportPath);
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
        onBrowse={actions.handlePickExport}
      />
      <ImportBackupSection
        busy={busy}
        active={actions.busyAction === 'import'}
        result={actions.importResult}
        onRequestImport={actions.handleRequestImport}
        onBrowse={actions.handlePickImport}
        onDropFile={actions.handleDropBackup}
      />
      <ClearDataSection
        busy={busy}
        onRequestClear={() => {
          actions.setClearDialogOpen(true);
        }}
      />
      {actions.pendingImportPath !== null ? (
        <ConfirmDialog
          title="Import Backup Archive?"
          description="Restoring this backup will replace all current cards, taxonomy tags, review history, and cached images. Continue?"
          confirmLabel="Import Backup"
          busy={actions.busyAction === 'import'}
          onConfirm={actions.handleConfirmImport}
          onCancel={() => {
            actions.setPendingImportPath(null);
          }}
        />
      ) : null}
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
