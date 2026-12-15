import { Check, Plus, X } from 'lucide-react';
import { useState, type KeyboardEvent, type ReactElement } from 'react';
import type { TaxonomyTag } from '../../shared/contracts/cards';
import { CustomSelect } from './CustomSelect';
import { taxonomyTagKey } from './TaxonomyTagBadge';

const DOMAIN_TRIGGER_CLS =
  'inline-flex items-center justify-between gap-2 px-3 py-1.5 min-w-[160px] bg-white dark:bg-[#1f2028] border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-semibold text-gray-800 dark:text-gray-200 hover:border-purple-300 dark:hover:border-purple-700 focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 outline-none transition-all shadow-2xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const FIELD_CHIP_BASE =
  'inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const FIELD_CHIP_ACTIVE =
  'bg-purple-600 text-white shadow-xs ring-1 ring-purple-600 monochrome:bg-gray-900 monochrome:ring-gray-900 dark:monochrome:bg-gray-100 dark:monochrome:text-gray-900 dark:monochrome:ring-gray-100';
const FIELD_CHIP_IDLE =
  'bg-white dark:bg-[#1f2028] text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700 hover:border-purple-300 dark:hover:border-purple-700 hover:text-purple-600 dark:hover:text-purple-400';
const ADD_FIELD_BTN_CLS =
  'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium text-gray-500 dark:text-gray-400 hover:text-purple-600 dark:hover:text-purple-400 border border-dashed border-gray-300 dark:border-gray-700 hover:border-purple-400 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const INLINE_INPUT_CLS =
  'px-3 py-1.5 bg-white dark:bg-[#1f2028] border border-purple-500 rounded-xl text-xs text-gray-800 dark:text-gray-200 placeholder:text-gray-400 outline-none focus:ring-2 focus:ring-purple-500/20 disabled:opacity-50';

