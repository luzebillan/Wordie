import { Check } from 'lucide-react';
import type { ReactElement } from 'react';
import type { TaxonomyTag } from '../../shared/contracts/cards';

type TaxonomyTagBadgeProps = Readonly<{
  tag: TaxonomyTag;
  count?: number;
  active?: boolean;
  disabled?: boolean;
  onToggle?: (tag: TaxonomyTag) => void;
}>;

const BASE_PILL =
  'inline-flex items-center gap-1 px-2.5 rounded-full text-xs border transition-all shrink-0 max-w-full shadow-2xs';
const BTN_ACTIVE =
  'bg-purple-600 text-white border-purple-600 font-semibold shadow-xs monochrome:bg-gray-900 monochrome:border-gray-900 dark:monochrome:bg-gray-100 dark:monochrome:text-gray-900 dark:monochrome:border-gray-100';
const BTN_IDLE =
  'bg-white dark:bg-[#1f2028] text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 font-medium hover:border-purple-300 dark:hover:border-purple-700 hover:text-purple-700 dark:hover:text-purple-300';
const SPAN_ACTIVE =
  'bg-purple-100 dark:bg-purple-900/50 text-purple-800 dark:text-purple-200 border-purple-300/80 dark:border-purple-700/70 font-semibold';
const SPAN_IDLE =
  'bg-purple-50/80 dark:bg-purple-950/40 text-purple-800 dark:text-purple-200 border-purple-200/60 dark:border-purple-800/50 font-medium';

export const taxonomyTagKey = (tag: TaxonomyTag): string => `${tag.domain}\0${tag.field}`;

export function TaxonomyTagBadge(props: TaxonomyTagBadgeProps): ReactElement {
  const { tag, count, active = false, disabled = false, onToggle } = props;
  const baseLabel = `${tag.domain} / ${tag.field}`;
  const text = count !== undefined ? `${baseLabel} (${String(count)})` : baseLabel;

  if (onToggle !== undefined) {
    return (
      <button
        type="button"
        className={`${BASE_PILL} py-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${active ? BTN_ACTIVE : BTN_IDLE}`}
        aria-pressed={active}
        disabled={disabled}
        onClick={() => {
          onToggle(tag);
        }}
      >
        {active ? <Check className="w-3 h-3 shrink-0" aria-hidden="true" /> : null}
        {text}
      </button>
    );
  }
  return <span className={`${BASE_PILL} py-0.5 ${active ? SPAN_ACTIVE : SPAN_IDLE}`}>{text}</span>;
}
