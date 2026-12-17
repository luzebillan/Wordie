import { Edit3, Save } from 'lucide-react';
import { useRef, useState, type ReactElement } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import { CardEditFields } from '../library/CardEditFields';
import * as ed from '../library/cardEditModel';
import { CARD_KIND_LABELS } from '../library/libraryFilters';
import { FORM_ALERT_CLS } from '../new-cards/formHelpers';
import type { PageSlotProps } from '../shell/types';
import { matchRevisionShortcut } from './revisionModel';
import { useWindowKey, type RevisionSession } from './useRevisionSession';

type EditProps = Readonly<{ card: CardEntity; props: PageSlotProps; rev: RevisionSession }>;

const SAVE_BTN_CLS =
  'inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gray-900 hover:bg-black dark:bg-gray-100 dark:hover:bg-white text-white dark:text-gray-900 text-sm font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const CANCEL_BTN_CLS =
  'inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 text-sm font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

function useInlineEdit({ card, props: { client, settings, onReportResult }, rev }: EditProps) {
  const [draft, setDraft] = useState<ed.CardEditDraft>(() => ed.createEditDraft(card));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nextId = useRef(ed.initialEntryNextId(draft));
  const cancel = () => {
    rev.setS((p) => ({ ...p, editing: false }));
  };
  const save = async () => {
    if (saving) return;
    const built = ed.buildUpdateCardInput(card.id, draft);
    if (!built.ok) {
      setError(ed.formatEditError(built.error));
      return;
    }
    setSaving(true);
    setError(null);
    const res = await client.invoke('update-card', built.value);
    onReportResult(res);
    setSaving(false);
    if (!res.ok) setError(ed.formatEditError(res.error));
    else {
      rev.setS((p) => ({
        ...p,
        queue: p.queue.map((x) => (x.id === res.value.id ? res.value : x)),
        editing: false,
        revealed: false,
      }));
      if (res.value.kind === 'useful_expression') rev.c.retry(card.id, true);
    }
  };
  useWindowKey(true, (ev) => {
    const hit = matchRevisionShortcut(settings, ev, ['revision.save', 'revision.cancel']);
    if (hit === 'revision.save') {
      ev.preventDefault();
      void save();
    } else if (hit === 'revision.cancel' && !saving) {
      ev.preventDefault();
      cancel();
    }
  });
  return { draft, setDraft, saving, error, allocId: () => nextId.current++, save, cancel };
}

export function RevisionInlineEdit(p: EditProps): ReactElement {
  const c = useInlineEdit(p);
  const dis = c.saving;
  return (
    <section
      className="max-w-2xl mx-auto w-full bg-white dark:bg-[#1f2028] border border-gray-200 dark:border-gray-800 rounded-3xl shadow-sm p-8 flex flex-col gap-5 animate-in fade-in duration-200"
      aria-label="Inline edit card"
      data-testid="revision-inline-edit"
    >
      <div className="flex items-center gap-2.5 pb-3 border-b border-gray-100 dark:border-gray-800">
        <Edit3
          className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0"
          aria-hidden="true"
        />
        <h2 className="text-base font-bold tracking-normal leading-snug text-gray-900 dark:text-white m-0">
          {`Edit ${CARD_KIND_LABELS[p.card.kind]} (${p.props.settings?.customShortcuts['revision.save'] ?? 'Ctrl+S'} / ${p.props.settings?.customShortcuts['revision.cancel'] ?? 'Escape'})`}
        </h2>
      </div>
      {c.error !== null ? (
        <p className={FORM_ALERT_CLS} role="alert" data-testid="revision-edit-error">
          {c.error}
        </p>
      ) : null}
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void c.save();
        }}
      >
        <CardEditFields
          draft={c.draft}
          disabled={dis}
          client={p.props.client}
          onReportResult={p.props.onReportResult}
          onChange={c.setDraft}
          allocId={c.allocId}
        />
        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-gray-100 dark:border-gray-800">
          <button type="button" className={CANCEL_BTN_CLS} disabled={dis} onClick={c.cancel}>
            Cancel
          </button>
          <button type="submit" className={SAVE_BTN_CLS} disabled={dis}>
            <Save className="w-4 h-4" aria-hidden="true" />
            {dis ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </section>
  );
}
