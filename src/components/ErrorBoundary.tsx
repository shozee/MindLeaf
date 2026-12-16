import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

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
      message: error?.message || '予期しないエラーが発生しました。',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('MindLeaf ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex h-full w-full items-center justify-center bg-white dark:bg-[#111614] p-6">
        <div className="w-full max-w-md rounded-2xl border border-[#DCE6DF] dark:border-[#2A3832] bg-[#F7FAF8] dark:bg-[#19211E] p-6 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FDECEC] dark:bg-[#3B1A1A] text-[#B42318] dark:text-[#F9A8A1]">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h2 className="font-display text-lg font-bold text-[#17211D] dark:text-[#E6EEE9]">
            エラーが発生しました
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#5A6B63] dark:text-[#94A89E]">
            画面の表示中にエラーが発生しました。再読み込みして復旧してください。
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#1B6B54] dark:bg-[#7AD7B6] px-5 py-2.5 text-sm font-semibold text-white dark:text-[#0B261E] transition-opacity hover:opacity-90"
          >
            <RotateCcw className="h-4 w-4" />
            アプリを再読み込み
          </button>
        </div>
      </div>
    );
  }
}
