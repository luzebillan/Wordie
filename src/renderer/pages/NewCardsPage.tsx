import { useCallback, useEffect, useState, type ReactElement } from 'react';
import type { CardKind } from '../../shared/contracts/cards';
import type { AppSettings, ShortcutId } from '../../shared/contracts/settings';
import { FuzzyMatchList } from '../components/FuzzyMatchList';
import { DailyWordsForm } from '../new-cards/DailyWordsForm';
import { useNewCardDrafts } from '../new-cards/draftStore';
import type { NewCardFormProps } from '../new-cards/formHelpers';
import { GlossaryForm } from '../new-cards/GlossaryForm';
import { ReadyVersionsForm } from '../new-cards/ReadyVersionsForm';
import { UsefulExpressionsForm } from '../new-cards/UsefulExpressionsForm';
import { matchesShortcutEvent, parseShortcutChord } from '../shell/shortcuts';
import type { DashboardStats, PageSlotProps } from '../shell/types';

const TABS: ReadonlyArray<readonly [CardKind, string, ShortcutId, string]> = [
  ['useful_expression', 'Useful Expressions', 'tab.usefulExpressions', 'Alt+1'],
  ['glossary', 'Glossary', 'tab.glossary', 'Alt+2'],
  ['daily_word', 'Daily Words', 'tab.dailyWords', 'Alt+3'],
  ['ready_version', 'Ready Versions', 'tab.readyVersions', 'Alt+4'],
];

const TAB_BASE =
  'px-4 py-2 rounded-xl text-sm font-medium transition-colors flex flex-col items-start gap-0.5 text-left cursor-pointer';
const TAB_ACTIVE =
  'bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-400 shadow-2xs';
const TAB_IDLE = 'text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-[#1f2028]';

