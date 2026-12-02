import { useEffect, useRef, useState, type ReactElement, type SyntheticEvent } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import { CardPreviewModal } from '../components/CardPreviewModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { TaxonomyTagBadge, taxonomyTagKey } from '../components/TaxonomyTagBadge';
import * as lib from '../library/libraryFilters';
import type { PageSlotProps } from '../shell/types';

type Ids = readonly [number, ...number[]];
type Modal = Readonly<{ card: CardEntity } | { ids: Ids }>;
type Data = Readonly<{ cards: readonly CardEntity[]; loading: boolean; error: string | null }>;
type Op = 'clear' | 'close' | 'all' | 'ask' | 'reset' | 'delete';
const EMPTY: Data = { cards: [], loading: false, error: null };
const CHIPS =
  'is:due,type:useful_expression,type:daily_word,type:glossary,type:ready_version,tag:'.split(',');
const BATCH_BTNS: ReadonlyArray<readonly [string, string, Op]> = [
  ['Reset Selected SRS', '', 'reset'],
  ['Delete Selected', 'btn-danger', 'ask'],
  ['Clear Selection', '', 'clear'],
];
const splitQ = (s: string) => (s.trim() === '' ? [] : s.trim().split(/\s+/));
function toggleTok(raw: string, tok: string): string {
  const parts = splitQ(raw);
  const kept = parts.filter(
    (p) =>
      p.toLowerCase() !== tok && (!tok.startsWith('type:') || !p.toLowerCase().startsWith('type:')),
  );
  return (parts.some((p) => p.toLowerCase() === tok) ? kept : [...kept, tok]).join(' ');
}
function useSearchData(props: PageSlotProps, query: string, tick: number): Data {
  const [data, setData] = useState<Data>(EMPTY);
  useEffect(() => {
    if (query === '') return;
    let dead = false;
    setData((s) => ({ ...s, loading: true, error: null }));
    void props.client.invoke('search-cards', { query }).then((res) => {
      if (dead) return;
      props.onReportResult<unknown>(res);
      const error = res.ok ? null : `[${res.error.code}] ${res.error.message}`;
      setData({ cards: res.ok ? res.value : [], loading: false, error });
    });
    return () => {
      dead = true;
    };
  }, [props.client, query, tick, props.onReportResult]);
  return query === '' ? EMPTY : data;
}
function useSearchBatch(props: PageSlotProps, cards: readonly CardEntity[], reload: () => void) {
  const [sel, setSel] = useState<ReadonlySet<number>>(() => new Set());
  const [modal, setModal] = useState<Modal | null>(null);
  const [busy, setBusy] = useState(false);
  const selIds = lib.toNonEmptyIds(cards.filter((c) => sel.has(c.id)).map((c) => c.id));
  const all = cards.length > 0 && selIds?.length === cards.length;
  const run = async (kind: 'reset' | 'delete', ids: Ids) => {
    setBusy(true);
    const res =
      kind === 'reset'
        ? await props.client.invoke('reset-cards-progress', { ids })
        : await props.client.invoke('delete-cards', { ids });
    props.onReportResult<unknown>(res);
    if (res.ok) {
      setSel(new Set());
      reload();
      await props.onRefreshStats();
      const count = 'resetCount' in res.value ? res.value.resetCount : res.value.deletedCount;
      const verb = 'resetCount' in res.value ? 'Reset SRS progress for' : 'Deleted';
      props.onNotify('info', `${verb} ${String(count)} card(s).`);
    }
    setModal(null);
    setBusy(false);
  };
  const on = (op: Op) => () => {
    if (op === 'clear') setSel(new Set());
    else if (op === 'close') setModal(null);
    else if (op === 'all') setSel(all ? new Set() : new Set(cards.map((c) => c.id)));
    else if (op === 'ask' && selIds !== null) setModal({ ids: selIds });
    else if (op === 'reset' && selIds !== null) void run('reset', selIds);
    else if (op === 'delete' && modal !== null && 'ids' in modal) void run('delete', modal.ids);
  };
  const toggle = (id: number) => () => {
    setSel((p) => new Set(p.has(id) ? [...p].filter((x) => x !== id) : [...p, id]));
  };
  const open = (card: CardEntity, isDrill?: 1) => () => {
    if (isDrill === 1) props.onStartDrill?.(card.id);
    else setModal({ card });
  };
  const drill = props.onStartDrill !== undefined;
  return { sel, selIds, all, modal, busy, toggle, open, on, drill };
}
type Batch = ReturnType<typeof useSearchBatch>;
function SearchBar(p: Readonly<{ query: string; onSubmit: (q: string) => void }>): ReactElement {
  const [draft, setDraft] = useState(p.query);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const submit = (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    p.onSubmit(draft.trim());
  };
  const pick = (tok: string) => () => {
    if (tok !== 'tag:') {
      const next = toggleTok(draft, tok);
      setDraft(next);
      p.onSubmit(next);
      return;
    }
    const t = draft.trim();
    if (!t.endsWith('tag:')) setDraft(t === '' ? 'tag:' : `${t} tag:`);
    inputRef.current?.focus();
  };
  const parts = splitQ(draft).map((x) => x.toLowerCase());
  const pressed = (tok: string) => (tok === 'tag:' ? undefined : parts.includes(tok));
  return (
    <div className="search-bar-panel col-gap">
      <form className="row-gap" onSubmit={submit}>
        <input
          ref={inputRef}
          type="search"
          className="search-page-input"
          aria-label="Search cards query"
          placeholder="Search text or operators: is:due, type:glossary, tag:Finance"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
          }}
        />
        <button type="submit" className="btn-primary">
          Search
        </button>
      </form>
      <div className="search-chips row-gap" role="group" aria-label="Search filter helpers">
        {CHIPS.map((tok) => (
          <button key={tok} type="button" aria-pressed={pressed(tok)} onClick={pick(tok)}>
            {tok}
          </button>
        ))}
      </div>
    </div>
  );
}
function ResultsList(p: Readonly<{ query: string; data: Data; b: Batch }>) {
  const { cards, loading, error } = p.data;
  if (error !== null) return <p role="alert">{error}</p>;
  if (loading) return <p role="status">Searching cards...</p>;
  if (p.query === '')
    return <p data-testid="search-empty">Type a keyword or operator above to search.</p>;
  if (cards.length === 0)
    return <p data-testid="search-empty">{`No cards matched "${p.query}".`}</p>;
  return (
    <div className="search-results-list col-gap" data-testid="search-results-list">
      {cards.map((c) => (
        <article
          key={c.id}
          className="search-card col-gap"
          data-testid={`search-result-${String(c.id)}`}
        >
          <div className="row-between">
            <label className="row-gap">
              <input
                type="checkbox"
                aria-label={`Select ${c.expression}`}
                checked={p.b.sel.has(c.id)}
                onChange={p.b.toggle(c.id)}
              />
              <span className="tag-badge">{`${lib.CARD_KIND_LABELS[c.kind]} · ${lib.SRS_STATE_LABELS[c.state]}`}</span>
            </label>
            <span className="row-gap">
              <button type="button" aria-label={`Preview ${c.expression}`} onClick={p.b.open(c)}>
                Preview
              </button>
              {p.b.drill ? (
                <button type="button" aria-label={`Drill ${c.expression}`} onClick={p.b.open(c, 1)}>
                  Drill
                </button>
              ) : null}
            </span>
          </div>
          <h2 className="search-card-title">{c.expression}</h2>
          <p className="search-card-detail">{lib.summarizeCardSecondary(c)}</p>
          {c.kind === 'glossary' && c.tags.length > 0 ? (
            <div className="tag-list">
              {c.tags.map((t) => (
                <TaxonomyTagBadge key={taxonomyTagKey(t)} tag={t} />
              ))}
            </div>
          ) : null}
          <p className="search-card-meta">
            Enc: {c.encounterCount} · Use: {c.useCount} · Rev: {c.manualReviewCount}
          </p>
        </article>
      ))}
    </div>
  );
}
export function SearchResultsPage(props: PageSlotProps): ReactElement {
  const query = props.searchQuery.trim();
  const [tick, setTick] = useState(0);
  const bump = () => {
    setTick((n) => n + 1);
  };
  const submit = (next: string) => {
    props.onSearchSubmit(next);
    if (next === query) bump();
  };
  const data = useSearchData(props, query, tick);
  const b = useSearchBatch(props, data.cards, bump);
  return (
    <section className="search-page col-gap" aria-label="Search Results">
      <header className="search-header row-between">
        <h1>Search Results{query !== '' ? ` (${String(data.cards.length)})` : ''}</h1>
        {data.cards.length > 0 ? (
          <button type="button" onClick={b.on('all')}>
            {b.all ? 'Deselect All' : 'Select All'}
          </button>
        ) : null}
      </header>
      <SearchBar key={props.searchQuery} query={props.searchQuery} onSubmit={submit} />
      {b.selIds !== null ? (
        <div className="search-batch row-between" role="toolbar" aria-label="Search batch actions">
          <span>{b.selIds.length} selected</span>
          <div className="row-gap">
            {BATCH_BTNS.map(([label, cls, op]) => (
              <button key={op} type="button" className={cls} disabled={b.busy} onClick={b.on(op)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <ResultsList query={query} data={data} b={b} />
      {b.modal !== null && 'card' in b.modal ? (
        <CardPreviewModal
          client={props.client}
          card={b.modal.card}
          onClose={b.on('close')}
          onReportResult={props.onReportResult}
        />
      ) : null}
      {b.modal !== null && 'ids' in b.modal ? (
        <ConfirmDialog
          title={`Delete ${String(b.modal.ids.length)} card(s)?`}
          description={`Permanently delete ${String(b.modal.ids.length)} selected card(s)? This cannot be undone.`}
          confirmLabel="Delete"
          busy={b.busy}
          onConfirm={b.on('delete')}
          onCancel={b.on('close')}
        />
      ) : null}
    </section>
  );
}
