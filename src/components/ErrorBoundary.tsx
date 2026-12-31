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
    let readable = 'Something went wrong. Please reload the page.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
      if (parsed?.error) {
        readable = `Database error (${parsed.operationType || 'operation'}): ${parsed.error}`;
      }
    } catch {
      if (error.message && error.message.length < 240) {
        readable = error.message;
      }
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Hash3 Media ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F0F2F5] flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl border border-[#E4E6EB] p-6 text-center space-y-4 shadow-sm">
            <h1 className="text-lg font-bold text-[#0B1B3F]">Unable to display this view</h1>
            <p className="text-sm text-[#65676B]">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[42px] px-5 rounded-xl bg-[#1877F2] text-white text-sm font-semibold"
            >
              Reload Hash3 Media
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
