import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let message = 'Something went wrong while loading your workspace.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
      if (parsed && typeof parsed.error === 'string') {
        if (/permission/i.test(parsed.error)) {
          message = 'You do not have permission to access this item. Please sign in again.';
        } else if (/quota/i.test(parsed.error)) {
          message = 'Cloud sync quota reached for today. Your local chats remain available.';
        } else {
          message = parsed.error;
        }
      }
    } catch {
      if (error.message && error.message.length < 180) {
        message = error.message;
      }
    }
    return { hasError: true, message };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled UI error:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-full w-full items-center justify-center bg-black px-4 py-10 text-[#f5f5f7]">
          <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#09090b] p-7 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-[#ef4444]/15 text-[#f87171]">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h1 className="mt-4 text-lg font-semibold text-white">Unable to continue</h1>
            <p className="mt-2 text-sm leading-relaxed text-[#9ca3af]">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl bg-[#4f8ef7] px-5 py-2.5 text-sm font-semibold text-black transition-colors hover:bg-[#659cf8]"
            >
              <RotateCcw className="h-4 w-4" />
              Reload NOVA
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
