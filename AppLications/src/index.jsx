import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

// WebView2 ships the Chromium context menu (Reload, Save as, Print, Inspect).
// The app is a desktop shell, not a browser page — kill it everywhere so a
// right-click never breaks the illusion. Listener is capture-phase so it
// wins before any component handler can call stopPropagation.
window.addEventListener(
  'contextmenu',
  (event) => {
    event.preventDefault();
    event.stopPropagation();
  },
  { capture: true },
);

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
