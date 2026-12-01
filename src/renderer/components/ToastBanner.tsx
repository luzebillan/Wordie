import type { ReactElement } from 'react';
import { DEGRADED_MESSAGES, type UpdaterBarState } from '../shell/types';
import type { AppShellState } from '../shell/useAppShell';

type UpdaterAction = 'start-download' | 'cancel-download' | 'quit-and-install';

function UpdaterNotice({
  updater,
  onAction,
  onDismiss,
}: Readonly<{
  updater: UpdaterBarState;
  onAction: (action: UpdaterAction) => void;
  onDismiss: () => void;
}>): ReactElement | null {
  if (updater.status === 'idle') return null;
  if (updater.status === 'error') {
    return (
      <div className="banner banner-error" role="alert" data-testid="updater-banner">
        <span>Update error: {updater.message}</span>
        <button type="button" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    );
  }
  const btn = (label: string, action: UpdaterAction) => (
    <button
      type="button"
      onClick={() => {
        onAction(action);
      }}
    >
      {label}
    </button>
  );
  return (
    <div className="banner banner-updater" role="status" data-testid="updater-banner">
      {updater.status === 'available' ? (
        <>
          <span>Update v{updater.version} is available.</span>
          {btn('Download', 'start-download')}
        </>
      ) : updater.status === 'downloading' ? (
        <>
          <span>Downloading update ({updater.percent}%)</span>
          <progress max={100} value={updater.percent} />
          {btn('Cancel', 'cancel-download')}
        </>
      ) : (
        <>
          <span>Update v{updater.version} is ready to install.</span>
          {btn('Restart & Install', 'quit-and-install')}
        </>
      )}
    </div>
  );
}

export function ToastBanner({ shell }: Readonly<{ shell: AppShellState }>): ReactElement | null {
  const { toasts, degradedReasons, updater } = shell;
  if (degradedReasons.length === 0 && toasts.length === 0 && updater.status === 'idle') return null;
  return (
    <section className="banner-stack" aria-label="Notifications">
      {degradedReasons.map((reason) => (
        <div
          key={reason}
          className="banner banner-degraded"
          role="status"
          data-degraded-reason={reason}
        >
          <span>{DEGRADED_MESSAGES[reason]}</span>
          <button
            type="button"
            aria-label={`Dismiss ${reason} notice`}
            onClick={() => {
              shell.dismissDegraded(reason);
            }}
          >
            Dismiss
          </button>
        </div>
      ))}
      <UpdaterNotice
        updater={updater}
        onAction={(action) => {
          void shell.handleUpdaterAction(action);
        }}
        onDismiss={shell.dismissUpdater}
      />
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`banner banner-${t.kind}`}
          role={t.kind === 'error' ? 'alert' : 'status'}
        >
          <span>
            {t.code !== undefined ? `[${t.code}] ` : ''}
            {t.message}
          </span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => {
              shell.dismissToast(t.id);
            }}
          >
            Dismiss
          </button>
        </div>
      ))}
    </section>
  );
}
