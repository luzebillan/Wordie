import type { ReactElement } from 'react';
import { LibraryPage } from '../pages/LibraryPage';
import { NewCardsPage } from '../pages/NewCardsPage';
import { PracticePage } from '../pages/PracticePage';
import { RevisionPage } from '../pages/RevisionPage';
import { SearchResultsPage } from '../pages/SearchResultsPage';
import type { PageSlotProps } from './types';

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
  return <RevisionPage {...props} />;
}
