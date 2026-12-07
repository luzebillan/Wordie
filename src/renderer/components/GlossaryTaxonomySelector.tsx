import { Plus, Tag } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ChangeEvent, type ReactElement } from 'react';
import type { TaxonomyTag } from '../../shared/contracts/cards';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import type { Result } from '../../shared/contracts/result';
import type { IpcClient } from '../boundary/ipc-client';
import { FORM_ALERT_CLS, FORM_SECTION_CLS, formatError } from '../new-cards/formHelpers';
import { TaxonomyTagBadge, taxonomyTagKey } from './TaxonomyTagBadge';

type TaxonomyCountItem = IpcChannelMap['get-taxonomy-counts']['res'][number];
type DisplayTag = Readonly<{ tag: TaxonomyTag; count?: number }>;
type ReportFn = <T>(result: Result<T>) => void;
type SelectorProps = Readonly<{
  client: IpcClient;
  selected: readonly TaxonomyTag[];
  onChange: (next: readonly TaxonomyTag[]) => void;
  onReportResult: ReportFn;
  disabled?: boolean;
}>;
type CountsState = ReturnType<typeof useTaxonomyCounts>;
const INLINE_INPUT_CLS =
  'flex-1 min-w-0 px-3 py-1.5 bg-white dark:bg-[#1f2028] border border-gray-200 dark:border-gray-700 rounded-xl text-xs text-gray-800 dark:text-gray-200 placeholder:text-gray-400 focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 outline-none transition-all disabled:opacity-50';
const ADD_TAG_BTN_CLS =
  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-[#1f2028] text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800/70 hover:bg-purple-50 dark:hover:bg-purple-900/30 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0';

function buildDisplayTags(
  items: readonly TaxonomyCountItem[],
  selected: readonly TaxonomyTag[],
): readonly DisplayTag[] {
  const seen = new Set<string>();
  const out: DisplayTag[] = [];
  const push = (tag: TaxonomyTag, count?: number): void => {
    const key = taxonomyTagKey(tag);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(count !== undefined ? { tag, count } : { tag });
    }
  };
  for (const item of items) push({ domain: item.domain, field: item.field }, item.cardCount);
  for (const tag of selected) push(tag);
  return out;
}

function useTaxonomyCounts(
  client: IpcClient,
  selected: readonly TaxonomyTag[],
  onReportResult: ReportFn,
) {
  const [items, setItems] = useState<readonly TaxonomyCountItem[]>([]);
  const [extraTags, setExtraTags] = useState<readonly TaxonomyTag[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    setLoading(true);
    void client.invoke('get-taxonomy-counts').then((res) => {
      if (cancelled) return;
      onReportResult(res);
      setLoading(false);
      if (res.ok) {
        setItems(res.value);
        setError(null);
      } else setError(formatError(res.error));
    });
    return () => {
      cancelled = true;
      mounted.current = false;
    };
  }, [client, onReportResult]);
  useEffect(() => {
    setExtraTags((prev) => {
      const known = new Set([...items.map(taxonomyTagKey), ...prev.map(taxonomyTagKey)]);
      const added = selected.filter((t) => !known.has(taxonomyTagKey(t)));
      return added.length > 0 ? [...prev, ...added] : prev;
    });
  }, [items, selected]);
  return { items, setItems, extraTags, loading, error, setError, mounted };
}

function useTaxonomyCreator(props: SelectorProps, counts: CountsState) {
  const { client, selected, onChange, onReportResult } = props;
  const [domain, setDomain] = useState('');
  const [field, setField] = useState('');
  const [creating, setCreating] = useState(false);
  const createTag = async (): Promise<void> => {
    const [d, f] = [domain.trim(), field.trim()];
    if (creating) return;
    if (d.length === 0 || f.length === 0) {
      counts.setError('Both domain and field are required.');
      return;
    }
    setCreating(true);
    counts.setError(null);
    const res = await client.invoke('upsert-taxonomy-field', { domain: d, field: f });
    if (!counts.mounted.current) return;
    onReportResult(res);
    setCreating(false);
    if (!res.ok) {
      counts.setError(formatError(res.error));
      return;
    }
    const created = res.value;
    const key = taxonomyTagKey(created);
    counts.setItems((prev) =>
      prev.some((i) => taxonomyTagKey(i) === key)
        ? prev
        : [...prev, { ...created, sortOrder: prev.length, cardCount: 0 }],
    );
    if (!selected.some((t) => taxonomyTagKey(t) === key)) onChange([...selected, created]);
    setDomain('');
    setField('');
  };
  return { domain, field, creating, setDomain, setField, createTag };
}

