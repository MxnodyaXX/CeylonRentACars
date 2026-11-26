import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Home, RotateCw } from 'lucide-react';
import { reportError } from '../../lib/errorReport';

/*
 * The crash screen. When a page breaks, this shows instead of a blank white screen, the problem is reported
 * (Admin → App errors) and the rest of the app — the sidebar, other pages — keeps working.
 * `resetKey` (the page address) clears it when the user goes to another page.
 */
export default class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string; full?: boolean }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) { return { error }; }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportError(error, 'crash', info.componentStack ? `Component stack:${info.componentStack}` : undefined);
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className={`flex items-center justify-center p-6 ${this.props.full ? 'min-h-screen bg-bg' : 'min-h-[60vh]'}`}>
        <div className="max-w-md w-full rounded-2xl border border-navy-100 bg-white p-6 text-center shadow-card">
          <div className="mx-auto mb-3 w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center"><AlertTriangle size={22} /></div>
          <h1 className="text-lg font-bold text-navy-900">Something went wrong on this page</h1>
          <p className="mt-1.5 text-sm text-navy-500">
            The problem has been reported to the admin. Nothing you saved before this was lost. Reload the page and try again.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => location.reload()} className="btn-primary inline-flex items-center gap-1.5"><RotateCw size={15} /> Reload</button>
            <button type="button" onClick={() => { location.href = '/'; }} className="btn-secondary inline-flex items-center gap-1.5"><Home size={15} /> Dashboard</button>
          </div>
          <details className="mt-4 text-left">
            <summary className="text-xs text-navy-400 cursor-pointer">Details for the admin</summary>
            <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-navy-50 p-2 text-[11px] text-navy-700 whitespace-pre-wrap">{this.state.error.message}</pre>
          </details>
        </div>
      </div>
    );
  }
}