function QuickFieldAdder(
  p: Readonly<{
    activeDomain: string;
    locked: boolean;
    onAdd: (domain: string, field: string) => Promise<boolean>;
  }>,
): ReactElement {
  const [open, setOpen] = useState(false);
  const [fieldText, setFieldText] = useState('');

  const commit = (): void => {
    const trimmed = fieldText.trim();
    if (trimmed.length === 0) {
      setOpen(false);
      return;
    }
    void p.onAdd(p.activeDomain, trimmed).then((ok) => {
      if (ok) {
        setFieldText('');
        setOpen(false);
      }
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    } else if (e.key === 'Escape') {
      setOpen(false);
      setFieldText('');
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        className={ADD_FIELD_BTN_CLS}
        disabled={p.locked}
        title="Add new subfield to this category"
        onClick={() => {
          setOpen(true);
        }}
      >
        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Field</span>
      </button>
    );
  }
  return (
    <input
      type="text"
      autoFocus
      aria-label="New taxonomy field"
      placeholder="+ New field..."
      value={fieldText}
      disabled={p.locked}
      onChange={(e) => {
        setFieldText(e.target.value);
      }}
      onKeyDown={onKeyDown}
      onBlur={commit}
      className={`${INLINE_INPUT_CLS} w-36`}
    />
  );
}

export function DomainFieldsRow(
  p: Readonly<{
    domains: readonly string[];
    activeDomain: string;
    currentFields: readonly string[];
    selectedKeys: ReadonlySet<string>;
    locked: boolean;
    onSelectDomain: (domain: string) => void;
    onToggleTag: (tag: TaxonomyTag) => void;
    onAddField: (domain: string, field: string) => Promise<boolean>;
  }>,
): ReactElement {
  return (
    <div className="flex items-center gap-3 flex-wrap">
      <div className="flex items-center gap-2 shrink-0">
        <span className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
          Category:
        </span>
        <CustomSelect
          ariaLabel="Category"
          value={p.activeDomain}
          options={p.domains.map((d) => ({ value: d, label: d }))}
          disabled={p.locked}
          triggerClassName={DOMAIN_TRIGGER_CLS}
          onChange={p.onSelectDomain}
        />
      </div>
      <div className="flex items-center gap-1.5 flex-wrap flex-1 min-w-0">
        {p.currentFields.map((field) => {
          const tag: TaxonomyTag = { domain: p.activeDomain, field };
          const active = p.selectedKeys.has(taxonomyTagKey(tag));
          return (
            <button
              key={field}
              type="button"
              aria-pressed={active}
              disabled={p.locked}
              onClick={() => {
                p.onToggleTag(tag);
              }}
              className={`${FIELD_CHIP_BASE} ${active ? FIELD_CHIP_ACTIVE : FIELD_CHIP_IDLE}`}
            >
              {active ? <Check className="w-3 h-3 shrink-0" aria-hidden="true" /> : null}
              <span>{field}</span>
            </button>
          );
        })}
        <QuickFieldAdder activeDomain={p.activeDomain} locked={p.locked} onAdd={p.onAddField} />
      </div>
    </div>
  );
}

export function EmptyTaxonomyAdder(
  p: Readonly<{
    locked: boolean;
    onAdd: (domain: string, field: string) => Promise<boolean>;
  }>,
): ReactElement {
  const [domain, setDomain] = useState('');
  const [field, setField] = useState('');
  const handleAdd = (): void => {
    void p.onAdd(domain, field).then((ok) => {
      if (ok) {
        setDomain('');
        setField('');
      }
    });
  };
  const inputCls = `${INLINE_INPUT_CLS} flex-1 min-w-0 border-gray-200 dark:border-gray-700`;
  return (
    <div className="space-y-2">
      <p className="text-xs text-gray-400 dark:text-gray-500 italic m-0">
        No categories yet. Add a domain and field below.
      </p>
      <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
        <input
          className={inputCls}
          aria-label="New taxonomy domain"
          placeholder="Domain"
          value={domain}
          disabled={p.locked}
          onChange={(e) => {
            setDomain(e.target.value);
          }}
        />
        <input
          className={inputCls}
          aria-label="New taxonomy field"
          placeholder="Field"
          value={field}
          disabled={p.locked}
          onChange={(e) => {
            setField(e.target.value);
          }}
        />
        <button type="button" className={ADD_FIELD_BTN_CLS} disabled={p.locked} onClick={handleAdd}>
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Add Tag</span>
        </button>
      </div>
    </div>
  );
}

const ASSIGNED_EXISTING_CLS =
  'bg-purple-50 dark:bg-purple-950/40 text-purple-800 dark:text-purple-200 border-purple-200/70 dark:border-purple-800/60';
const ASSIGNED_NEW_CLS =
  'bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border-amber-300/80 dark:border-amber-700/70';
const REMOVE_EXISTING_CLS =
  'text-purple-500 hover:text-purple-800 dark:hover:text-purple-100 hover:bg-purple-200/60 dark:hover:bg-purple-800/60';
const REMOVE_NEW_CLS =
  'text-amber-600 hover:text-amber-900 dark:hover:text-amber-100 hover:bg-amber-200/60 dark:hover:bg-amber-800/60';

export function AssignedTagsRow(
  p: Readonly<{
    selected: readonly TaxonomyTag[];
    newTagKeys?: ReadonlySet<string>;
    locked: boolean;
    onRemove: (tag: TaxonomyTag) => void;
  }>,
): ReactElement {
  return (
    <div className="flex items-center gap-2 flex-wrap pt-3 border-t border-gray-200/70 dark:border-gray-800">
      <span className="text-xs font-bold text-gray-500 dark:text-gray-400 shrink-0">Assigned:</span>
      {p.selected.length > 0 ? (
        <div className="flex items-center gap-1.5 flex-wrap">
          {p.selected.map((tag) => {
            const key = taxonomyTagKey(tag);
            const isNew = p.newTagKeys?.has(key) === true;
            return (
              <span
                key={key}
                className={`inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-0.5 rounded-full text-xs font-medium border ${isNew ? ASSIGNED_NEW_CLS : ASSIGNED_EXISTING_CLS}`}
              >
                <span>
                  {tag.domain} / {tag.field}
                </span>
                {isNew ? (
                  <span
                    data-testid="new-tag-badge"
                    title="New tag — will be added to taxonomy when saved"
                    className="px-1.5 py-0.25 rounded-full text-[10px] font-bold uppercase tracking-wide bg-amber-200/80 dark:bg-amber-800/70 text-amber-900 dark:text-amber-100"
                  >
                    New
                  </span>
                ) : null}
                <button
                  type="button"
                  aria-label={`Remove ${tag.domain} / ${tag.field}`}
                  disabled={p.locked}
                  onClick={() => {
                    p.onRemove(tag);
                  }}
                  className={`p-0.5 rounded-full transition-colors cursor-pointer disabled:opacity-40 ${isNew ? REMOVE_NEW_CLS : REMOVE_EXISTING_CLS}`}
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                </button>
              </span>
            );
          })}
        </div>
      ) : (
        <span className="text-xs text-gray-400 dark:text-gray-500 italic">
          No categories assigned yet. Click any field chip above to assign.
        </span>
      )}
    </div>
  );
}
