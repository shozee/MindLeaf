import React from 'react';
import { ClipboardPaste, Copy, Link2, Trash2 } from 'lucide-react';

interface NodeActionDockProps {
  canAddSibling: boolean;
  canAddChild: boolean;
  canDelete: boolean;
  hasLink: boolean;
  hasClipboard: boolean;
  keyboardInset: number;
  onCopyNode: () => void;
  onPasteNode: () => void;
  onEditLink: () => void;
  onAddSibling: () => void;
  onAddChild: () => void;
  onDelete: () => void;
}

const SiblingIcon: React.FC = () => (
  <svg
    width="26"
    height="26"
    viewBox="0 0 28 28"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    {/* Branch splitting up & down from left into two vertically aligned nodes */}
    <path
      d="M2.5 14 H7.5 C9.2 14 9.5 12.6 9.5 10.8 V9 C9.5 7.9 10.3 7.5 11.4 7.5 H13"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M7.5 14 C9.2 14 9.5 15.4 9.5 17.2 V19 C9.5 20.1 10.3 20.5 11.4 20.5 H13"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* Top filled node (current selected node) */}
    <rect x="13" y="4" width="12.5" height="7" rx="3" fill="currentColor" />
    {/* Bottom outlined node with centered plus (new sibling node) */}
    <rect
      x="13"
      y="16.5"
      width="12.5"
      height="8"
      rx="3"
      stroke="currentColor"
      strokeWidth="1.9"
    />
    <path
      d="M19.25 18.6 V22.4 M17.35 20.5 H21.15"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
);

const ChildIcon: React.FC = () => (
  <svg
    width="26"
    height="26"
    viewBox="0 0 28 28"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    {/* Top-left filled parent node */}
    <rect x="3" y="4.5" width="12.5" height="7" rx="3" fill="currentColor" />
    {/* Smooth curved L-branch from parent down and right to indented child */}
    <path
      d="M7.8 11.5 V17.2 C7.8 19.3 9.2 20.5 11.3 20.5 H13"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* Bottom-right outlined node with centered plus (new child node) */}
    <rect
      x="13"
      y="16.5"
      width="12.5"
      height="8"
      rx="3"
      stroke="currentColor"
      strokeWidth="1.9"
    />
    <path
      d="M19.25 18.6 V22.4 M17.35 20.5 H21.15"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
);

