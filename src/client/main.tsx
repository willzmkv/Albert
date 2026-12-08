import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { initHostTheme } from './hostTheme';
import './styles/theme.css';

initHostTheme();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
