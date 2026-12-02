import { useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { CardEntity, UsefulExpressionCard } from '../../shared/contracts/cards';
import { TaxonomyTagBadge, taxonomyTagKey } from '../components/TaxonomyTagBadge';
import { CardEditFields } from '../library/CardEditFields';
import * as ed from '../library/cardEditModel';
import { CARD_KIND_LABELS, SRS_STATE_LABELS } from '../library/libraryFilters';
import type { PageSlotProps } from '../shell/types';
import { formatRevisionError, matchRevisionShortcut } from './revisionModel';
import { useWindowKey, type RevisionSession } from './useRevisionSession';

const list = (items: readonly string[], p: string) => (
  <ul>
    {items.map((x, i) => (
      <li key={`${p}-${String(i)}`}>{x}</li>
    ))}
  </ul>
);
const optP = (v: string | undefined, pre = '') => (v !== undefined ? <p>{`${pre}${v}`}</p> : null);
function UeFront({ card: c, rev }: Readonly<{ card: UsefulExpressionCard; rev: RevisionSession }>) {
  const cloze = rev.c.activeCloze;
  const dis = rev.s.busy;
  if (!rev.plainOverride && cloze?.status === 'failed') {
    const onRetry = () => {
      rev.c.retry(c.id);
    };
    const onPlain = () => {
      rev.setS((p) => ({ ...p, plainId: c.id }));
    };
    const onSkip = () => {
      rev.setS((p) => ({ ...p, queue: p.queue.slice(1), revealed: false, plainId: null }));
    };
    return (
      <div className="col-gap" data-testid="cloze-error-panel">
        <p role="alert">{formatRevisionError(cloze.error)}</p>
        <div className="row-gap">
          <button type="button" className="btn-primary" disabled={dis} onClick={onRetry}>
            Retry
          </button>
          <button type="button" disabled={dis} onClick={onPlain}>
            Review without cloze
          </button>
          <button type="button" disabled={dis} onClick={onSkip}>
            Skip
          </button>
        </div>
      </div>
    );
  }
  if (!rev.plainOverride && cloze?.status === 'ready')
    return (
      <div className="col-gap" data-testid="cloze-prompt">
        <p>
          <strong>{cloze.cloze.sentenceWithBlank}</strong>
        </p>
        <p>{`Hint: ${cloze.cloze.hintZh}`}</p>
        <span className="tag-badge">{c.style}</span>
      </div>
    );
  return rev.plainOverride ? (
    <div className="col-gap" data-testid="plain-card-prompt">
      <p>
        <strong>{c.definition}</strong>
      </p>
      <span className="tag-badge">{c.style}</span>
    </div>
  ) : (
    <div className="col-gap" data-testid="cloze-pending">
      <p role="status">Generating cloze sentence...</p>
      <p>{c.definition}</p>
    </div>
  );
}
function nonUeFaces(
  c: Exclude<CardEntity, UsefulExpressionCard>,
  r: boolean,
): readonly [ReactNode, ReactNode] {
  if (c.kind === 'daily_word')
    return [
      <>
        {optP(c.promptZh)}
        {optP(c.imageFilename, 'Image: ')}
      </>,
      list(c.candidates, 'c'),
    ];
  if (c.kind === 'glossary') {
    const [q, qd, a, ad] = r
      ? [c.termEn, c.defEn, c.termCn, c.defCn]
      : [c.termCn, c.defCn, c.termEn, c.defEn];
    const tags =
      c.tags.length > 0 ? (
        <div className="tag-list">
          {c.tags.map((t) => (
            <TaxonomyTagBadge key={taxonomyTagKey(t)} tag={t} />
          ))}
        </div>
      ) : null;
    return [
      <>
        <p>
          <strong>{q}</strong>
        </p>
        <p>{qd}</p>
        {tags}
      </>,
      <>
        <h2>{a}</h2>
        <p>{ad}</p>
      </>,
    ];
  }
  const [tr, zh] = [
    list(c.translationsEn, 'tr'),
    <p>
      <strong>{c.sourceZh}</strong>
    </p>,
  ];
  return [
    <>
      <span className="tag-badge">{c.syntacticCategory}</span>
      {r ? tr : zh}
    </>,
    r ? zh : tr,
  ];
}
export function RevisionCardFace({
  card: c,
  rev,
}: Readonly<{ card: CardEntity; rev: RevisionSession }>): ReactElement {
  const clozeAns =
    !rev.plainOverride && rev.c.activeCloze?.status === 'ready'
      ? rev.c.activeCloze.cloze.answer
      : undefined;
  const tid = c.kind === 'useful_expression' ? undefined : 'revision-prompt';
  const [front, back]: readonly [ReactNode, ReactNode] =
    c.kind === 'useful_expression'
      ? [
          <UeFront card={c} rev={rev} />,
          <>
            <h2>{c.expression}</h2>
            <p>{c.definition}</p>
            {optP(c.nuance, 'Nuance: ')}
            {optP(clozeAns, 'Cloze answer: ')}
            {c.examples.length > 0 ? list(c.examples, 'ex') : null}
          </>,
        ]
      : nonUeFaces(c, rev.s.reversed);
  return (
    <article className="rev-card col-gap" data-testid={`revision-card-${String(c.id)}`}>
      <div className="row-between">
        <span className="tag-badge">{CARD_KIND_LABELS[c.kind]}</span>
        <span className="tag-badge">{SRS_STATE_LABELS[c.state]}</span>
      </div>
      <div className="col-gap" data-testid={tid}>
        {front}
      </div>
      {rev.s.revealed ? (
        <div className="rev-back col-gap" data-testid="revision-answer">
          {back}
        </div>
      ) : null}
    </article>
  );
}
type EditProps = Readonly<{ card: CardEntity; props: PageSlotProps; rev: RevisionSession }>;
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
    else
      rev.setS((p) => ({
        ...p,
        queue: p.queue.map((x) => (x.id === res.value.id ? res.value : x)),
        editing: false,
      }));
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
      className="rev-card col-gap"
      aria-label="Inline edit card"
      data-testid="revision-inline-edit"
    >
      <h2>{`Edit ${CARD_KIND_LABELS[p.card.kind]} (Ctrl+S / Esc)`}</h2>
      {c.error !== null ? (
        <p role="alert" data-testid="revision-edit-error">
          {c.error}
        </p>
      ) : null}
      <form
        className="modal-form"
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
        <div className="modal-actions row-gap">
          <button type="submit" className="btn-primary" disabled={dis}>
            {dis ? 'Saving...' : 'Save Changes'}
          </button>
          <button type="button" disabled={dis} onClick={c.cancel}>
            Cancel
          </button>
        </div>
      </form>
    </section>
  );
}
