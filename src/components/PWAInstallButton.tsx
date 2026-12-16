import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'full';
  onInstalled?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'compact',
  onInstalled,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleInstall = async () => {
    const ok = await install();
    if (ok && onInstalled) {
      onInstalled();
    }
  };

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={handleInstall}
        className={
          variant === 'full'
            ? 'inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#19211E] px-4 py-2.5 text-sm font-medium text-[#17211D] dark:text-[#E6EEE9] transition-colors hover:bg-[#F7FAF8] dark:hover:bg-[#222E29] whitespace-nowrap'
            : 'inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-3 py-1.5 text-xs font-semibold text-[#1B6B54] dark:text-[#7AD7B6] transition-colors hover:bg-[#F7FAF8] dark:hover:bg-[#24322C] whitespace-nowrap shrink-0'
        }
      >
        <Download className="h-4 w-4 shrink-0" />
        <span>アプリをインストール</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            variant === 'full'
              ? 'inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#19211E] px-4 py-2.5 text-sm font-medium text-[#17211D] dark:text-[#E6EEE9] transition-colors hover:bg-[#F7FAF8] dark:hover:bg-[#222E29] whitespace-nowrap'
              : 'inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-3 py-1.5 text-xs font-semibold text-[#1B6B54] dark:text-[#7AD7B6] transition-colors hover:bg-[#F7FAF8] dark:hover:bg-[#24322C] whitespace-nowrap shrink-0'
          }
        >
          <Share className="h-4 w-4 shrink-0" />
          <span>ホーム画面に追加</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#19211E] p-6 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-display text-base font-bold text-[#17211D] dark:text-[#E6EEE9]">
                  iPhone / iPad に追加
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="閉じる"
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-[#5A6B63] dark:text-[#94A89E] hover:bg-[#F7FAF8] dark:hover:bg-[#24322C]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-4 space-y-2.5 text-sm leading-relaxed text-[#5A6B63] dark:text-[#94A89E]">
                <li>1. Safari下部（または上部）の「共有」アイコンをタップします。</li>
                <li>2. メニューを下へスクロールし、「ホーム画面に追加」を選択します。</li>
                <li>3. 右上の「追加」をタップするとアプリとして起動できます。</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 min-h-[44px] w-full rounded-xl bg-[#1B6B54] dark:bg-[#7AD7B6] py-2.5 text-sm font-semibold text-white dark:text-[#0B261E] transition-opacity hover:opacity-90"
              >
                閉じる
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
