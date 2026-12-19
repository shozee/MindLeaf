import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Link2, Unlink, X } from 'lucide-react';
import { isDoiUrl, MAX_NODE_URL_LENGTH, normalizeNodeLink } from '../utils/nodeLink';

interface NodeLinkDialogProps {
  open: boolean;
  nodeText: string;
  initialUrl?: string;
  onClose: () => void;
  onSave: (url: string | null) => void;
}

export const NodeLinkDialog: React.FC<NodeLinkDialogProps> = ({
  open,
  nodeText,
  initialUrl,
  onClose,
  onSave,
}) => {
  const [input, setInput] = useState(initialUrl ?? '');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setInput(initialUrl ?? '');
      setError(null);
      const raf = requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [open, initialUrl]);

  const trimmed = input.trim();
  const normalizedPreview = useMemo(
    () => (trimmed ? normalizeNodeLink(trimmed) : null),
    [trimmed]
  );

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed) {
      onSave(null);
      onClose();
      return;
    }
    const normalized = normalizeNodeLink(trimmed);
    if (!normalized) {
      setError('有効な URL（http:// または https://）か DOI（10.xxxx/...）を入力してください');
      return;
    }
    onSave(normalized);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label="ウェブリンク設定"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#19211E] p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Link2 className="h-4 w-4 shrink-0 text-[#1B6B54] dark:text-[#7AD7B6]" />
              <h3 className="font-display text-base font-bold text-[#17211D] dark:text-[#E6EEE9]">
                ウェブリンク・DOI を設定
              </h3>
            </div>
            <p className="mt-1 truncate text-xs text-[#5A6B63] dark:text-[#94A89E]">
              対象ノード: {nodeText}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#5A6B63] dark:text-[#94A89E] hover:bg-[#F2F6F3] dark:hover:bg-[#24322C]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4">
          <label
            htmlFor="node-link-input"
            className="mb-1.5 block text-xs font-semibold text-[#5A6B63] dark:text-[#94A89E]"
          >
            URL または DOI
          </label>
          <input
            id="node-link-input"
            ref={inputRef}
            type="text"
            value={input}
            maxLength={MAX_NODE_URL_LENGTH}
            onChange={(e) => {
              setInput(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder="https://example.com または 10.1038/s41586-020-2649-2"
            className="w-full rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-[#F7FAF8] dark:bg-[#111614] px-3.5 py-2.5 text-sm text-[#17211D] dark:text-[#E6EEE9] outline-none placeholder:text-[#8A9B93] focus:border-[#1B6B54] dark:focus:border-[#7AD7B6]"
          />
          <p className="mt-1.5 text-[11px] leading-relaxed text-[#5A6B63] dark:text-[#94A89E]">
            DOI（例: <code className="font-mono-code">10.xxxx/...</code> /{' '}
            <code className="font-mono-code">doi:10.xxxx/...</code>）は自動的に{' '}
            <code className="font-mono-code">https://doi.org/</code> へ変換されます。
          </p>
        </div>

        {normalizedPreview && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-[#F7FAF8] dark:bg-[#111614] px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium text-[#5A6B63] dark:text-[#94A89E]">
                {isDoiUrl(normalizedPreview) ? 'DOI リンク先' : 'リンク先'}
              </div>
              <div className="truncate font-mono-code text-xs text-[#1B6B54] dark:text-[#7AD7B6]">
                {normalizedPreview}
              </div>
            </div>
            <a
              href={normalizedPreview}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-[#1B6B54] dark:text-[#7AD7B6] hover:bg-[#EDF5F1] dark:hover:bg-[#24322C] whitespace-nowrap"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>開く</span>
            </a>
          </div>
        )}

        {error && (
          <p className="mt-2.5 text-xs font-medium text-[#B42318] dark:text-[#F9A8A1]">
            {error}
          </p>
        )}

        <div className="mt-5 flex items-center justify-between gap-2">
          {initialUrl ? (
            <button
              type="button"
              onClick={() => {
                onSave(null);
                onClose();
              }}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#B42318] dark:text-[#F9A8A1] hover:bg-[#FDECEC] dark:hover:bg-[#3B1A1A] whitespace-nowrap"
            >
              <Unlink className="h-3.5 w-3.5" />
              <span>リンク解除</span>
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] px-4 py-2 text-sm font-medium text-[#17211D] dark:text-[#E6EEE9] hover:bg-[#F7FAF8] dark:hover:bg-[#222E29] whitespace-nowrap"
            >
              キャンセル
            </button>
            <button
              type="submit"
              className="min-h-[42px] rounded-xl bg-[#1B6B54] dark:bg-[#7AD7B6] px-4 py-2 text-sm font-bold text-white dark:text-[#0B261E] hover:opacity-90 whitespace-nowrap"
            >
              保存
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
