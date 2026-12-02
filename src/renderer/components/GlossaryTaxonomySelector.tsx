import { useEffect, useId, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import type { TaxonomyTag } from '../../shared/contracts/cards';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import type { Result } from '../../shared/contracts/result';
import type { IpcClient } from '../boundary/ipc-client';
import { formatError } from '../new-cards/formHelpers';
import { TaxonomyTagBadge, taxonomyTagKey } from './TaxonomyTagBadge';

type TaxonomyCountItem = IpcChannelMap['get-taxonomy-counts']['res'][number];
type DisplayTag = Readonly<{ tag: TaxonomyTag; count?: number }>;
type ReportFn = <T>(result: Result<T>) => void;

type GlossaryTaxonomySelectorProps = Readonly<{
  client: IpcClient;
  selected: readonly TaxonomyTag[];
  onChange: (next: readonly TaxonomyTag[]) => void;
  onReportResult: ReportFn;
  disabled?: boolean;
}>;

function buildDisplayTags(
  items: readonly TaxonomyCountItem[],
  selected: readonly TaxonomyTag[],
): readonly DisplayTag[] {
  const seen = new Set<string>();
  const out: DisplayTag[] = [];
  for (const item of items) {
    const tag = { domain: item.domain, field: item.field };
    const key = taxonomyTagKey(tag);
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ tag, count: item.cardCount });
    }
  }
  for (const tag of selected) {
    const key = taxonomyTagKey(tag);
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ tag });
    }
  }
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
      } else {
        setError(formatError(res.error));
      }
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

function useTaxonomyCreator(
  client: IpcClient,
  selected: readonly TaxonomyTag[],
  onChange: (next: readonly TaxonomyTag[]) => void,
  onReportResult: ReportFn,
  counts: ReturnType<typeof useTaxonomyCounts>,
) {
  const [domain, setDomain] = useState('');
  const [field, setField] = useState('');
  const [creating, setCreating] = useState(false);

  const createTag = async (): Promise<void> => {
    if (creating) return;
    const d = domain.trim();
    const f = field.trim();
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

type InlineAdderProps = Readonly<{
  domains: readonly string[];
  domain: string;
  field: string;
  creating: boolean;
  locked: boolean;
  onDomain: (v: string) => void;
  onField: (v: string) => void;
  onAdd: () => void;
}>;

function InlineTagAdder(p: InlineAdderProps): ReactElement {
  const listId = useId();
  return (
    <div className="row-gap">
      <input
        aria-label="New taxonomy domain"
        placeholder="Domain"
        list={listId}
        value={p.domain}
        disabled={p.locked}
        onChange={(e) => {
          p.onDomain(e.target.value);
        }}
      />
      <datalist id={listId}>
        {p.domains.map((d) => (
          <option key={d} value={d} />
        ))}
      </datalist>
      <input
        aria-label="New taxonomy field"
        placeholder="Field"
        value={p.field}
        disabled={p.locked}
        onChange={(e) => {
          p.onField(e.target.value);
        }}
      />
      <button type="button" disabled={p.locked} onClick={p.onAdd}>
        {p.creating ? 'Adding...' : 'Add Tag'}
      </button>
    </div>
  );
}

export function GlossaryTaxonomySelector(props: GlossaryTaxonomySelectorProps): ReactElement {
  const { client, selected, onChange, onReportResult, disabled = false } = props;
  const counts = useTaxonomyCounts(client, selected, onReportResult);
  const creator = useTaxonomyCreator(client, selected, onChange, onReportResult, counts);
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
    <fieldset className="col-gap" aria-label="Taxonomy tags">
      <legend>Taxonomy tags (Domain / Field)</legend>
      {counts.loading ? <span role="status">Loading tags...</span> : null}
      {counts.error !== null ? (
        <div className="modal-alert" role="alert" data-testid="taxonomy-selector-error">
          {counts.error}
        </div>
      ) : null}
      {displayTags.length === 0 && !counts.loading ? (
        <p>No taxonomy tags yet. Add one below.</p>
      ) : (
        <div className="tag-list">
          {displayTags.map(({ tag, count }) => (
            <TaxonomyTagBadge
              key={taxonomyTagKey(tag)}
              tag={tag}
              {...(count !== undefined ? { count } : {})}
              active={selectedKeys.has(taxonomyTagKey(tag))}
              disabled={locked}
              onToggle={toggleTag}
            />
          ))}
        </div>
      )}
      <InlineTagAdder
        domains={domains}
        domain={creator.domain}
        field={creator.field}
        creating={creator.creating}
        locked={locked}
        onDomain={creator.setDomain}
        onField={creator.setField}
        onAdd={() => {
          void creator.createTag();
        }}
      />
    </fieldset>
  );
}
