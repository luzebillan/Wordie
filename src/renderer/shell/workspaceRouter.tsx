import type { ReactElement } from 'react';
import { LibraryPage } from '../pages/LibraryPage';
import { NewCardsPage } from '../pages/NewCardsPage';
import { PracticePage } from '../pages/PracticePage';
import type { DashboardView, PageSlotProps } from './types';

const WORKSPACE_TITLES: Readonly<Record<DashboardView, string>> = {
  'new-cards': 'New Cards',
  library: 'Library',
  'search-results': 'Search Results',
  revision: 'Revision',
  practice: 'Practice',
};

export function renderWorkspacePage(props: PageSlotProps): ReactElement {
  if (props.view === 'new-cards') {
    return <NewCardsPage {...props} />;
  }
  if (props.view === 'library') {
    return <LibraryPage {...props} />;
  }
  if (props.view === 'practice') {
    return <PracticePage {...props} />;
  }
  const title = WORKSPACE_TITLES[props.view];
  return (
    <section aria-label={title}>
      <h1>{title}</h1>
      {props.view === 'search-results' && props.searchQuery.length > 0 ? (
        <p data-testid="active-search-query">Query: {props.searchQuery}</p>
      ) : null}
      {props.stats !== null ? <p>Total cards: {props.stats.totalCards}</p> : null}
    </section>
  );
}
