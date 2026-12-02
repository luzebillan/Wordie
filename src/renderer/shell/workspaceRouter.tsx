import type { ReactElement } from 'react';
import { LibraryPage } from '../pages/LibraryPage';
import { NewCardsPage } from '../pages/NewCardsPage';
import { PracticePage } from '../pages/PracticePage';
import { SearchResultsPage } from '../pages/SearchResultsPage';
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
  if (props.view === 'search-results') {
    return <SearchResultsPage {...props} />;
  }
  const title = WORKSPACE_TITLES[props.view];
  return (
    <section aria-label={title}>
      <h1>{title}</h1>
      {props.stats !== null ? <p>Total cards: {props.stats.totalCards}</p> : null}
    </section>
  );
}
