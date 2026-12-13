import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/v2-theme.css';
import { App } from './App';
import { renderSettingsModal } from './components/SettingsModal';
import { renderWorkspacePage } from './shell/workspaceRouter';

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('Root element #root was not found in document.');
}

createRoot(rootElement).render(
  <StrictMode>
    <App renderPage={renderWorkspacePage} renderSettings={renderSettingsModal} />
  </StrictMode>,
);