function useNewCardsShortcuts(
  settings: AppSettings | null,
  onSelect: (kind: CardKind) => void,
  onSubmit: () => void,
  onClear: () => void,
): void {
  useEffect(() => {
    const m = settings?.customShortcuts;
    const bindings = [
      ...TABS.map(
        ([k, , id, fb]) =>
          [
            m?.[id] ?? fb,
            () => {
              onSelect(k);
            },
          ] as const,
      ),
      [m?.['card.submit'] ?? 'Ctrl+Enter', onSubmit] as const,
      [m?.['card.clear'] ?? 'Ctrl+L', onClear] as const,
    ].flatMap(([chord, run]) => {
      const c = parseShortcutChord(chord);
      return c !== null ? [[c, run] as const] : [];
    });
    const onKeyDown = (event: KeyboardEvent): void => {
      if (document.querySelector('[role="dialog"]') !== null) return;
      const hit = bindings.find(([c]) => matchesShortcutEvent(c, event));
      if (hit === undefined) return;
      event.preventDefault();
      hit[1]();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [settings, onSelect, onSubmit, onClear]);
}

function ProgressHeader(
  p: Readonly<{ active: CardKind; stats: DashboardStats | null }>,
): ReactElement {
  const kindStats = p.stats !== null ? p.stats.byKind[p.active] : null;
  const reviewed = kindStats !== null ? kindStats.reviewedToday : 0;
  const due = kindStats !== null ? kindStats.due : 0;
  const total = reviewed + due;
  const reviewedPct = total > 0 ? (reviewed / total) * 100 : 0;
  const duePct = total > 0 ? (due / total) * 100 : 0;

  return (
    <div className="mb-1">
      <div className="flex items-center gap-4 text-xs font-medium text-gray-500 dark:text-gray-400 mb-2">
        <span className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-gray-400 dark:bg-gray-500" />
          Reviewed {reviewed}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-gray-300 dark:bg-gray-700" />
          To Review {due}
        </span>
      </div>
      <div className="h-0.5 w-full bg-gray-200 dark:bg-gray-800 flex overflow-hidden rounded-full">
        {total > 0 ? (
          <>
            <div
              className="bg-gray-400 dark:bg-gray-500 h-full transition-all duration-500"
              style={{ width: `${String(reviewedPct)}%` }}
            />
            <div
              className="bg-gray-200 dark:bg-gray-700 h-full transition-all duration-500"
              style={{ width: `${String(duePct)}%` }}
            />
          </>
        ) : (
          <div className="bg-gray-400 dark:bg-gray-500 h-full w-0" />
        )}
      </div>
    </div>
  );
}

function TabBar(
  p: Readonly<{
    active: CardKind;
    dirtyByKind: Readonly<Record<CardKind, boolean>>;
    onSelect: (k: CardKind) => void;
  }>,
): ReactElement {
  return (
    <div className="flex flex-wrap items-center gap-2 pb-1" role="tablist" aria-label="Card kinds">
      {TABS.map(([kind, label]) => {
        const selected = p.active === kind;
        const dirty = p.dirtyByKind[kind];
        return (
          <button
            key={kind}
            type="button"
            role="tab"
            className={`${TAB_BASE} ${selected ? TAB_ACTIVE : TAB_IDLE}`}
            aria-selected={selected}
            onClick={() => {
              p.onSelect(kind);
            }}
          >
            <span className="inline-flex items-center gap-1.5">
              <span>{label}</span>
              {dirty ? (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-purple-500 dark:bg-purple-400 monochrome:bg-gray-700 dark:monochrome:bg-gray-200 shrink-0"
                  title="Unsaved draft"
                  aria-hidden="true"
                  data-testid={`tab-draft-dot-${kind}`}
                />
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function renderActiveForm(active: CardKind, formProps: NewCardFormProps): ReactElement {
  switch (active) {
    case 'useful_expression':
      return <UsefulExpressionsForm {...formProps} />;
    case 'daily_word':
      return <DailyWordsForm {...formProps} />;
    case 'glossary':
      return <GlossaryForm {...formProps} />;
    case 'ready_version':
      return <ReadyVersionsForm {...formProps} />;
  }
}

export function NewCardsPage(props: PageSlotProps): ReactElement {
  const { activeTab: active, setActiveTab, dirtyByKind } = useNewCardDrafts();

  const [generated, setGenerated] = useState<Partial<Record<CardKind, number>>>({});
  const [signals, setSignals] = useState({ submit: 0, clear: 0 });
  const selectTab = useCallback(
    (kind: CardKind) => {
      setActiveTab(kind);
    },
    [setActiveTab],
  );
  const onSubmit = useCallback(() => {
    setSignals((s) => ({ ...s, submit: s.submit + 1 }));
  }, []);
  const onClear = useCallback(() => {
    setSignals((s) => ({ ...s, clear: s.clear + 1 }));
  }, []);
  useNewCardsShortcuts(props.settings, selectTab, onSubmit, onClear);

  const submitShortcutHint = props.settings?.customShortcuts['card.submit'] ?? 'Ctrl+Enter';
  const formProps: NewCardFormProps = {
    ...props,
    onGenerated: () => {
      setGenerated((prev) => ({ ...prev, [active]: (prev[active] ?? 0) + 1 }));
    },
    onOpenSettings: props.onOpenSettings,
    submitShortcutHint,
    submitSignal: signals.submit,
    clearSignal: signals.clear,
  };
  return (
    <section
      className="flex flex-col flex-1 min-h-0 w-full space-y-4 animate-in fade-in duration-300"
      aria-label="New Cards"
    >
      <h1 className="sr-only">New Cards</h1>
      <ProgressHeader active={active} stats={props.stats} />
      <TabBar active={active} dirtyByKind={dirtyByKind} onSelect={selectTab} />
      <div className="flex flex-col lg:flex-row gap-8 flex-1 min-h-0 items-start lg:overflow-hidden">
        <div className="flex-1 min-w-0 w-full lg:h-full lg:overflow-y-auto p-1" role="tabpanel">
          {renderActiveForm(active, formProps)}
        </div>
        <FuzzyMatchList key={active} page={props} generation={generated[active] ?? 0} />
      </div>
    </section>
  );
}
