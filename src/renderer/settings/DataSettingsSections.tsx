import { Download, FolderOpen, ShieldAlert, Trash2, Upload } from 'lucide-react';
import { useId, useState, type ReactElement, type SyntheticEvent } from 'react';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import { useFileDropZone } from '../components/useFileDropZone';
import {
  SETTINGS_CARD_CLS,
  SETTINGS_DANGER_BTN_CLS,
  SETTINGS_DANGER_CARD_CLS,
  SETTINGS_INLINE_CODE_CLS,
  SETTINGS_LABEL_CLS,
  SETTINGS_MONO_INPUT_CLS,
  SETTINGS_PRIMARY_BTN_CLS,
  SETTINGS_REPORT_CLS,
  SETTINGS_SECONDARY_BTN_CLS,
  SETTINGS_SECTION_HEADER_CLS,
} from './settingsStyles';

export type ExportBackupSummary = IpcChannelMap['export-data']['res'];
export type ImportBackupSummary = IpcChannelMap['import-data']['res'];

function PathField(
  p: Readonly<{
    label: string;
    placeholder: string;
    value: string;
    disabled: boolean;
    browseLabel: string;
    onChange: (value: string) => void;
    onBrowse: () => void;
  }>,
): ReactElement {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={SETTINGS_LABEL_CLS}>
        {p.label}
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="text"
          placeholder={p.placeholder}
          value={p.value}
          disabled={p.disabled}
          onChange={(event) => {
            p.onChange(event.target.value);
          }}
          className={SETTINGS_MONO_INPUT_CLS}
        />
        <button
          type="button"
          aria-label={p.browseLabel}
          className={`${SETTINGS_SECONDARY_BTN_CLS} shrink-0`}
          disabled={p.disabled}
          onClick={p.onBrowse}
        >
          <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Browse...</span>
        </button>
      </div>
    </div>
  );
}

type ExportSectionProps = Readonly<{
  busy: boolean;
  active: boolean;
  result: ExportBackupSummary | null;
  onExport: (destinationPath: string) => void;
  onBrowse: (currentPath: string) => Promise<string | null>;
}>;

export function ExportBackupSection(props: ExportSectionProps): ReactElement {
  const [destinationPath, setDestinationPath] = useState('');
  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    props.onExport(destinationPath);
  };
  const handleBrowse = (): void => {
    void props.onBrowse(destinationPath).then((picked) => {
      if (picked !== null) setDestinationPath(picked);
    });
  };

  return (
    <fieldset className={SETTINGS_CARD_CLS}>
      <legend className="sr-only">Export Self-Contained Backup</legend>
      <div className={SETTINGS_SECTION_HEADER_CLS} aria-hidden="true">
        <span className="w-2 h-2 rounded-full bg-emerald-500" />
        <span>Export Self-Contained Backup</span>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Exports cards (including all SRS state and lapses), taxonomy tags, review history,
        non-secret settings, and local images into a single backup archive.
      </p>
      <form className="space-y-3" onSubmit={handleSubmit}>
        <PathField
          label="Destination archive path"
          placeholder="(Optional) Leave blank to save in the default backup folder"
          value={destinationPath}
          disabled={props.busy}
          browseLabel="Browse export path"
          onChange={setDestinationPath}
          onBrowse={handleBrowse}
        />
        <div className="flex justify-end">
          <button type="submit" className={SETTINGS_PRIMARY_BTN_CLS} disabled={props.busy}>
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{props.active ? 'Exporting...' : 'Export Backup'}</span>
          </button>
        </div>
      </form>
      {props.result !== null ? (
        <div className={SETTINGS_REPORT_CLS} role="status" data-testid="export-backup-result">
          <p className="break-all">
            Backup saved to{' '}
            <code className={SETTINGS_INLINE_CODE_CLS}>{props.result.archivePath}</code>
          </p>
          <p className="text-gray-500 dark:text-gray-400">
            Cards exported: {String(props.result.cardCount)} · Images bundled:{' '}
            {String(props.result.imageCount)}
          </p>
        </div>
      ) : null}
    </fieldset>
  );
}

