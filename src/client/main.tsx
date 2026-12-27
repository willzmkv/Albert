import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { initHostTheme } from './hostTheme';
import { initTooltips } from './tooltips';
import './styles/theme.css';

initHostTheme();
initTooltips();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
