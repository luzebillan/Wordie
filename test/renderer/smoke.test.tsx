import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

function SmokeBadge({ label }: { readonly label: string }): React.JSX.Element {
  return <div role="status">{label}</div>;
}

afterEach(() => {
  cleanup();
});

describe('renderer test harness (happy-dom + @testing-library/react)', () => {
  it('provides happy-dom window and document globals', () => {
    expect(typeof window).toBe('object');
    expect(typeof document).toBe('object');
    expect(window.document).toBe(document);
  });

  it('renders a React 19 component and cleans up mounted DOM nodes', () => {
    render(<SmokeBadge label="Wordie v3 ready" />);
    expect(screen.getByRole('status').textContent).toBe('Wordie v3 ready');

    cleanup();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
