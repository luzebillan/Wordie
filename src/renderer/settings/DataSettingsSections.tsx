import { Download, ShieldAlert, Trash2, Upload } from 'lucide-react';
import { useId, useState, type ReactElement, type SyntheticEvent } from 'react';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import {
  SETTINGS_CARD_CLS,
  SETTINGS_DANGER_BTN_CLS,
  SETTINGS_DANGER_CARD_CLS,
  SETTINGS_INLINE_CODE_CLS,
  SETTINGS_LABEL_CLS,
  SETTINGS_MONO_INPUT_CLS,
  SETTINGS_PRIMARY_BTN_CLS,
  SETTINGS_REPORT_CLS,
  SETTINGS_SECTION_HEADER_CLS,
} from './settingsStyles';

export type ExportBackupSummary = IpcChannelMap['export-data']['res'];
export type ImportBackupSummary = IpcChannelMap['import-data']['res'];

export function PathField(
  p: Readonly<{
    label: string;
    placeholder: string;
    value: string;
    disabled: boolean;
    onChange: (value: string) => void;
  }>,
): ReactElement {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={SETTINGS_LABEL_CLS}>
        {p.label}
      </label>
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
    </div>
  );
}

type ExportSectionProps = Readonly<{
  busy: boolean;
  active: boolean;
  result: ExportBackupSummary | null;
  onExport: (destinationPath: string) => void;
}>;

export function ExportBackupSection(props: ExportSectionProps): ReactElement {
  const [destinationPath, setDestinationPath] = useState('');
  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    props.onExport(destinationPath);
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
          label="Destination archive path (optional)"
          placeholder="Leave blank to save in the default backup folder"
          value={destinationPath}
          disabled={props.busy}
          onChange={setDestinationPath}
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
  onImport: (archivePath: string) => void;
}>;

export function ImportBackupSection(props: ImportSectionProps): ReactElement {
  const [archivePath, setArchivePath] = useState('');
  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    props.onImport(archivePath);
  };

  return (
    <fieldset className={SETTINGS_CARD_CLS}>
      <legend className="sr-only">Import Backup Archive</legend>
      <div className={SETTINGS_SECTION_HEADER_CLS} aria-hidden="true">
        <span className="w-2 h-2 rounded-full bg-blue-500" />
        <span>Import Backup Archive</span>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Restores a self-contained v3 backup archive, replacing local cards, tags, review history,
        and cached images.
      </p>
      <form className="space-y-3" noValidate onSubmit={handleSubmit}>
        <PathField
          label="Backup archive path"
          placeholder="Path to .wordie-backup.zip"
          value={archivePath}
          disabled={props.busy}
          onChange={setArchivePath}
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
