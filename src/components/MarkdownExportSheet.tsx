import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  FileCode2,
  FileUp,
  Share2,
  Upload,
  X,
} from 'lucide-react';
import type { MindNode } from '../types/mindmap';
import { exportMindMapToMarkdown, toSafeMarkdownFilename } from '../utils/markdownExport';
import { parseMarkdownToMindMap } from '../utils/markdownImport';
import { exportMindMapToOpml, toSafeOpmlFilename } from '../utils/opmlExport';
import {
  isLikelyOpml,
  parseOpmlToMindMap,
  type UnifiedImportResult,
} from '../utils/opmlImport';
import type { IncomingSharePayload } from '../hooks/useIncomingShare';
import { stripMapFileExtension } from '../services/localStorageRepository';

export type MarkdownSheetTab = 'export' | 'import';
type ExportFormatOption = 'HEADINGS_AND_BULLETS' | 'BULLETS_ONLY' | 'OPML';

interface MarkdownExportSheetProps {
  open: boolean;
  initialTab?: MarkdownSheetTab;
  importOnly?: boolean;
  incomingShare?: IncomingSharePayload | null;
  title: string;
  customFileName?: string;
  nodes: MindNode[];
  rootNodeId: string;
  onClose: () => void;
  onConsumeIncomingShare?: () => void;
  onImportAsNewMap: (nodes: MindNode[]) => Promise<void>;
  onImportReplaceCurrent: (nodes: MindNode[]) => void;
  onNotify: (message: string) => void;
}

