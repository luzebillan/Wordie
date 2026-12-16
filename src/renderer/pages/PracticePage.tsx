import { Edit3, Eraser, Loader2, MessageSquare, Plus, Sparkles } from 'lucide-react';
import type { ReactElement } from 'react';
import { CardPreviewModal } from '../components/CardPreviewModal';
import { NewCardModal } from '../components/NewCardModal';
import { AiVersionPanel, PureListenerPanel } from '../practice/CompanionPanels';
import { computeMilestone } from '../practice/diffSegments';
import { RewritePanel } from '../practice/RewritePanel';
import { usePracticeWorkspace, type PracticeTab } from '../practice/usePracticeWorkspace';
import type { PageSlotProps } from '../shell/types';

type PracticeWorkspaceState = ReturnType<typeof usePracticeWorkspace>;
type TabSpec = Readonly<{ label: string; runLabel: string; paneTitle: string }>;

const TAB_ORDER: readonly PracticeTab[] = ['pure-listener', 'rewrite', 'ai-version'];
const TAB_META: Readonly<Record<PracticeTab, TabSpec>> = {
  'pure-listener': {
    label: 'Pure Listener',
    runLabel: 'Run Pure Listener',
    paneTitle: 'Feedback from a Pure Listener',
  },
  rewrite: { label: 'Rewrite', runLabel: 'Run Rewrite', paneTitle: 'Revision' },
  'ai-version': { label: 'AI Version', runLabel: 'Run AI Version', paneTitle: 'AI Version' },
};

const RUN_BTN_CLS =
  'inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gray-900 hover:bg-black dark:bg-gray-100 dark:hover:bg-white text-white dark:text-gray-900 text-sm font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const NEW_CARD_BTN_CLS =
  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-900 hover:bg-black dark:bg-gray-100 dark:hover:bg-white text-white dark:text-gray-900 text-xs font-bold shadow-2xs transition-colors cursor-pointer';
const CLEAR_BTN_CLS =
  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';

function tabRunIcon(tab: PracticeTab, loading: boolean): ReactElement {
  if (loading) return <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />;
  if (tab === 'pure-listener') return <MessageSquare className="w-4 h-4" aria-hidden="true" />;
  if (tab === 'rewrite') return <Edit3 className="w-4 h-4" aria-hidden="true" />;
  return <Sparkles className="w-4 h-4" aria-hidden="true" />;
}

function MilestoneBar({ count }: Readonly<{ count: number }>): ReactElement {
  const { target, progress, reached } = computeMilestone(count);
  const percent = (progress / 50) * 100;
  return (
    <header className="space-y-2" data-testid="practice-milestone" data-milestone-target={target}>
      <div className="flex flex-wrap justify-between items-end gap-2">
        <h1 className="text-sm font-semibold tracking-widest uppercase leading-tight text-gray-500 dark:text-gray-400 m-0">
          Practice Achievement
        </h1>
        <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
          Practice sessions:{' '}
          <strong className="font-bold text-gray-800 dark:text-gray-200">{count}</strong> / {target}
          {reached > 0 ? ` (${String(reached)} milestone${reached === 1 ? '' : 's'} reached)` : ''}
        </span>
      </div>
      <div
        className="h-1.5 w-full bg-gray-200 dark:bg-gray-800 rounded-full overflow-hidden"
        role="progressbar"
        aria-label="Practice milestone progress"
        aria-valuemin={0}
        aria-valuemax={50}
        aria-valuenow={progress}
      >
        <div
          className="h-full bg-gray-500 dark:bg-gray-400 rounded-full transition-all duration-700 ease-out"
          style={{ width: `${String(percent)}%` }}
        />
      </div>
    </header>
  );
}

function PracticeTabActions({ ws }: Readonly<{ ws: PracticeWorkspaceState }>): ReactElement {
  return (
    <div className="flex items-center gap-2 pb-2">
      <button
        type="button"
        className={NEW_CARD_BTN_CLS}
        aria-label="New Card"
        title="New Card (Ctrl+N)"
        onClick={() => {
          ws.setNewCardOpen(true);
        }}
      >
        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
        <span>New Card</span>
        <span className="text-[11px] opacity-60 font-mono" aria-hidden="true">
          Ctrl+N
        </span>
      </button>
      <button
        type="button"
        className={CLEAR_BTN_CLS}
        aria-label="Clear"
        title="Clear (Ctrl+Q)"
        disabled={ws.loadingTab !== null}
        onClick={ws.clearAll}
      >
        <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Clear</span>
        <span className="text-[11px] opacity-60 font-mono" aria-hidden="true">
          Ctrl+Q
        </span>
      </button>
    </div>
  );
}

