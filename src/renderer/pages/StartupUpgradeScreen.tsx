import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { DomainError } from '../../shared/contracts/errors';
import type { StartupUpgradeStatus } from '../../shared/contracts/ipc';
import type { V2ImportReport } from '../../shared/contracts/settings';
import type { IpcClient } from '../boundary/ipc-client';

type StartupUpgradeScreenProps = Readonly<{
  client: IpcClient;
  onComplete: () => void;
  pollMs?: number;
}>;

const BTN_CLS =
  'inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-gray-900 text-white dark:bg-white dark:text-gray-900 hover:opacity-90 transition-opacity cursor-pointer';

function UpgradeProgressBody(): ReactElement {
  return (
    <div className="space-y-3 text-center py-4" data-testid="startup-upgrade-progress">
      <Loader2
        className="w-7 h-7 mx-auto animate-spin text-purple-600 dark:text-purple-400"
        aria-hidden="true"
      />
      <h2 className="text-base font-bold text-gray-900 dark:text-white m-0">
        Upgrading Wordie v2 Data...
      </h2>
      <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed m-0">
        Migrating cards, tags, review history, settings, and generating local semantic embeddings.
        Your original v2 files remain untouched until upgrade succeeds.
      </p>
    </div>
  );
}

function UpgradeFailedBody({
  error,
  onRetry,
}: Readonly<{ error: DomainError; onRetry: () => void }>): ReactElement {
  return (
    <div className="space-y-4" data-testid="startup-upgrade-error" role="alert">
      <div className="flex items-center gap-2 text-red-600 dark:text-red-400">
        <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
        <h2 className="text-base font-bold m-0">Upgrade Failed</h2>
      </div>
      <p className="text-xs text-red-700 dark:text-red-300 m-0 break-words">
        [{error.code}] {error.message}
      </p>
      <p className="text-xs text-gray-500 dark:text-gray-400 m-0">
        Your original v2 files were not modified. You can retry the upgrade now or relaunch Wordie
        later.
      </p>
      <div className="flex justify-end">
        <button type="button" className={BTN_CLS} onClick={onRetry}>
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Retry Upgrade</span>
        </button>
      </div>
    </div>
  );
}

function UpgradeReportBody({
  report,
  backupDir,
  onComplete,
}: Readonly<{
  report: V2ImportReport;
  backupDir: string;
  onComplete: () => void;
}>): ReactElement {
  const metrics: readonly (readonly [string, number])[] = [
    ['Source cards', report.sourceCardCount],
    ['Imported cards', report.importedCardCount],
    ['Skipped cards', report.skippedCards.length],
    ['Cleared image refs', report.clearedImageRefs.length],
    ['Imported tags', report.importedTagCount],
    ['Imported review logs', report.importedReviewLogCount],
  ];
  return (
    <div className="space-y-4" data-testid="startup-upgrade-report">
      <div className="flex items-center gap-2.5 text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />
        <h2 className="text-base font-bold text-gray-900 dark:text-white m-0">
          Wordie v3 Upgrade Complete
        </h2>
      </div>
      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 m-0">
        {metrics.map(([label, count]) => (
          <div
            key={label}
            className="p-2.5 rounded-xl bg-gray-50 dark:bg-black/25 border border-gray-200/70 dark:border-gray-800"
          >
            <dt className="text-[11px] text-gray-500 dark:text-gray-400">{label}</dt>
            <dd className="m-0 text-sm font-bold text-gray-900 dark:text-white">{String(count)}</dd>
          </div>
        ))}
      </dl>
      {report.skippedCards.length > 0 ? (
        <ul className="list-none m-0 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-900/50 space-y-1 text-xs text-amber-800 dark:text-amber-200">
          {report.skippedCards.map((entry) => (
            <li key={entry.id}>
              Card #{String(entry.id)}: {entry.reason}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-gray-500 dark:text-gray-400 break-all m-0">
        Original v2 files archived to{' '}
        <code className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-[11px]">
          {backupDir}
        </code>
      </p>
      <div className="flex justify-end pt-1">
        <button type="button" className={BTN_CLS} onClick={onComplete}>
          Continue to Wordie
        </button>
      </div>
    </div>
  );
}

function useUpgradePoller(client: IpcClient, onComplete: () => void, pollMs: number) {
  const [status, setStatus] = useState<StartupUpgradeStatus>({ status: 'upgrading' });
  const [retryTick, setRetryTick] = useState(0);
  const completedRef = useRef(false);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = (): void => {
      void client.invoke('get-startup-upgrade-status').then((res) => {
        if (!active) return;
        if (!res.ok) {
          setStatus({ status: 'failed', error: res.error });
          return;
        }
        if (res.value.status === 'idle') {
          if (!completedRef.current) {
            completedRef.current = true;
            onComplete();
          }
          return;
        }
        setStatus(res.value);
        if (res.value.status === 'upgrading') timer = setTimeout(poll, pollMs);
      });
    };
    poll();
    return () => {
      active = false;
      if (timer !== null) clearTimeout(timer);
    };
  }, [client, onComplete, pollMs, retryTick]);

  const handleRetry = (): void => {
    setStatus({ status: 'upgrading' });
    void client.invoke('retry-startup-upgrade').then((res) => {
      if (!res.ok) {
        setStatus({ status: 'failed', error: res.error });
        return;
      }
      setStatus(res.value);
      setRetryTick((n) => n + 1);
    });
  };
  return { status, handleRetry };
}

export function StartupUpgradeScreen({
  client,
  onComplete,
  pollMs = 250,
}: StartupUpgradeScreenProps): ReactElement {
  const { status, handleRetry } = useUpgradePoller(client, onComplete, pollMs);
  return (
    <main
      className="flex-1 flex items-center justify-center p-6 bg-white dark:bg-[#16171d]"
      data-testid="startup-upgrade-screen"
    >
      <div className="w-full max-w-lg rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#1c1d24] p-6 shadow-sm">
        {status.status === 'upgrading' ? <UpgradeProgressBody /> : null}
        {status.status === 'failed' ? (
          <UpgradeFailedBody error={status.error} onRetry={handleRetry} />
        ) : null}
        {status.status === 'completed' ? (
          <UpgradeReportBody
            report={status.report}
            backupDir={status.backupDir}
            onComplete={onComplete}
          />
        ) : null}
      </div>
    </main>
  );
}
