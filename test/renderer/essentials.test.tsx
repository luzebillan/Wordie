import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EssentialsFeedback } from '../../src/renderer/practice/EssentialsFeedback';
import { essentialRanges, type Essentials } from '../../src/renderer/practice/essentialRanges';
import { PROMPT_RESPONSE_SCHEMAS } from '../../src/shared/contracts/prompts';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Issue = Essentials['issues'][number];
const tense: Issue = {
  category: 'Tense Control',
  original: 'leave',
  anchor: 'left',
  occurrence: 2,
  explanation: 'Past event.',
};
const reference: Issue = {
  category: 'Reference Chain / Articles',
  original: 'she',
  anchor: 'she',
  occurrence: 1,
  explanation: 'Either speaker could be the subject.',
};
const deletion: Issue = {
  category: 'Collocation',
  original: 'discussed about it',
  anchor: 'discussed it',
  occurrence: 1,
  explanation: 'Discuss takes a direct object.',
};
const correctedText = 'Jo left. Ana told Jo she left.\nThey discussed it.';
const result = { correctedText, issues: [tense, reference, deletion] };

it('accepts only supported categories and positive occurrence numbers', () => {
  const schema = PROMPT_RESPONSE_SCHEMAS['practice-essentials'];
  expect(schema.parse(result)).toEqual(result);
  for (const patch of [
    { category: 'Spelling' },
    { occurrence: 0 },
    { occurrence: 1.5 },
    { anchor: '' },
  ]) {
    expect(schema.safeParse({ correctedText, issues: [{ ...tense, ...patch }] }).success).toBe(
      false,
    );
  }
});

it('links repeated spans, unresolved references and deletions without changing copied text', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  expect(essentialRanges(result).notes[0]?.start).toBe(correctedText.lastIndexOf('left'));
  render(<EssentialsFeedback result={result} />);
  expect(screen.getByTestId('corrected-text').textContent).toBe(correctedText);
  const groups = document.querySelectorAll('details');
  expect(groups.length).toBe(3);
  for (const group of groups) {
    expect(group.open).toBe(true);
    group.open = false;
  }
  for (const label of ['A1', 'B1', 'C1']) {
    const mark = screen
      .getByTestId('corrected-text')
      .querySelector<HTMLButtonElement>('[data-label="' + label + '"]');
    if (!mark) throw new Error(label);
    fireEvent.click(mark);
    const note = document.getElementById(mark.getAttribute('aria-controls') ?? '');
    if (!note) throw new Error(label);
    expect(note.closest('details')?.open).toBe(true);
    expect(document.activeElement === note).toBe(true);
    fireEvent.click(note);
    expect(document.activeElement === mark).toBe(true);
  }
  fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
  await waitFor(() => {
    expect(writeText).toHaveBeenCalledWith(correctedText);
  });
});

it('renders overlaps once with both links and keeps unmatched explanations without a false link', () => {
  const overlap = { ...reference, anchor: 'she left' };
  render(
    <EssentialsFeedback
      result={{ correctedText, issues: [tense, overlap, { ...tense, occurrence: 3 }] }}
    />,
  );
  const prose = screen.getByTestId('corrected-text');
  expect(prose.textContent).toBe(correctedText);
  expect(prose.querySelectorAll('button')).toHaveLength(2);
  expect(document.querySelectorAll('details')).toHaveLength(2);
  expect(screen.getByText(/Could not locate/)).toBeTruthy();
  expect(screen.getByText('A2').closest('button')?.disabled).toBe(true);
});

it('shows the corrected text with no empty groups when edits are silent', () => {
  render(<EssentialsFeedback result={{ correctedText, issues: [] }} />);
  expect(screen.getByTestId('corrected-text').textContent).toBe(correctedText);
  expect(document.querySelector('details')).toBeNull();
});
