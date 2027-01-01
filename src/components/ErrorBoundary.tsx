"use client";

import React from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  title?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message = error instanceof Error ? error.message : 'Unexpected rendering error';
    return { hasError: true, message };
  }

  componentDidCatch(error: unknown) {
    console.error('[ErrorBoundary] Caught component error:', error);
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
    this.props.onReset?.();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="rounded-2xl border border-amber-200 bg-amber-50/90 p-5 text-amber-950 shadow-sm space-y-3"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="text-amber-600 shrink-0 mt-0.5" size={20} />
            <div className="space-y-1 min-w-0">
              <h3 className="text-sm font-bold text-amber-900">
                {this.props.title || 'Could not display this section cleanly'}
              </h3>
              <p className="text-xs text-amber-800 break-words">
                {this.state.message || 'Some malformed data was safely isolated.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={this.handleReset}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 transition-colors cursor-pointer"
          >
            <RotateCw size={13} />
            Retry Render
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
