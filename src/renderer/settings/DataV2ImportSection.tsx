import { Upload } from 'lucide-react';
import { useState, type ReactElement, type SyntheticEvent } from 'react';
import type { V2ImportReport } from '../../shared/contracts/settings';
import { PathField } from './DataSettingsSections';
import {
  SETTINGS_CARD_CLS,
  SETTINGS_INLINE_CODE_CLS,
  SETTINGS_PRIMARY_BTN_CLS,
  SETTINGS_REPORT_CLS,
  SETTINGS_SECTION_HEADER_CLS,
} from './settingsStyles';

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
    <div className={SETTINGS_REPORT_CLS} role="status" data-testid="v2-import-report">
      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 m-0">
        {metrics.map(([label, count]) => (
          <div
            key={label}
            className="p-2 rounded-lg bg-gray-50/80 dark:bg-black/20 border border-gray-200/60 dark:border-gray-800"
          >
            <dt className="text-[11px] text-gray-500 dark:text-gray-400">{label}</dt>
            <dd className="m-0 text-sm font-bold text-gray-900 dark:text-white">{String(count)}</dd>
          </div>
        ))}
      </dl>
      {report.skippedCards.length > 0 ? (
        <ul className="list-none m-0 p-0 pt-2 border-t border-gray-200/60 dark:border-gray-800 space-y-1 text-amber-700 dark:text-amber-300">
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
    <fieldset className={SETTINGS_CARD_CLS}>
      <legend className="sr-only">Import Legacy v2 Archive</legend>
      <div className={SETTINGS_SECTION_HEADER_CLS} aria-hidden="true">
        <span className="w-2 h-2 rounded-full bg-purple-500" />
        <span>Import Legacy v2 Archive</span>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Migrates a Wordie v2 SQLite database (and optional{' '}
        <code className={SETTINGS_INLINE_CODE_CLS}>config.json</code>) into an empty v3 library with
        a complete migration report.
      </p>
      <form className="space-y-3" noValidate onSubmit={handleSubmit}>
        <PathField
          label="v2 SQLite database path"
          placeholder="Path to wordie.sqlite"
          value={sqlitePath}
          disabled={props.busy}
          onChange={setSqlitePath}
        />
        <PathField
          label="v2 config.json path (optional)"
          placeholder="Optional path to config.json"
          value={configJsonPath}
          disabled={props.busy}
          onChange={setConfigJsonPath}
        />
        <div className="flex justify-end">
          <button type="submit" className={SETTINGS_PRIMARY_BTN_CLS} disabled={props.busy}>
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{props.active ? 'Importing v2...' : 'Import v2 Archive'}</span>
          </button>
        </div>
      </form>
      {props.report !== null ? <V2ImportReportSummary report={props.report} /> : null}
    </fieldset>
  );
}
