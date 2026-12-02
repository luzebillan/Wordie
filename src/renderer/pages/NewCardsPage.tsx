import { useCallback, useEffect, useState, type ReactElement } from 'react';
import type { CardKind } from '../../shared/contracts/cards';
import type { AppSettings, ShortcutId } from '../../shared/contracts/settings';
import { FuzzyMatchList } from '../components/FuzzyMatchList';
import { DailyWordsForm } from '../new-cards/DailyWordsForm';
import type { NewCardFormProps } from '../new-cards/formHelpers';
import { GlossaryForm } from '../new-cards/GlossaryForm';
import { ReadyVersionsForm } from '../new-cards/ReadyVersionsForm';
import { UsefulExpressionsForm } from '../new-cards/UsefulExpressionsForm';
import { matchesShortcutEvent, parseShortcutChord } from '../shell/shortcuts';
import type { DashboardStats, PageSlotProps } from '../shell/types';

const TABS: ReadonlyArray<readonly [CardKind, string, ShortcutId, string]> = [
  ['useful_expression', 'Useful Expressions', 'tab.usefulExpressions', 'Alt+1'],
  ['daily_word', 'Daily Words', 'tab.dailyWords', 'Alt+2'],
  ['glossary', 'Glossary', 'tab.glossary', 'Alt+3'],
  ['ready_version', 'Ready Versions', 'tab.readyVersions', 'Alt+4'],
];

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

function TabBar(
  p: Readonly<{ active: CardKind; stats: DashboardStats | null; onSelect: (k: CardKind) => void }>,
): ReactElement {
  return (
    <div className="tag-list" role="tablist" aria-label="Card kinds">
      {TABS.map(([kind, label]) => {
        const c = p.stats !== null ? p.stats.byKind[kind] : null;
        return (
          <button
            key={kind}
            type="button"
            role="tab"
            className="new-cards-tab col-gap"
            aria-selected={p.active === kind}
            onClick={() => {
              p.onSelect(kind);
            }}
          >
            <span>{label}</span>
            {c !== null ? (
              <small data-testid={`tab-counts-${kind}`}>
                Reviewed {c.reviewedToday} · Due {c.due}
              </small>
            ) : null}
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
  const [active, setActive] = useState<CardKind>('useful_expression');
  const [queryText, setQueryText] = useState('');
  const [signals, setSignals] = useState({ submit: 0, clear: 0 });
  const selectTab = useCallback((kind: CardKind) => {
    setActive(kind);
    setQueryText('');
  }, []);
  const onSubmit = useCallback(() => {
    setSignals((s) => ({ ...s, submit: s.submit + 1 }));
  }, []);
  const onClear = useCallback(() => {
    setSignals((s) => ({ ...s, clear: s.clear + 1 }));
  }, []);
  useNewCardsShortcuts(props.settings, selectTab, onSubmit, onClear);

  const formProps: NewCardFormProps = {
    ...props,
    onQueryChange: setQueryText,
    submitSignal: signals.submit,
    clearSignal: signals.clear,
  };
  return (
    <section className="new-cards-page col-gap" aria-label="New Cards">
      <h1>New Cards</h1>
      <TabBar active={active} stats={props.stats} onSelect={selectTab} />
      <div className="new-cards-layout">
        <div className="new-cards-panel" role="tabpanel">
          {renderActiveForm(active, formProps)}
        </div>
        <FuzzyMatchList
          client={props.client}
          query={queryText}
          onReportResult={props.onReportResult}
        />
      </div>
    </section>
  );
}
