// Dev-only harness for tools/layout-audit/audit.mjs: the real app plus a handle on the store, so a headless browser can
// seed fixture state and resize the viewport. Never shipped (built into .layout-audit/, which is git-ignored).
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from '../../src/client/App';
import { initHostTheme } from '../../src/client/hostTheme';
import { useAlbertStore } from '../../src/client/state/useAlbertStore';
import '../../src/client/styles/theme.css';

initHostTheme();
(window as unknown as { __albert: unknown }).__albert = { useAlbertStore };

ReactDOM.createRoot(document.getElementById('root')!).render(<App />);
