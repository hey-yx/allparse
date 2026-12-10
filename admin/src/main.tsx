import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ToastProvider, ZenProvider } from '@umami/react-zen';
import '@fontsource-variable/inter';
import '@umami/react-zen/styles.full.css';
import './styles.css';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ZenProvider>
      <ToastProvider>
        <App />
      </ToastProvider>
    </ZenProvider>
  </StrictMode>,
);
