import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './index.css';
import ErrorBoundary from './components/ui/ErrorBoundary';
import { installErrorHandlers } from './lib/errorReport';
import { registerWorker } from './lib/push';

installErrorHandlers();
// shows employee notifications and opens the right page when one is tapped (public/sw.js)
void registerWorker();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <ErrorBoundary full>
        <App />
      </ErrorBoundary>
    </BrowserRouter>
  </React.StrictMode>
);
