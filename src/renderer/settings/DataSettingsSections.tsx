import { useState, type ReactElement, type SyntheticEvent } from 'react';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import type { V2ImportReport } from '../../shared/contracts/settings';

export type ExportBackupSummary = IpcChannelMap['export-data']['res'];
export type ImportBackupSummary = IpcChannelMap['import-data']['res'];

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
    <fieldset className="settings-group col-gap">
      <legend>Export Self-Contained Backup</legend>
      <p>
        Exports cards (including all SRS state and lapses), taxonomy tags, review history,
        non-secret settings, and local images into a single backup archive.
      </p>
      <form className="modal-form" onSubmit={handleSubmit}>
        <label>
          Destination archive path (optional)
          <input
            type="text"
            placeholder="Leave blank to save in the default backup folder"
            value={destinationPath}
            disabled={props.busy}
            onChange={(event) => {
              setDestinationPath(event.target.value);
            }}
          />
        </label>
        <div className="modal-actions">
          <button type="submit" className="btn-primary" disabled={props.busy}>
            {props.active ? 'Exporting...' : 'Export Backup'}
          </button>
        </div>
      </form>
      {props.result !== null ? (
        <div className="settings-report" role="status" data-testid="export-backup-result">
          <p>
            Backup saved to <code>{props.result.archivePath}</code>
          </p>
          <p>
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
    <fieldset className="settings-group col-gap">
      <legend>Import Backup Archive</legend>
      <p>
        Restores a self-contained v3 backup archive, replacing local cards, tags, review history,
        and cached images.
      </p>
      <form className="modal-form" noValidate onSubmit={handleSubmit}>
        <label>
          Backup archive path
          <input
            type="text"
            placeholder="Path to .wordie-backup.zip"
            value={archivePath}
            disabled={props.busy}
            onChange={(event) => {
              setArchivePath(event.target.value);
            }}
          />
        </label>
        <div className="modal-actions">
          <button type="submit" className="btn-primary" disabled={props.busy}>
            {props.active ? 'Importing...' : 'Import Backup'}
          </button>
        </div>
      </form>
      {props.result !== null ? (
        <div className="settings-report" role="status" data-testid="import-backup-result">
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

function V2ImportReportSummary({ report }: Readonly<{ report: V2ImportReport }>): ReactElement {
  const metrics: readonly (readonly [string, number])[] = [
    ['Source cards', report.sourceCardCount],
    ['Imported cards', report.importedCardCount],
    ['Skipped cards', report.skippedCards.length],
    ['Cleared image refs', report.clearedImageRefs.length],
    ['Imported tags', report.importedTagCount],
    ['Imported review logs', report.importedReviewLogCount],
  ];

  return (
    <div className="settings-report col-gap" role="status" data-testid="v2-import-report">
      <dl className="settings-report-grid">
        {metrics.map(([label, count]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{String(count)}</dd>
          </div>
        ))}
      </dl>
      {report.skippedCards.length > 0 ? (
        <ul className="settings-report-list">
          {report.skippedCards.map((entry) => (
            <li key={entry.id}>
              Card #{String(entry.id)}: {entry.reason}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

type ImportV2SectionProps = Readonly<{
  busy: boolean;
  active: boolean;
  report: V2ImportReport | null;
  onImportV2: (sqlitePath: string, configJsonPath: string) => void;
}>;

export function ImportV2ArchiveSection(props: ImportV2SectionProps): ReactElement {
  const [sqlitePath, setSqlitePath] = useState('');
  const [configJsonPath, setConfigJsonPath] = useState('');

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    props.onImportV2(sqlitePath, configJsonPath);
  };

  return (
    <fieldset className="settings-group col-gap">
      <legend>Import Legacy v2 Archive</legend>
      <p>
        Migrates a Wordie v2 SQLite database (and optional <code>config.json</code>) into an empty
        v3 library with a complete migration report.
      </p>
      <form className="modal-form" noValidate onSubmit={handleSubmit}>
        <label>
          v2 SQLite database path
          <input
            type="text"
            placeholder="Path to wordie.sqlite"
            value={sqlitePath}
            disabled={props.busy}
            onChange={(event) => {
              setSqlitePath(event.target.value);
            }}
          />
        </label>
        <label>
          v2 config.json path (optional)
          <input
            type="text"
            placeholder="Optional path to config.json"
            value={configJsonPath}
            disabled={props.busy}
            onChange={(event) => {
              setConfigJsonPath(event.target.value);
            }}
          />
        </label>
        <div className="modal-actions">
          <button type="submit" className="btn-primary" disabled={props.busy}>
            {props.active ? 'Importing v2...' : 'Import v2 Archive'}
          </button>
        </div>
      </form>
      {props.report !== null ? <V2ImportReportSummary report={props.report} /> : null}
    </fieldset>
  );
}

type ClearDataSectionProps = Readonly<{
  busy: boolean;
  onRequestClear: () => void;
}>;

export function ClearDataSection(props: ClearDataSectionProps): ReactElement {
  return (
    <fieldset className="settings-group col-gap">
      <legend>Danger Zone</legend>
      <p>
        Permanently delete all local cards, taxonomy tags, review history, and cached images. This
        action cannot be undone.
      </p>
      <div className="modal-actions">
        <button
          type="button"
          className="btn-danger"
          disabled={props.busy}
          onClick={props.onRequestClear}
        >
          Clear All Data
        </button>
      </div>
    </fieldset>
  );
}
