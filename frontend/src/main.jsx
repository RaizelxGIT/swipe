import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Router } from './router.jsx';
import { SessionProvider } from './session.jsx';
import { ToastProvider } from './toast.jsx';
import App from './App.jsx';
import './styles.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Router>
      <ToastProvider>
        <SessionProvider>
          <App />
        </SessionProvider>
      </ToastProvider>
    </Router>
  </StrictMode>
);

if ('serviceWorker' in navigator && import.meta.env?.PROD !== false) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
