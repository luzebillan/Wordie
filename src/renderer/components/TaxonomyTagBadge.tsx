import type { ReactElement } from 'react';
import type { TaxonomyTag } from '../../shared/contracts/cards';

type TaxonomyTagBadgeProps = Readonly<{
  tag: TaxonomyTag;
  count?: number;
  active?: boolean;
  disabled?: boolean;
  onToggle?: (tag: TaxonomyTag) => void;
}>;

export const taxonomyTagKey = (tag: TaxonomyTag): string => `${tag.domain}\0${tag.field}`;

export function TaxonomyTagBadge(props: TaxonomyTagBadgeProps): ReactElement {
  const { tag, count, active = false, disabled = false, onToggle } = props;
  const baseLabel = `${tag.domain} / ${tag.field}`;
  const text = count !== undefined ? `${baseLabel} (${String(count)})` : baseLabel;

  if (onToggle !== undefined) {
    return (
      <button
        type="button"
        className="tag-badge tag-badge-btn"
        aria-pressed={active}
        disabled={disabled}
        onClick={() => {
          onToggle(tag);
        }}
      >
        {text}
      </button>
    );
  }
  return <span className={active ? 'tag-badge tag-badge-active' : 'tag-badge'}>{text}</span>;
}
