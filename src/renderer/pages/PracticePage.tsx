import type { ReactElement } from 'react';
import { CardPreviewModal } from '../components/CardPreviewModal';
import { NewCardModal } from '../components/NewCardModal';
import { AiVersionPanel, PureListenerPanel } from '../practice/CompanionPanels';
import { computeMilestone } from '../practice/diffSegments';
import { RewritePanel } from '../practice/RewritePanel';
import { usePracticeWorkspace, type PracticeTab } from '../practice/usePracticeWorkspace';
import type { PageSlotProps } from '../shell/types';

type PracticeWorkspaceState = ReturnType<typeof usePracticeWorkspace>;

const TAB_ORDER: readonly PracticeTab[] = ['rewrite', 'pure-listener', 'ai-version'];
const TAB_META: Readonly<Record<PracticeTab, Readonly<{ label: string; runLabel: string }>>> = {
  rewrite: { label: 'Rewrite', runLabel: 'Run Rewrite' },
  'pure-listener': { label: 'Pure Listener', runLabel: 'Run Pure Listener' },
  'ai-version': { label: 'AI Version', runLabel: 'Run AI Version' },
};

function MilestoneBar({ count }: Readonly<{ count: number }>): ReactElement {
  const { target, progress, reached } = computeMilestone(count);
  return (
    <div className="milestone-bar" data-testid="practice-milestone" data-milestone-target={target}>
      <span>
        Practice sessions: <strong>{count}</strong> / {target}
        {reached > 0 ? ` (${String(reached)} milestone${reached === 1 ? '' : 's'} reached)` : ''}
      </span>
      <progress value={progress} max={50} aria-label="Practice milestone progress" />
    </div>
  );
}

function PracticeComposer({ ws }: Readonly<{ ws: PracticeWorkspaceState }>): ReactElement {
  const runLabel = TAB_META[ws.activeTab].runLabel;
  return (
    <div className="practice-composer">
      <textarea
        aria-label="Practice draft"
        rows={5}
        placeholder="Type your English draft here..."
        value={ws.draft}
        onChange={(event) => {
          ws.setDraft(event.target.value);
        }}
      />
      <div className="practice-actions">
        <button
          type="button"
          className="btn-primary"
          disabled={ws.draft.trim().length === 0 || ws.loadingTab !== null}
          onClick={() => {
            void ws.runActiveTab();
          }}
        >
          {ws.loadingTab !== null ? 'Running...' : runLabel}
        </button>
        <button type="button" onClick={ws.clearAll}>
          Clear
        </button>
        <button
          type="button"
          onClick={() => {
            ws.setNewCardOpen(true);
          }}
        >
          New Card
        </button>
      </div>
    </div>
  );
}

function PracticeTabPanel({ ws }: Readonly<{ ws: PracticeWorkspaceState }>): ReactElement {
  return (
    <div role="tabpanel">
      {ws.activeTab === 'rewrite' ? (
        <RewritePanel
          result={ws.rewriteResult}
          error={ws.rewriteError}
          appliedKeys={ws.appliedKeys}
          applyingKey={ws.applyingKey}
          onPreviewCard={ws.setPreviewCardId}
          onApplyEdit={(edit) => {
            void ws.applyVocabularyEdit(edit);
          }}
        />
      ) : ws.activeTab === 'pure-listener' ? (
        <PureListenerPanel result={ws.pureListenerResult} error={ws.pureListenerError} />
      ) : (
        <AiVersionPanel result={ws.aiVersionResult} error={ws.aiVersionError} />
      )}
    </div>
  );
}

export function PracticePage(props: PageSlotProps): ReactElement {
  const ws = usePracticeWorkspace(props);
  return (
    <section className="practice-page" aria-label="Practice">
      <header className="practice-header">
        <h1>Practice</h1>
        <MilestoneBar count={ws.usageCount} />
      </header>
      <div className="practice-tabs" role="tablist" aria-label="Practice modes">
        {TAB_ORDER.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={ws.activeTab === id}
            onClick={() => {
              ws.setActiveTab(id);
            }}
          >
            {TAB_META[id].label}
          </button>
        ))}
      </div>
      <PracticeComposer ws={ws} />
      <PracticeTabPanel ws={ws} />
      {ws.previewCardId !== null ? (
        <CardPreviewModal
          client={props.client}
          cardId={ws.previewCardId}
          onClose={() => {
            ws.setPreviewCardId(null);
          }}
          onReportResult={props.onReportResult}
        />
      ) : null}
      {ws.newCardOpen ? (
        <NewCardModal
          client={props.client}
          onClose={() => {
            ws.setNewCardOpen(false);
          }}
          onReportResult={props.onReportResult}
          onNotify={props.onNotify}
          onRefreshStats={props.onRefreshStats}
        />
      ) : null}
    </section>
  );
}
