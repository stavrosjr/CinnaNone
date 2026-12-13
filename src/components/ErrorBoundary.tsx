import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh bg-[#F7FAF7] flex items-center justify-center p-4 sm:p-6">
          <div className="max-w-md w-full bg-white rounded-[28px] p-6 border border-[#C0C9C2] shadow-sm space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-[#FFDAD6] text-[#410002] flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold text-[#191C1A]">
              Something went wrong
            </h1>
            <p className="text-sm text-[#404943] leading-relaxed">
              We hit an unexpected issue while syncing your data. Reloading usually resolves this.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] px-5 py-2.5 rounded-full bg-[#0D6E52] text-white text-sm font-medium hover:brightness-95 transition-all"
            >
              Reload CinnaNone
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