type ImportSectionProps = Readonly<{
  busy: boolean;
  active: boolean;
  result: ImportBackupSummary | null;
  onRequestImport: (archivePath: string) => void;
  onBrowse: () => Promise<string | null>;
  onDropFile: (file: File) => string | null;
}>;

function BackupDropHint({ dragActive }: Readonly<{ dragActive: boolean }>): ReactElement {
  const dropBoxCls = dragActive
    ? 'border-purple-500 bg-purple-50/50 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300'
    : 'border-gray-300 dark:border-gray-700 bg-white/80 dark:bg-[#1f2028] text-gray-500 dark:text-gray-400';
  return (
    <div
      className={`flex items-center justify-center gap-2 px-3 py-3 border-2 border-dashed rounded-xl text-xs transition-colors ${dropBoxCls}`}
    >
      <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>
        {dragActive ? (
          'Release to import backup archive'
        ) : (
          <>
            Drop a <code className={SETTINGS_INLINE_CODE_CLS}>.wordie-backup.zip</code> file here or
            click Browse
          </>
        )}
      </span>
    </div>
  );
}

export function ImportBackupSection(props: ImportSectionProps): ReactElement {
  const [archivePath, setArchivePath] = useState('');

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    props.onRequestImport(archivePath);
  };
  const handleBrowse = (): void => {
    void props.onBrowse().then((picked) => {
      if (picked !== null) setArchivePath(picked);
    });
  };
  const { dragActive, handlers: dropHandlers } = useFileDropZone<HTMLFieldSetElement>(
    props.busy,
    (file) => {
      const resolved = props.onDropFile(file);
      if (resolved !== null) {
        setArchivePath(resolved);
        props.onRequestImport(resolved);
      }
    },
  );

  const dropRing = dragActive
    ? 'ring-2 ring-purple-500/40 border-purple-500 dark:border-purple-400'
    : '';

  return (
    <fieldset
      className={`${SETTINGS_CARD_CLS} transition-colors ${dropRing}`}
      data-testid="import-backup-dropzone"
      {...dropHandlers}
    >
      <legend className="sr-only">Import Backup Archive</legend>
      <div className={SETTINGS_SECTION_HEADER_CLS} aria-hidden="true">
        <span className="w-2 h-2 rounded-full bg-blue-500" />
        <span>Import Backup Archive</span>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Restores a self-contained v3 backup archive, replacing local cards, tags, review history,
        and cached images.
      </p>
      <BackupDropHint dragActive={dragActive} />
      <form className="space-y-3" noValidate onSubmit={handleSubmit}>
        <PathField
          label="Backup archive path"
          placeholder="Path to .wordie-backup.zip"
          value={archivePath}
          disabled={props.busy}
          browseLabel="Browse backup archive"
          onChange={setArchivePath}
          onBrowse={handleBrowse}
        />
        <div className="flex justify-end">
          <button type="submit" className={SETTINGS_PRIMARY_BTN_CLS} disabled={props.busy}>
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{props.active ? 'Importing...' : 'Import Backup'}</span>
          </button>
        </div>
      </form>
      {props.result !== null ? (
        <div className={SETTINGS_REPORT_CLS} role="status" data-testid="import-backup-result">
          <p>
            Restored {String(props.result.cardCount)} cards, {String(props.result.tagCount)} tags,{' '}
            {String(props.result.reviewLogCount)} review logs, and {String(props.result.imageCount)}{' '}
            images.
          </p>
        </div>
      ) : null}
    </fieldset>
  );
}

export function ClearDataSection(
  props: Readonly<{ busy: boolean; onRequestClear: () => void }>,
): ReactElement {
  return (
    <fieldset className={SETTINGS_DANGER_CARD_CLS}>
      <legend className="sr-only">Danger Zone</legend>
      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-red-600 dark:text-red-400">
        <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Danger Zone</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-red-700/80 dark:text-red-300/80 flex-1 min-w-[200px]">
          Permanently delete all local cards, taxonomy tags, review history, and cached images. This
          action cannot be undone.
        </p>
        <button
          type="button"
          className={SETTINGS_DANGER_BTN_CLS}
          disabled={props.busy}
          onClick={props.onRequestClear}
        >
          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Clear All Data</span>
        </button>
      </div>
    </fieldset>
  );
}