function PracticeTabBar({ ws }: Readonly<{ ws: PracticeWorkspaceState }>): ReactElement {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-gray-200 dark:border-gray-800">
      <div className="flex items-center gap-6" role="tablist" aria-label="Practice modes">
        {TAB_ORDER.map((id) => {
          const active = ws.activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                ws.setActiveTab(id);
              }}
              className={`pb-3 text-sm font-bold tracking-wide transition-colors relative cursor-pointer ${
                active
                  ? 'text-gray-900 dark:text-white'
                  : 'text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
              }`}
            >
              {TAB_META[id].label}
              {active ? (
                <span
                  className="absolute bottom-0 left-0 w-full h-0.5 bg-gray-900 dark:bg-white rounded-t-full"
                  aria-hidden="true"
                />
              ) : null}
            </button>
          );
        })}
      </div>
      <PracticeTabActions ws={ws} />
    </div>
  );
}

function PracticeComposer({ ws }: Readonly<{ ws: PracticeWorkspaceState }>): ReactElement {
  const runLabel = TAB_META[ws.activeTab].runLabel;
  const busy = ws.loadingTab !== null;
  return (
    <div className="flex flex-col min-h-[340px] bg-white dark:bg-[#1a1b23] rounded-2xl border border-gray-200/80 dark:border-gray-800 overflow-hidden shadow-sm">
      <div className="px-5 py-3.5 border-b border-gray-100 dark:border-gray-800/80 text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
        My Version
      </div>
      <textarea
        aria-label="Practice draft"
        rows={8}
        placeholder="Type your English draft here..."
        value={ws.draft}
        onChange={(event) => {
          ws.setDraft(event.target.value);
        }}
        className="flex-1 w-full p-5 bg-gray-50/50 dark:bg-[#1f2028]/60 resize-none outline-none text-sm leading-relaxed text-gray-800 dark:text-gray-200 placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:bg-white dark:focus:bg-[#1f2028] transition-colors"
      />
      <div className="px-5 py-3.5 border-t border-gray-100 dark:border-gray-800/80 bg-gray-50/60 dark:bg-black/20 flex items-center justify-between gap-2">
        <button
          type="button"
          className={RUN_BTN_CLS}
          disabled={ws.draft.trim().length === 0 || busy}
          onClick={() => {
            void ws.runActiveTab();
          }}
        >
          {tabRunIcon(ws.activeTab, busy)}
          {busy ? 'Running...' : runLabel}
        </button>
      </div>
    </div>
  );
}

function PracticeTabPanel({ ws }: Readonly<{ ws: PracticeWorkspaceState }>): ReactElement {
  return (
    <div
      className="flex flex-col min-h-[340px] bg-gray-50/80 dark:bg-[#16171d]/80 rounded-2xl border border-gray-200/80 dark:border-gray-800 overflow-hidden shadow-inner"
      role="tabpanel"
    >
      <div className="px-5 py-3.5 border-b border-gray-100 dark:border-gray-800/80 text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
        {TAB_META[ws.activeTab].paneTitle}
      </div>
      <div className="flex-1 p-5 overflow-y-auto">
        {ws.activeTab === 'rewrite' ? (
          <RewritePanel
            showInspector={ws.showInspector}
            result={ws.rewriteResult}
            error={ws.rewriteError}
            appliedKeys={ws.appliedKeys}
            applyingKey={ws.applyingKey}
            onPreviewCard={ws.setPreviewCardId}
            onApplyEdit={(edit) => {
              void ws.applyVocabularyEdit(edit);
            }}
            onProbeCard={ws.probeRewriteCard}
          />
        ) : ws.activeTab === 'pure-listener' ? (
          <PureListenerPanel result={ws.pureListenerResult} error={ws.pureListenerError} />
        ) : (
          <AiVersionPanel result={ws.aiVersionResult} error={ws.aiVersionError} />
        )}
      </div>
    </div>
  );
}

export function PracticePage(props: PageSlotProps): ReactElement {
  const ws = usePracticeWorkspace(props);
  return (
    <section
      className="flex flex-col flex-1 min-h-0 w-full gap-5 animate-in fade-in duration-300"
      aria-label="Practice"
    >
      <MilestoneBar count={ws.usageCount} />
      <PracticeTabBar ws={ws} />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 flex-1 min-h-0">
        <PracticeComposer ws={ws} />
        <PracticeTabPanel ws={ws} />
      </div>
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
