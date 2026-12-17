import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/styles/sidepanel.css';
import { App } from './App';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Side panel root element (#root) was not found.');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
