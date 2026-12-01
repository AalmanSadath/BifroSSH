import { useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import { getCurrentWindow } from '@tauri-apps/api/window';
import App from './App';
import DetachedTerminal from './components/DetachedTerminal';
import { detachedTabId } from './detach';
import ErrorBoundary from './components/ErrorBoundary';
import { useAppStore } from './store/appStore';
import './index.css';

document.addEventListener('contextmenu', (e) => e.preventDefault());

// Nothing else catches these: a throw in an event handler or a promise nobody
// awaited never reaches the error boundary, and until now went to a console
// the user cannot see. Kept with the rest so a bug report can include them.
window.addEventListener('error', (e) => {
  useAppStore.getState().recordError('uncaught', e.error instanceof Error ? e.error.message : e.message);
});
window.addEventListener('unhandledrejection', (e) => {
  const reason: unknown = e.reason;
  useAppStore.getState().recordError('unhandled promise', reason instanceof Error ? reason.message : String(reason));
});

// Every window loads this page. One opened for a single terminal tab says so
// in its label, and shows that tab rather than the app.
const detached = detachedTabId(getCurrentWindow().label);

/**
 * Shows the window once the first frame is on screen.
 *
 * Windows open hidden (tauri.conf.json, and window_detach for a tab's window),
 * because until the page paints the webview shows its own blank page, which
 * flashed white at every launch. The effect runs after React's first commit,
 * and the two frames after it are the first one painted with that content.
 * The backend shows the window anyway if this never runs.
 */
function ShowWindow() {
  useEffect(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        getCurrentWindow().show().catch(() => {
          // The backend's timeout shows it instead.
        });
      });
    });
  }, []);
  return null;
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <>
    <ErrorBoundary>
      {detached ? <DetachedTerminal tabId={detached} /> : <App />}
    </ErrorBoundary>
    {/* Outside the boundary, so a page that fails still shows its error. */}
    <ShowWindow />
  </>,
);
