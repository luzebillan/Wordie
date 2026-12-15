import { Settings2, Tag } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import type { TaxonomyTag } from '../../shared/contracts/cards';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import type { Result } from '../../shared/contracts/result';
import type { IpcClient } from '../boundary/ipc-client';
import { FORM_ALERT_CLS, FORM_SECTION_CLS, formatError } from '../new-cards/formHelpers';
import { AssignedTagsRow, DomainFieldsRow, EmptyTaxonomyAdder } from './GlossaryTaxonomyParts';
import { taxonomyTagKey } from './TaxonomyTagBadge';

type TaxonomyCountItem = IpcChannelMap['get-taxonomy-counts']['res'][number];
type ReportFn = <T>(result: Result<T>) => void;
type SelectorProps = Readonly<{
  client: IpcClient;
  selected: readonly TaxonomyTag[];
  onChange: (next: readonly TaxonomyTag[]) => void;
  onReportResult: ReportFn;
  onOpenSettings?: (() => void) | undefined;
  disabled?: boolean;
}>;
type CountsState = ReturnType<typeof useTaxonomyCounts>;

function groupDomains(
  items: readonly TaxonomyCountItem[],
  selected: readonly TaxonomyTag[],
): Readonly<{
  domains: readonly string[];
  fieldsByDomain: ReadonlyMap<string, readonly string[]>;
}> {
  const map = new Map<string, string[]>();
  const add = (domain: string, field: string): void => {
    const list = map.get(domain);
    if (list === undefined) {
      map.set(domain, [field]);
    } else if (!list.includes(field)) {
      list.push(field);
    }
  };
  for (const item of items) add(item.domain, item.field);
  for (const tag of selected) add(tag.domain, tag.field);
  return { domains: [...map.keys()], fieldsByDomain: map };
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

  const load = useCallback(
    (isCancelled: () => boolean): void => {
      setLoading(true);
      void client.invoke('get-taxonomy-counts').then((res) => {
        if (isCancelled()) return;
        onReportResult(res);
        setLoading(false);
        if (res.ok) {
          setItems(res.value);
          setError(null);
        } else {
          setError(formatError(res.error));
        }
      });
    },
    [client, onReportResult],
  );

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    load(() => cancelled || !mounted.current);
    const onUpdated = (): void => {
      load(() => cancelled || !mounted.current);
    };
    window.addEventListener('wordie:taxonomy-updated', onUpdated);
    return () => {
      cancelled = true;
      mounted.current = false;
      window.removeEventListener('wordie:taxonomy-updated', onUpdated);
    };
  }, [load]);

  useEffect(() => {
    setExtraTags((prev) => {
      const known = new Set([...items.map(taxonomyTagKey), ...prev.map(taxonomyTagKey)]);
      const added = selected.filter((t) => !known.has(taxonomyTagKey(t)));
      return added.length > 0 ? [...prev, ...added] : prev;
    });
  }, [items, selected]);

  return { items, setItems, extraTags, loading, error, setError, mounted };
}

function useTaxonomyAdder(props: SelectorProps, counts: CountsState) {
  const { client, selected, onChange, onReportResult } = props;
  const [creating, setCreating] = useState(false);

  const upsertTag = async (rawDomain: string, rawField: string): Promise<boolean> => {
    const [domain, field] = [rawDomain.trim(), rawField.trim()];
    if (creating) return false;
    if (domain.length === 0 || field.length === 0) {
      counts.setError('Both domain and field are required.');
      return false;
    }
    setCreating(true);
    counts.setError(null);
    const res = await client.invoke('upsert-taxonomy-field', { domain, field });
    if (!counts.mounted.current) return false;
    onReportResult(res);
    setCreating(false);
    if (!res.ok) {
      counts.setError(formatError(res.error));
      return false;
    }
    const created = res.value;
    const key = taxonomyTagKey(created);
    counts.setItems((prev) =>
      prev.some((i) => taxonomyTagKey(i) === key)
        ? prev
        : [...prev, { ...created, sortOrder: prev.length, cardCount: 0 }],
    );
    if (!selected.some((t) => taxonomyTagKey(t) === key)) onChange([...selected, created]);
    return true;
  };

  return { creating, upsertTag };
}

function SelectorHeader(p: Readonly<{ onOpenSettings?: (() => void) | undefined }>): ReactElement {
  return (
    <div className="flex items-center justify-between gap-2">
      <legend className="flex items-center gap-1.5 text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
        <Tag className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" aria-hidden="true" />
        <span>Categories & Tags</span>
      </legend>
      {p.onOpenSettings !== undefined ? (
        <button
          type="button"
          onClick={p.onOpenSettings}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-purple-600 hover:text-purple-700 dark:text-purple-400 dark:hover:text-purple-300 hover:underline transition-colors cursor-pointer shrink-0"
        >
          <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Manage in Settings</span>
        </button>
      ) : null}
    </div>
  );
}

function SelectorStatus({ counts }: Readonly<{ counts: CountsState }>): ReactElement {
  return (
    <>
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
    </>
  );
}

export function GlossaryTaxonomySelector(props: SelectorProps): ReactElement {
  const { client, selected, onChange, onReportResult, onOpenSettings, disabled = false } = props;
  const counts = useTaxonomyCounts(client, selected, onReportResult);
  const adder = useTaxonomyAdder(props, counts);
  const { domains, fieldsByDomain } = useMemo(
    () => groupDomains(counts.items, [...counts.extraTags, ...selected]),
    [counts.items, counts.extraTags, selected],
  );
  const [selectedDomain, setSelectedDomain] = useState('');
  const activeDomain = domains.includes(selectedDomain) ? selectedDomain : (domains[0] ?? '');
  const selectedKeys = useMemo(() => new Set(selected.map(taxonomyTagKey)), [selected]);
  const persistedKeys = useMemo(() => new Set(counts.items.map(taxonomyTagKey)), [counts.items]);
  const newTagKeys = useMemo(() => {
    if (counts.loading) return new Set<string>();
    return new Set(selected.map(taxonomyTagKey).filter((k) => !persistedKeys.has(k)));
  }, [counts.loading, persistedKeys, selected]);
  const currentFields = fieldsByDomain.get(activeDomain) ?? [];
  const locked = disabled || adder.creating;

  const toggleTag = (tag: TaxonomyTag): void => {
    const key = taxonomyTagKey(tag);
    onChange(
      selectedKeys.has(key)
        ? selected.filter((t) => taxonomyTagKey(t) !== key)
        : [...selected, { domain: tag.domain, field: tag.field }],
    );
  };

  return (
    <fieldset className="border-0 p-0 m-0 space-y-2" aria-label="Taxonomy tags">
      <SelectorHeader onOpenSettings={onOpenSettings} />
      <div className={FORM_SECTION_CLS}>
        <SelectorStatus counts={counts} />
        {domains.length > 0 ? (
          <DomainFieldsRow
            domains={domains}
            activeDomain={activeDomain}
            currentFields={currentFields}
            selectedKeys={selectedKeys}
            locked={locked}
            onSelectDomain={setSelectedDomain}
            onToggleTag={toggleTag}
            onAddField={adder.upsertTag}
          />
        ) : !counts.loading ? (
          <EmptyTaxonomyAdder locked={locked} onAdd={adder.upsertTag} />
        ) : null}
        <AssignedTagsRow
          selected={selected}
          newTagKeys={newTagKeys}
          locked={locked}
          onRemove={toggleTag}
        />
      </div>
    </fieldset>
  );
}