export const NodeActionDock: React.FC<NodeActionDockProps> = ({
  canAddSibling,
  canAddChild,
  canDelete,
  hasLink,
  hasClipboard,
  keyboardInset,
  onCopyNode,
  onPasteNode,
  onEditLink,
  onAddSibling,
  onAddChild,
  onDelete,
}) => {
  // Prevent button press from blurring the active inline input before executing node actions
  const keepFocusOnPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
  };

  const bottomOffset = `calc(${keyboardInset}px + max(env(safe-area-inset-bottom), 18px))`;

  return (
    <>
      {/* Bottom-left clipboard actions: Copy & Paste (works across maps) */}
      <div
        className="fixed left-4 z-30 flex items-center gap-2 transition-[bottom] duration-150 ease-out sm:gap-2.5"
        style={{ bottom: bottomOffset }}
        role="toolbar"
        aria-label="コピー・貼り付け"
      >
        <button
          type="button"
          onPointerDown={keepFocusOnPointerDown}
          onClick={onCopyNode}
          aria-label="ノードをコピー"
          title="コピー (Ctrl+C)"
          className="flex h-[48px] w-[48px] sm:h-[52px] sm:w-[52px] items-center justify-center rounded-[15px] sm:rounded-[16px] border border-[#DCE6DF] dark:border-[#2A3832] bg-white/95 dark:bg-[#1E2824]/95 text-[#17211D] dark:text-[#E6EEE9] shadow-[0_6px_20px_rgba(23,33,29,0.10)] dark:shadow-[0_6px_20px_rgba(0,0,0,0.38)] backdrop-blur-md transition-transform duration-150 active:scale-95 hover:bg-[#F7FAF8] dark:hover:bg-[#25322D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C96A3B]"
        >
          <Copy className="h-[20px] w-[20px] sm:h-[21px] sm:w-[21px]" strokeWidth={2} />
        </button>

        <button
          type="button"
          disabled={!canAddChild}
          onPointerDown={keepFocusOnPointerDown}
          onClick={onPasteNode}
          aria-label="ノードを貼り付け"
          title="子ノードとして貼り付け (Ctrl+V)"
          className={`flex h-[48px] w-[48px] sm:h-[52px] sm:w-[52px] items-center justify-center rounded-[15px] sm:rounded-[16px] border shadow-[0_6px_20px_rgba(23,33,29,0.10)] dark:shadow-[0_6px_20px_rgba(0,0,0,0.38)] backdrop-blur-md transition-transform duration-150 active:scale-95 disabled:opacity-35 disabled:shadow-none disabled:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C96A3B] ${
            hasClipboard
              ? 'border-[#1B6B54]/45 dark:border-[#7AD7B6]/50 bg-[#EDF6F2]/95 dark:bg-[#1A352C]/95 text-[#1B6B54] dark:text-[#7AD7B6]'
              : 'border-[#DCE6DF] dark:border-[#2A3832] bg-white/95 dark:bg-[#1E2824]/95 text-[#17211D] dark:text-[#E6EEE9] hover:bg-[#F7FAF8] dark:hover:bg-[#25322D]'
          }`}
        >
          <ClipboardPaste className="h-[20px] w-[20px] sm:h-[21px] sm:w-[21px]" strokeWidth={2} />
        </button>
      </div>

      {/* Bottom-right core node actions */}
      <div
        className="fixed right-4 z-30 flex items-center gap-2 transition-[bottom] duration-150 ease-out sm:gap-2.5"
        style={{ bottom: bottomOffset }}
        role="toolbar"
        aria-label="ノード操作"
      >
        {/* ウェブリンク・DOI 設定 */}
        <button
          type="button"
          onPointerDown={keepFocusOnPointerDown}
          onClick={onEditLink}
          aria-label={hasLink ? 'リンクを編集' : 'リンクを追加'}
          title={hasLink ? 'リンクを編集 (Ctrl+K)' : 'URL・DOIリンクを追加 (Ctrl+K)'}
          className={`flex h-[48px] w-[48px] sm:h-[52px] sm:w-[52px] items-center justify-center rounded-[15px] sm:rounded-[16px] border shadow-[0_6px_20px_rgba(23,33,29,0.10)] dark:shadow-[0_6px_20px_rgba(0,0,0,0.38)] backdrop-blur-md transition-transform duration-150 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C96A3B] ${
            hasLink
              ? 'border-[#1B6B54]/45 dark:border-[#7AD7B6]/50 bg-[#EDF6F2]/95 dark:bg-[#1A352C]/95 text-[#1B6B54] dark:text-[#7AD7B6]'
              : 'border-[#DCE6DF] dark:border-[#2A3832] bg-white/95 dark:bg-[#1E2824]/95 text-[#17211D] dark:text-[#E6EEE9] hover:bg-[#F7FAF8] dark:hover:bg-[#25322D]'
          }`}
        >
          <Link2 className="h-[20px] w-[20px] sm:h-[22px] sm:w-[22px]" strokeWidth={2} />
        </button>

        {/* 同階層ノード作成 */}
        <button
          type="button"
          disabled={!canAddSibling}
          onPointerDown={keepFocusOnPointerDown}
          onClick={onAddSibling}
          aria-label="同階層ノードを追加"
          title="同階層ノードを追加"
          className="flex h-[48px] w-[48px] sm:h-[52px] sm:w-[52px] items-center justify-center rounded-[15px] sm:rounded-[16px] border border-[#DCE6DF] dark:border-[#2A3832] bg-white/95 dark:bg-[#1E2824]/95 text-[#1B6B54] dark:text-[#7AD7B6] shadow-[0_6px_20px_rgba(23,33,29,0.10)] dark:shadow-[0_6px_20px_rgba(0,0,0,0.38)] backdrop-blur-md transition-transform duration-150 active:scale-95 disabled:opacity-35 disabled:shadow-none disabled:active:scale-100 hover:bg-[#F7FAF8] dark:hover:bg-[#25322D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C96A3B]"
        >
          <SiblingIcon />
        </button>

        {/* 子ノード作成 */}
        <button
          type="button"
          disabled={!canAddChild}
          onPointerDown={keepFocusOnPointerDown}
          onClick={onAddChild}
          aria-label="子ノードを追加"
          title="子ノードを追加"
          className="flex h-[48px] w-[48px] sm:h-[52px] sm:w-[52px] items-center justify-center rounded-[15px] sm:rounded-[16px] bg-[#1B6B54] dark:bg-[#7AD7B6] text-white dark:text-[#0B261E] shadow-[0_8px_22px_rgba(27,107,84,0.28)] dark:shadow-[0_8px_22px_rgba(0,0,0,0.45)] transition-transform duration-150 active:scale-95 disabled:opacity-35 disabled:shadow-none disabled:active:scale-100 hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C96A3B]"
        >
          <ChildIcon />
        </button>

        {/* ノード消去 */}
        <button
          type="button"
          disabled={!canDelete}
          onPointerDown={keepFocusOnPointerDown}
          onClick={onDelete}
          aria-label="ノードを削除"
          title="ノードを削除"
          className="flex h-[48px] w-[48px] sm:h-[52px] sm:w-[52px] items-center justify-center rounded-[15px] sm:rounded-[16px] border border-[#F5C7C4] dark:border-[#5D2A2A] bg-[#FDECEC]/95 dark:bg-[#3B1A1A]/95 text-[#B42318] dark:text-[#F9A8A1] shadow-[0_6px_20px_rgba(180,35,24,0.12)] dark:shadow-[0_6px_20px_rgba(0,0,0,0.38)] backdrop-blur-md transition-transform duration-150 active:scale-95 disabled:opacity-30 disabled:shadow-none disabled:active:scale-100 hover:brightness-97 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C96A3B]"
        >
          <Trash2 className="h-[20px] w-[20px] sm:h-[22px] sm:w-[22px]" strokeWidth={2} />
        </button>
      </div>
    </>
  );
};