function InlineTagAdder(
  p: Readonly<{
    domains: readonly string[];
    creator: ReturnType<typeof useTaxonomyCreator>;
    locked: boolean;
  }>,
): ReactElement {
  const listId = useId();
  const bind = (fn: (v: string) => void) => (e: ChangeEvent<HTMLInputElement>) => {
    fn(e.target.value);
  };
  return (
    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 pt-3 border-t border-gray-200/70 dark:border-gray-800">
      <input
        className={INLINE_INPUT_CLS}
        aria-label="New taxonomy domain"
        placeholder="Domain"
        list={listId}
        value={p.creator.domain}
        disabled={p.locked}
        onChange={bind(p.creator.setDomain)}
      />
      <datalist id={listId}>
        {p.domains.map((d) => (
          <option key={d} value={d} />
        ))}
      </datalist>
      <input
        className={INLINE_INPUT_CLS}
        aria-label="New taxonomy field"
        placeholder="Field"
        value={p.creator.field}
        disabled={p.locked}
        onChange={bind(p.creator.setField)}
      />
      <button
        type="button"
        className={ADD_TAG_BTN_CLS}
        disabled={p.locked}
        onClick={() => {
          void p.creator.createTag();
        }}
      >
        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
        {p.creator.creating ? 'Adding...' : 'Add Tag'}
      </button>
    </div>
  );
}

function TagChipsGrid(
  p: Readonly<{
    tags: readonly DisplayTag[];
    loading: boolean;
    selectedKeys: ReadonlySet<string>;
    locked: boolean;
    onToggle: (tag: TaxonomyTag) => void;
  }>,
): ReactElement {
  if (p.tags.length === 0 && !p.loading)
    return (
      <p className="text-xs text-gray-400 dark:text-gray-500 italic">
        No taxonomy tags yet. Add one below.
      </p>
    );
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {p.tags.map(({ tag, count }) => (
        <TaxonomyTagBadge
          key={taxonomyTagKey(tag)}
          tag={tag}
          {...(count !== undefined ? { count } : {})}
          active={p.selectedKeys.has(taxonomyTagKey(tag))}
          disabled={p.locked}
          onToggle={p.onToggle}
        />
      ))}
    </div>
  );
}

export function GlossaryTaxonomySelector(props: SelectorProps): ReactElement {
  const { client, selected, onChange, onReportResult, disabled = false } = props;
  const counts = useTaxonomyCounts(client, selected, onReportResult);
  const creator = useTaxonomyCreator(props, counts);
  const selectedKeys = new Set(selected.map(taxonomyTagKey));
  const displayTags = buildDisplayTags(counts.items, [...counts.extraTags, ...selected]);
  const domains = [...new Set(counts.items.map((i) => i.domain))];
  const locked = disabled || creator.creating;
  const toggleTag = (tag: TaxonomyTag): void => {
    const key = taxonomyTagKey(tag);
    if (selectedKeys.has(key)) onChange(selected.filter((t) => taxonomyTagKey(t) !== key));
    else onChange([...selected, { domain: tag.domain, field: tag.field }]);
  };
  return (
    <fieldset className="border-0 p-0 m-0 space-y-2" aria-label="Taxonomy tags">
      <legend className="flex items-center gap-1.5 text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
        <Tag className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" aria-hidden="true" />
        Taxonomy tags (Domain / Field)
      </legend>
      <div className={FORM_SECTION_CLS}>
        {counts.loading ? (
          <span className="text-xs text-gray-400 dark:text-gray-500" role="status">
            Loading tags...
          </span>
        ) : null}
        {counts.error !== null ? (
          <div className={FORM_ALERT_CLS} role="alert" data-testid="taxonomy-selector-error">
            {counts.error}
          </div>
        ) : null}
        <TagChipsGrid
          tags={displayTags}
          loading={counts.loading}
          selectedKeys={selectedKeys}
          locked={locked}
          onToggle={toggleTag}
        />
        <InlineTagAdder domains={domains} creator={creator} locked={locked} />
      </div>
    </fieldset>
  );
}