export const MarkdownExportSheet: React.FC<MarkdownExportSheetProps> = ({
  open,
  initialTab = 'export',
  importOnly = false,
  incomingShare = null,
  title,
  customFileName,
  nodes,
  rootNodeId,
  onClose,
  onConsumeIncomingShare,
  onImportAsNewMap,
  onImportReplaceCurrent,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<MarkdownSheetTab>(importOnly ? 'import' : initialTab);
  const [exportFormat, setExportFormat] = useState<ExportFormatOption>('HEADINGS_AND_BULLETS');
  const [copied, setCopied] = useState(false);

  // Import state (supports both OPML and Markdown seamlessly)
  const [importText, setImportText] = useState('');
  const [importFilename, setImportFilename] = useState<string | undefined>(undefined);
  const [importTarget, setImportTarget] = useState<'new' | 'replace'>('new');
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [importing, setImporting] = useState(false);
  const [sharedBanner, setSharedBanner] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(importOnly ? 'import' : initialTab);
      if (importOnly) {
        setImportTarget('new');
      }
    }
  }, [open, initialTab, importOnly]);

  // Populate import editor automatically when receiving shared OPML/Markdown from Android
  useEffect(() => {
    if (open && incomingShare && incomingShare.content.trim()) {
      setActiveTab('import');
      setImportText(incomingShare.content);
      setImportFilename(incomingShare.filename || incomingShare.title);
      setImportTarget('new');
      setSharedBanner(true);
      onConsumeIncomingShare?.();
    }
  }, [open, incomingShare, onConsumeIncomingShare]);

  const isOpmlExport = exportFormat === 'OPML';

  const filename = useMemo(() => {
    const baseName = customFileName ? stripMapFileExtension(customFileName) || title : title;
    return isOpmlExport ? toSafeOpmlFilename(baseName) : toSafeMarkdownFilename(baseName);
  }, [customFileName, isOpmlExport, title]);

  const exportContent = useMemo(() => {
    if (exportFormat === 'OPML') {
      return exportMindMapToOpml(nodes, rootNodeId, title);
    }
    return exportMindMapToMarkdown(nodes, rootNodeId, exportFormat);
  }, [exportFormat, nodes, rootNodeId, title]);

  const canWebShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const parsedPreview: UnifiedImportResult | null = useMemo(() => {
    if (!importText.trim()) return null;
    if (isLikelyOpml(importText, importFilename)) {
      const opmlResult = parseOpmlToMindMap(importText, importFilename);
      if (opmlResult) return opmlResult;
    }
    const mdResult = parseMarkdownToMindMap(importText, importFilename);
    return {
      ...mdResult,
      format: 'MARKDOWN',
    };
  }, [importText, importFilename]);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(exportContent);
      setCopied(true);
      onNotify(
        isOpmlExport
          ? 'OPMLをクリップボードにコピーしました'
          : 'Markdownをクリップボードにコピーしました'
      );
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('クリップボードへのコピーに失敗しました');
    }
  };

  const handleDownload = () => {
    const mime = isOpmlExport
      ? 'text/x-opml;charset=utf-8'
      : 'text/markdown;charset=utf-8';
    const blob = new Blob([exportContent], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onNotify(`${filename} を保存しました`);
  };

  const handleNativeShare = async () => {
    if (!canWebShare) return;
    try {
      const mime = isOpmlExport ? 'text/x-opml' : 'text/markdown';
      const file = new File([exportContent], filename, { type: mime });
      if (
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] })
      ) {
        await navigator.share({
          title,
          files: [file],
        });
      } else {
        await navigator.share({
          title,
          text: exportContent,
        });
      }
      onNotify(`${isOpmlExport ? 'OPML' : 'Markdown'}を共有しました`);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      onNotify('共有に失敗しました。ファイル保存またはコピーをお試しください。');
    }
  };

  const loadFile = async (file: File) => {
    try {
      const content = await file.text();
      setImportText(content);
      setImportFilename(file.name);
      setSharedBanner(false);
    } catch {
      onNotify('ファイルの読み込みに失敗しました');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void loadFile(file);
    }
    e.target.value = '';
  };

  const handleDropFile = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void loadFile(file);
    }
  };

  const handleExecuteImport = async () => {
    if (!parsedPreview) return;
    setImporting(true);
    const formatLabel = parsedPreview.format === 'OPML' ? 'OPML' : 'Markdown';
    try {
      if (importTarget === 'new') {
        await onImportAsNewMap(parsedPreview.nodes);
        onNotify(
          parsedPreview.truncated
            ? `${formatLabel}から「${parsedPreview.title}」を作成しました（上限300ノードまで読込）`
            : `${formatLabel}から「${parsedPreview.title}」を作成しました`
        );
      } else {
        onImportReplaceCurrent(parsedPreview.nodes);
        onNotify(
          parsedPreview.truncated
            ? `${formatLabel}を現在のマップへ読み込みました（上限300ノードまで反映）`
            : `${formatLabel}を現在のマップへ読み込みました`
        );
      }
      setImportText('');
      setImportFilename(undefined);
      setSharedBanner(false);
      onClose();
    } catch {
      onNotify(`${formatLabel}の読み込みに失敗しました`);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Markdown・OPML 出力・読み込み"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-xl flex-col rounded-t-3xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#19211E] shadow-2xl sm:rounded-3xl"
      >
        <div className="mx-auto mt-3 h-1.5 w-10 rounded-full bg-[#DCE6DF] dark:bg-[#2A3832] sm:hidden" />

        {/* Header + Export/Import Top Tab Switcher */}
        <div className="flex items-center justify-between gap-3 border-b border-[#EDF2EE] dark:border-[#24312C] px-5 py-3.5">
          {importOnly ? (
            <h2 className="font-display text-base font-bold text-[#17211D] dark:text-[#E6EEE9]">
              Markdown / OPML 読み込み
            </h2>
          ) : (
            <div className="flex items-center gap-1 rounded-xl bg-[#F2F6F3] dark:bg-[#111614] p-1">
              <button
                type="button"
                onClick={() => setActiveTab('export')}
                className={`min-h-[36px] rounded-lg px-3.5 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                  activeTab === 'export'
                    ? 'bg-white dark:bg-[#1E2824] text-[#1B6B54] dark:text-[#7AD7B6] shadow-xs'
                    : 'text-[#5A6B63] dark:text-[#94A89E] hover:text-[#17211D] dark:hover:text-[#E6EEE9]'
                }`}
              >
                出力
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('import')}
                className={`min-h-[36px] rounded-lg px-3.5 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                  activeTab === 'import'
                    ? 'bg-white dark:bg-[#1E2824] text-[#1B6B54] dark:text-[#7AD7B6] shadow-xs'
                    : 'text-[#5A6B63] dark:text-[#94A89E] hover:text-[#17211D] dark:hover:text-[#E6EEE9]'
                }`}
              >
                読み込み
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#5A6B63] dark:text-[#94A89E] hover:bg-[#F7FAF8] dark:hover:bg-[#222E29]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {activeTab === 'export' ? (
          <>
            {/* Filename + 3-way Export Format Switcher (MD Headings / MD Bullets / OPML) */}
            <div className="px-5 pt-4">
              <p className="mb-3 flex items-center gap-1.5 truncate font-mono-code text-xs text-[#5A6B63] dark:text-[#94A89E]">
                <FileCode2 className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{filename}</span>
              </p>

              <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#F2F6F3] dark:bg-[#111614] p-1">
                <button
                  type="button"
                  onClick={() => setExportFormat('HEADINGS_AND_BULLETS')}
                  className={`min-h-[40px] rounded-lg px-2 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    exportFormat === 'HEADINGS_AND_BULLETS'
                      ? 'bg-white dark:bg-[#1E2824] text-[#1B6B54] dark:text-[#7AD7B6] shadow-xs'
                      : 'text-[#5A6B63] dark:text-[#94A89E] hover:text-[#17211D] dark:hover:text-[#E6EEE9]'
                  }`}
                >
                  MD 見出し
                </button>
                <button
                  type="button"
                  onClick={() => setExportFormat('BULLETS_ONLY')}
                  className={`min-h-[40px] rounded-lg px-2 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    exportFormat === 'BULLETS_ONLY'
                      ? 'bg-white dark:bg-[#1E2824] text-[#1B6B54] dark:text-[#7AD7B6] shadow-xs'
                      : 'text-[#5A6B63] dark:text-[#94A89E] hover:text-[#17211D] dark:hover:text-[#E6EEE9]'
                  }`}
                >
                  MD 箇条書き
                </button>
                <button
                  type="button"
                  onClick={() => setExportFormat('OPML')}
                  className={`min-h-[40px] rounded-lg px-2 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    exportFormat === 'OPML'
                      ? 'bg-white dark:bg-[#1E2824] text-[#1B6B54] dark:text-[#7AD7B6] shadow-xs'
                      : 'text-[#5A6B63] dark:text-[#94A89E] hover:text-[#17211D] dark:hover:text-[#E6EEE9]'
                  }`}
                >
                  OPML
                </button>
              </div>
            </div>

            {/* Scrollable JetBrains Mono preview */}
            <div className="flex-1 overflow-hidden px-5 py-4">
              <pre className="font-mono-code max-h-[42vh] overflow-auto rounded-2xl border border-[#DCE6DF] dark:border-[#2A3832] bg-[#F7FAF8] dark:bg-[#111614] p-4 text-[13px] leading-relaxed text-[#17211D] dark:text-[#E6EEE9] whitespace-pre-wrap break-words">
                {exportContent}
              </pre>
            </div>

            {/* Export actions: Copy, Save, and OS Share (when supported) */}
            <div
              className={`safe-bottom grid gap-2.5 border-t border-[#EDF2EE] dark:border-[#24312C] px-5 py-4 ${
                canWebShare ? 'grid-cols-3' : 'grid-cols-2'
              }`}
            >
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-3 py-2.5 text-sm font-semibold text-[#17211D] dark:text-[#E6EEE9] transition-colors hover:bg-[#F7FAF8] dark:hover:bg-[#24322C] whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="h-4 w-4 text-[#16A074]" />
                    <span>コピー済</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" />
                    <span>コピー</span>
                  </>
                )}
              </button>

              {canWebShare && (
                <button
                  type="button"
                  onClick={handleNativeShare}
                  className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-3 py-2.5 text-sm font-semibold text-[#1B6B54] dark:text-[#7AD7B6] transition-colors hover:bg-[#F7FAF8] dark:hover:bg-[#24322C] whitespace-nowrap"
                >
                  <Share2 className="h-4 w-4" />
                  <span>他アプリ共有</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-[#1B6B54] dark:bg-[#7AD7B6] px-3 py-2.5 text-sm font-bold text-white dark:text-[#0B261E] transition-opacity hover:opacity-90 whitespace-nowrap"
              >
                <Download className="h-4 w-4" />
                <span>{isOpmlExport ? '.opml保存' : '.md保存'}</span>
              </button>
            </div>
          </>
        ) : (
          <>
            {/* Import content (OPML & Markdown auto-detected) */}
            <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-5 py-4">
              {sharedBanner && (
                <div className="rounded-xl border border-[#1B6B54]/25 dark:border-[#7AD7B6]/30 bg-[#1B6B54]/8 dark:bg-[#7AD7B6]/10 px-3.5 py-2.5 text-xs font-medium text-[#1B6B54] dark:text-[#7AD7B6]">
                  他のアプリから共有されたデータを受け取りました。内容を確認して読み込んでください。
                </div>
              )}

              {/* File picker / Drop zone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }}
                onDragLeave={() => setIsDraggingFile(false)}
                onDrop={handleDropFile}
                className={`flex items-center justify-between gap-3 rounded-2xl border border-dashed px-4 py-3 transition-colors ${
                  isDraggingFile
                    ? 'border-[#1B6B54] bg-[#1B6B54]/8 dark:border-[#7AD7B6] dark:bg-[#7AD7B6]/10'
                    : 'border-[#C8D8CE] dark:border-[#2E3F38] bg-[#F7FAF8] dark:bg-[#111614]'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <FileUp className="h-5 w-5 shrink-0 text-[#1B6B54] dark:text-[#7AD7B6]" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[#17211D] dark:text-[#E6EEE9]">
                      {importFilename
                        ? importFilename
                        : '.md / .opml ファイルをドロップまたは選択'}
                    </p>
                    <p className="text-[11px] text-[#5A6B63] dark:text-[#94A89E]">
                      Markdown と OPML (XML) を自動判別して階層化します
                    </p>
                  </div>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".md,.markdown,.txt,.opml,.xml,text/markdown,text/plain,text/x-opml,application/xml,text/xml"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-3 py-1.5 text-xs font-semibold text-[#17211D] dark:text-[#E6EEE9] hover:bg-[#EDF3EF] dark:hover:bg-[#24322C] whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>ファイル選択</span>
                </button>
              </div>

              {/* Paste Markdown or OPML textarea */}
              <div className="flex flex-col">
                <label
                  htmlFor="markdown-import-textarea"
                  className="mb-1.5 text-xs font-semibold text-[#5A6B63] dark:text-[#94A89E]"
                >
                  Markdown または OPML テキストを貼り付け
                </label>
                <textarea
                  id="markdown-import-textarea"
                  value={importText}
                  onChange={(e) => {
                    setImportText(e.target.value);
                    setSharedBanner(false);
                  }}
                  placeholder={`# メインテーマ\n## トピック1\n- 詳細\n\n（OPML / XML 形式も貼り付け可能）`}
                  rows={7}
                  className="font-mono-code w-full resize-none rounded-2xl border border-[#DCE6DF] dark:border-[#2A3832] bg-[#F7FAF8] dark:bg-[#111614] p-3.5 text-[13px] leading-relaxed text-[#17211D] dark:text-[#E6EEE9] outline-none placeholder:text-[#8A9B93] focus:border-[#1B6B54] dark:focus:border-[#7AD7B6]"
                />
              </div>

              {/* Live parse summary */}
              {parsedPreview && (
                <div className="flex flex-col gap-1 text-xs text-[#5A6B63] dark:text-[#94A89E]">
                  <div className="flex items-center gap-2 tabular-nums">
                    <span className="shrink-0 font-semibold text-[#1B6B54] dark:text-[#7AD7B6]">
                      {parsedPreview.format === 'OPML' ? 'OPML' : 'Markdown'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate font-semibold text-[#17211D] dark:text-[#E6EEE9]">
                      「{parsedPreview.title}」
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="shrink-0">{parsedPreview.nodes.length} ノード</span>
                  </div>
                  {parsedPreview.truncated && (
                    <div className="flex items-center gap-1.5 text-[#C96A3B] dark:text-[#E38656]">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        全 {parsedPreview.totalParsedCount} ノードのうち上限の 300 ノードまで読み込みます
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Target mode selector (hidden on Home where import always creates a new map) */}
              {!importOnly && (
                <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#F2F6F3] dark:bg-[#111614] p-1">
                  <button
                    type="button"
                    onClick={() => setImportTarget('new')}
                    className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      importTarget === 'new'
                        ? 'bg-white dark:bg-[#1E2824] text-[#1B6B54] dark:text-[#7AD7B6] shadow-xs'
                        : 'text-[#5A6B63] dark:text-[#94A89E] hover:text-[#17211D] dark:hover:text-[#E6EEE9]'
                    }`}
                  >
                    新規マップとして作成
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportTarget('replace')}
                    className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      importTarget === 'replace'
                        ? 'bg-white dark:bg-[#1E2824] text-[#1B6B54] dark:text-[#7AD7B6] shadow-xs'
                        : 'text-[#5A6B63] dark:text-[#94A89E] hover:text-[#17211D] dark:hover:text-[#E6EEE9]'
                    }`}
                  >
                    現在のマップを上書き
                  </button>
                </div>
              )}
            </div>

            {/* Import footer button */}
            <div className="safe-bottom border-t border-[#EDF2EE] dark:border-[#24312C] px-5 py-4">
              <button
                type="button"
                disabled={!parsedPreview || importing}
                onClick={handleExecuteImport}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#1B6B54] dark:bg-[#7AD7B6] px-5 py-2.5 text-sm font-bold text-white dark:text-[#0B261E] transition-opacity hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
              >
                <FileUp className="h-4 w-4" />
                <span>
                  {importing
                    ? '読み込み中…'
                    : importTarget === 'new'
                      ? `${parsedPreview?.format === 'OPML' ? 'OPML' : 'Markdown'}から新規マップ作成`
                      : '現在のマップへ読み込む'}
                </span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
