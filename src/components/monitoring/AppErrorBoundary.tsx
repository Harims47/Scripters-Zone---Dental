import React from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';
import { API_BASE_URL } from '../../lib/api';

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorCode: string | null;
}

let lastReportedKey = '';
let lastReportedAt = 0;

export async function reportClientCrash(payload: {
  errorMessage: string;
  stackTrace?: string;
  componentStack?: string;
  severity?: 'CRITICAL' | 'WARNING';
}) {
  try {
    const key = `${payload.errorMessage}:${window.location.pathname}`;
    const now = Date.now();
    if (key === lastReportedKey && now - lastReportedAt < 10000) {
      return null;
    }
    lastReportedKey = key;
    lastReportedAt = now;

    const res = await fetch(`${API_BASE_URL}/api/monitoring/client-error`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        errorMessage: payload.errorMessage,
        stackTrace: payload.stackTrace,
        componentStack: payload.componentStack,
        path: `${window.location.pathname}${window.location.search}`,
        severity: payload.severity || 'CRITICAL',
      }),
    });
    if (res.ok) {
      const data = await res.json();
      return (data?.errorCode as string) || null;
    }
  } catch {
    // Do not throw inside global error reporter
  }
  return null;
}

export function installGlobalClientErrorHandlers() {
  if ((window as any).__dentalMonitorInstalled) return;
  (window as any).__dentalMonitorInstalled = true;

  window.addEventListener('error', (event) => {
    if (!event?.message) return;
    if (event.message.includes('ResizeObserver loop')) return;
    void reportClientCrash({
      errorMessage: event.message,
      stackTrace: event.error?.stack || `${event.filename}:${event.lineno}:${event.colno}`,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    // Ignore expected ApiError rejections already handled/logged by backend
    if (reason && reason.name === 'ApiError') return;
    const message =
      reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : 'Unhandled promise rejection';
    void reportClientCrash({
      errorMessage: message,
      stackTrace: reason instanceof Error ? reason.stack : undefined,
      severity: 'WARNING',
    });
  });
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '', errorCode: null };
  }

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected UI error',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    reportClientCrash({
      errorMessage: error?.message || 'React render crash',
      stackTrace: error?.stack,
      componentStack: info?.componentStack || undefined,
    }).then((code) => {
      if (code) {
        this.setState({ errorCode: code });
      }
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-lg p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-xl font-bold text-slate-900">Something went wrong</h2>
            <p className="text-sm text-slate-600">
              An unexpected display error occurred and was logged privately to your clinic server.
            </p>
            {this.state.errorCode && (
              <div className="inline-block px-3 py-1 rounded-full bg-slate-100 border border-slate-200 text-xs font-mono font-semibold text-slate-700">
                Reference: {this.state.errorCode}
              </div>
            )}
            <div className="pt-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold shadow-sm cursor-pointer"
              >
                <RotateCw className="w-4 h-4" />
                Reload Page
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
