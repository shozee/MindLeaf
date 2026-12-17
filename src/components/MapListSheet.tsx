import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  FileUp,
  FolderOpen,
  FolderSync,
  HardDrive,
  LogIn,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  Sun,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import type { LocalFileFormat, MindMapDocument } from '../types/mindmap';
import type { ThemeMode } from '../hooks/useTheme';
import type { OneDriveAccount } from '../services/oneDriveAuth';
import { stripMapFileExtension } from '../services/localStorageRepository';
import { PWAInstallButton } from './PWAInstallButton';

interface MapListSheetProps {
  open: boolean;
  maps: MindMapDocument[];
  activeMapId: string | null;
  theme: ThemeMode;
  oneDriveConfigured: boolean;
  oneDriveRedirectUri: string;
  oneDriveAccount: OneDriveAccount | null;
  fsSupported: boolean;
  connectedFolderName: string | null;
  rememberedFolderName: string | null;
  defaultFileFormat: LocalFileFormat;
  onChangeDefaultFileFormat: (format: LocalFileFormat) => void;
  onConnectOneDrive: () => Promise<void>;
  onReloadOneDrive: () => Promise<void>;
  onDisconnectOneDrive: () => Promise<void>;
  onConnectFolder: () => Promise<void>;
  onReconnectFolder: () => Promise<void>;
  onReloadFolder: () => Promise<void>;
  onDisconnectFolder: () => Promise<void>;
  onClose: () => void;
  onSelectMap: (mapId: string) => void;
  onCreateMap: () => void;
  onOpenMarkdownImport: () => void;
  onRenameMap: (mapId: string, newName: string) => Promise<string>;
  onDeleteMap: (mapId: string) => void;
  onToggleTheme: () => void;
  onNotify: (message: string) => void;
}

function formatMapTimestamp(date: Date | null): string {
  if (!date) return '保存済み';
  const m = date.getMonth() + 1;
  const d = date.getDate();
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${m}/${d} ${hh}:${mm}`;
}

export const MapListSheet: React.FC<MapListSheetProps> = ({
  open,
  maps,
  activeMapId,
  theme,
  oneDriveConfigured,
  oneDriveRedirectUri,
  oneDriveAccount,
  fsSupported,
  connectedFolderName,
  rememberedFolderName,
  defaultFileFormat,
  onChangeDefaultFileFormat,
  onConnectOneDrive,
  onReloadOneDrive,
  onDisconnectOneDrive,
  onConnectFolder,
  onReconnectFolder,
  onReloadFolder,
  onDisconnectFolder,
  onClose,
  onSelectMap,
  onCreateMap,
  onOpenMarkdownImport,
  onRenameMap,
  onDeleteMap,
  onToggleTheme,
  onNotify,
}) => {
  const [confirmDeleteMap, setConfirmDeleteMap] = useState<MindMapDocument | null>(null);
  const [renameTargetMap, setRenameTargetMap] = useState<MindMapDocument | null>(null);
  const [renameInput, setRenameInput] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [busySync, setBusySync] = useState(false);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (renameTargetMap) {
      const raf = requestAnimationFrame(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [renameTargetMap]);

  if (!open) return null;

  const openRenameDialog = (map: MindMapDocument) => {
    const initialStem = map.fileName
      ? stripMapFileExtension(map.fileName)
      : stripMapFileExtension(map.title);
    setRenameTargetMap(map);
    setRenameInput(initialStem);
    setRenameError(null);
  };

  const handleSubmitRename = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!renameTargetMap || renaming) return;
    if (!renameInput.trim()) {
      setRenameError('ファイル名を入力してください');
      return;
    }
    setRenaming(true);
    setRenameError(null);
    try {
      await onRenameMap(renameTargetMap.id, renameInput);
      setRenameTargetMap(null);
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : 'ファイル名の変更に失敗しました');
    } finally {
      setRenaming(false);
    }
  };

  const runSyncAction = async (fn: () => Promise<void>) => {
    setBusySync(true);
    try {
      await fn();
    } finally {
      setBusySync(false);
    }
  };

  const handleCopyRedirectUri = async () => {
    try {
      await navigator.clipboard.writeText(oneDriveRedirectUri);
      onNotify('リダイレクト URI をコピーしました');
    } catch {
      onNotify('コピーに失敗しました');
    }
  };

  const statusSubtitle = oneDriveAccount
    ? `OneDrive: ${oneDriveAccount.email || oneDriveAccount.displayName}`
    : connectedFolderName
      ? `ローカルフォルダ: ${connectedFolderName}`
      : 'ブラウザ内ローカル自動保存';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="マップ一覧"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-lg flex-col rounded-t-3xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#19211E] shadow-2xl sm:rounded-3xl"
      >
        {/* Drag handle for mobile */}
        <div className="mx-auto mt-3 h-1.5 w-10 rounded-full bg-[#DCE6DF] dark:bg-[#2A3832] sm:hidden" />

        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#EDF2EE] dark:border-[#24312C] px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <img
              src={`${import.meta.env.BASE_URL}icon.svg`}
              alt="MindLeaf"
              className="h-8 w-8 shrink-0 rounded-lg"
              referrerPolicy="no-referrer"
            />
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-[#17211D] dark:text-[#E6EEE9]">
                MindLeaf
              </h2>
              <p className="truncate text-xs text-[#5A6B63] dark:text-[#94A89E]">
                {statusSubtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenMarkdownImport}
              title="OPML / Markdown 読み込み"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-3 py-2 text-xs font-semibold text-[#17211D] dark:text-[#E6EEE9] transition-colors hover:bg-[#F7FAF8] dark:hover:bg-[#24322C] whitespace-nowrap"
            >
              <FileUp className="h-3.5 w-3.5" />
              <span>読込</span>
            </button>
            <button
              type="button"
              onClick={onCreateMap}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#1B6B54] dark:bg-[#7AD7B6] px-3.5 py-2 text-xs font-bold text-white dark:text-[#0B261E] transition-opacity hover:opacity-90 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>新規作成</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="閉じる"
              className="flex h-10 w-10 items-center justify-center rounded-xl text-[#5A6B63] dark:text-[#94A89E] hover:bg-[#F7FAF8] dark:hover:bg-[#222E29]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* OneDrive Cloud Sync Panel (PC & Android) */}
        <div className="border-b border-[#EDF2EE] dark:border-[#24312C] bg-[#F7FAF8] dark:bg-[#141B18] px-5 py-3.5">
          {oneDriveAccount ? (
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Cloud className="h-4 w-4 shrink-0 text-[#1B6B54] dark:text-[#7AD7B6]" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-bold text-[#17211D] dark:text-[#E6EEE9]">
                        OneDrive 自動同期中
                      </span>
                    </div>
                    <p className="truncate text-[11px] text-[#5A6B63] dark:text-[#94A89E]">
                      {oneDriveAccount.displayName}
                      {oneDriveAccount.email ? `（${oneDriveAccount.email}）` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={busySync}
                    onClick={() => void runSyncAction(onReloadOneDrive)}
                    title="OneDrive から再同期"
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-2.5 text-[11px] font-semibold text-[#17211D] dark:text-[#E6EEE9] hover:bg-[#EDF3EF] dark:hover:bg-[#24322C] disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${busySync ? 'animate-spin' : ''}`} />
                    <span>再同期</span>
                  </button>
                  <button
                    type="button"
                    disabled={busySync}
                    onClick={() => void runSyncAction(onDisconnectOneDrive)}
                    title="OneDrive 同期を解除"
                    className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-[#5A6B63] dark:text-[#94A89E] hover:bg-[#FDECEC] hover:text-[#B42318] dark:hover:bg-[#3B1A1A] dark:hover:text-[#F9A8A1] whitespace-nowrap"
                  >
                    <Unlink className="h-3.5 w-3.5" />
                    <span>解除</span>
                  </button>
                </div>
              </div>

              {/* Default new-file format toggle */}
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] text-[#5A6B63] dark:text-[#94A89E]">
                  新規作成時の保存形式
                </span>
                <div className="flex items-center gap-1 rounded-lg bg-[#E9F0EC] dark:bg-[#1E2824] p-0.5">
                  <button
                    type="button"
                    onClick={() => onChangeDefaultFileFormat('md')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      defaultFileFormat === 'md'
                        ? 'bg-white dark:bg-[#111614] text-[#1B6B54] dark:text-[#7AD7B6] shadow-xs'
                        : 'text-[#5A6B63] dark:text-[#94A89E]'
                    }`}
                  >
                    .md
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeDefaultFileFormat('opml')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      defaultFileFormat === 'opml'
                        ? 'bg-white dark:bg-[#111614] text-[#1B6B54] dark:text-[#7AD7B6] shadow-xs'
                        : 'text-[#5A6B63] dark:text-[#94A89E]'
                    }`}
                  >
                    .opml
                  </button>
                </div>
              </div>
            </div>
          ) : oneDriveConfigured ? (
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-start gap-2.5">
                <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-[#1B6B54] dark:text-[#7AD7B6]" />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#17211D] dark:text-[#E6EEE9]">
                    OneDrive 自動同期
                  </p>
                  <p className="text-[11px] leading-snug text-[#5A6B63] dark:text-[#94A89E]">
                    PC・Android 間で専用フォルダに .md / .opml を自動保存
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busySync}
                onClick={() => void runSyncAction(onConnectOneDrive)}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-[#1B6B54] dark:bg-[#7AD7B6] px-3.5 py-1.5 text-xs font-bold text-white dark:text-[#0B261E] hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>{busySync ? '接続中…' : 'サインイン'}</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex items-start gap-2.5">
                <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-[#5A6B63] dark:text-[#94A89E]" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-[#17211D] dark:text-[#E6EEE9]">
                    OneDrive 自動同期（初期設定待ち）
                  </p>
                  <p className="mt-0.5 text-[11px] leading-snug text-[#5A6B63] dark:text-[#94A89E]">
                    環境変数 <code className="font-mono-code">VITE_ONEDRIVE_CLIENT_ID</code>{' '}
                    を設定すると Microsoft ログインで PC・Android 間の自動同期が使えます。
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 rounded-lg border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-2.5 py-1.5">
                <span className="min-w-0 flex-1 truncate font-mono-code text-[10px] text-[#5A6B63] dark:text-[#94A89E]">
                  {oneDriveRedirectUri}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyRedirectUri()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold text-[#1B6B54] dark:text-[#7AD7B6] hover:bg-[#EDF5F1] dark:hover:bg-[#24322C] whitespace-nowrap"
                >
                  <Copy className="h-3 w-3" />
                  <span>URIコピー</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Local File System Folder Connection Panel (PC Chrome/Edge, shown when not using OneDrive) */}
        {fsSupported && !oneDriveAccount && (
          <div className="border-b border-[#EDF2EE] dark:border-[#24312C] bg-white dark:bg-[#171F1C] px-5 py-3">
            {connectedFolderName ? (
              <div className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <FolderSync className="h-4 w-4 shrink-0 text-[#1B6B54] dark:text-[#7AD7B6]" />
                    <span className="truncate text-xs font-bold text-[#17211D] dark:text-[#E6EEE9]">
                      {connectedFolderName}
                    </span>
                    <span className="shrink-0 text-[11px] text-[#5A6B63] dark:text-[#94A89E]">
                      に自動保存中
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={busySync}
                      onClick={() => void runSyncAction(onReloadFolder)}
                      title="フォルダを再読み込み"
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-2.5 text-[11px] font-semibold text-[#17211D] dark:text-[#E6EEE9] hover:bg-[#EDF3EF] dark:hover:bg-[#24322C] disabled:opacity-50 whitespace-nowrap"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${busySync ? 'animate-spin' : ''}`} />
                      <span>再読込</span>
                    </button>
                    <button
                      type="button"
                      disabled={busySync}
                      onClick={() => void runSyncAction(onDisconnectFolder)}
                      title="フォルダ連携を解除"
                      className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-[#5A6B63] dark:text-[#94A89E] hover:bg-[#FDECEC] hover:text-[#B42318] dark:hover:bg-[#3B1A1A] dark:hover:text-[#F9A8A1] whitespace-nowrap"
                    >
                      <Unlink className="h-3.5 w-3.5" />
                      <span>解除</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-[#5A6B63] dark:text-[#94A89E]">
                    新規作成時の保存形式
                  </span>
                  <div className="flex items-center gap-1 rounded-lg bg-[#E9F0EC] dark:bg-[#1E2824] p-0.5">
                    <button
                      type="button"
                      onClick={() => onChangeDefaultFileFormat('md')}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        defaultFileFormat === 'md'
                          ? 'bg-white dark:bg-[#111614] text-[#1B6B54] dark:text-[#7AD7B6] shadow-xs'
                          : 'text-[#5A6B63] dark:text-[#94A89E]'
                      }`}
                    >
                      .md
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeDefaultFileFormat('opml')}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        defaultFileFormat === 'opml'
                          ? 'bg-white dark:bg-[#111614] text-[#1B6B54] dark:text-[#7AD7B6] shadow-xs'
                          : 'text-[#5A6B63] dark:text-[#94A89E]'
                      }`}
                    >
                      .opml
                    </button>
                  </div>
                </div>
              </div>
            ) : rememberedFolderName ? (
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-[#17211D] dark:text-[#E6EEE9]">
                    前回のフォルダ「{rememberedFolderName}」
                  </p>
                  <p className="text-[11px] text-[#5A6B63] dark:text-[#94A89E]">
                    PC ローカルフォルダの .md / .opml に再接続
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={busySync}
                    onClick={() => void runSyncAction(onReconnectFolder)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#1B6B54]/30 dark:border-[#7AD7B6]/35 bg-white dark:bg-[#1E2824] px-3 py-1.5 text-xs font-bold text-[#1B6B54] dark:text-[#7AD7B6] hover:bg-[#EDF5F1] dark:hover:bg-[#24322C] disabled:opacity-50 whitespace-nowrap"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span>再接続</span>
                  </button>
                  <button
                    type="button"
                    disabled={busySync}
                    onClick={() => void runSyncAction(onConnectFolder)}
                    className="inline-flex min-h-[36px] items-center rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-2.5 py-1.5 text-xs font-medium text-[#17211D] dark:text-[#E6EEE9] hover:bg-[#EDF3EF] dark:hover:bg-[#24322C] whitespace-nowrap"
                  >
                    変更
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2.5">
                  <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-[#5A6B63] dark:text-[#94A89E]" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#17211D] dark:text-[#E6EEE9]">
                      PC ローカルフォルダと直接連携
                    </p>
                    <p className="text-[11px] leading-snug text-[#5A6B63] dark:text-[#94A89E]">
                      ローカルの .md / .opml フォルダを直接読み書き
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busySync}
                  onClick={() => void runSyncAction(onConnectFolder)}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-3 py-1.5 text-xs font-semibold text-[#17211D] dark:text-[#E6EEE9] hover:bg-[#F7FAF8] dark:hover:bg-[#24322C] disabled:opacity-50 whitespace-nowrap"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>フォルダ選択</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Map list */}
        <div className="flex-1 overflow-y-auto px-3 py-3">
          {maps.length === 0 ? (
            <div className="py-10 text-center text-sm text-[#5A6B63] dark:text-[#94A89E]">
              マップがまだありません。「新規作成」から始めましょう。
            </div>
          ) : (
            <ul className="space-y-1.5">
              {maps.map((map) => {
                const isActive = map.id === activeMapId;
                return (
                  <li key={map.id} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectMap(map.id);
                        onClose();
                      }}
                      className={`flex min-h-[60px] flex-1 items-center justify-between gap-3 rounded-2xl px-4 py-3 text-left transition-colors ${
                        isActive
                          ? 'bg-[#1B6B54]/10 dark:bg-[#7AD7B6]/15 text-[#17211D] dark:text-[#E6EEE9]'
                          : 'hover:bg-[#F7FAF8] dark:hover:bg-[#222E29] text-[#17211D] dark:text-[#E6EEE9]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-bold">{map.title}</span>
                          {isActive && (
                            <Check className="h-4 w-4 shrink-0 text-[#1B6B54] dark:text-[#7AD7B6]" />
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-xs text-[#5A6B63] dark:text-[#94A89E] tabular-nums">
                          {map.fileName && (
                            <>
                              <span className="max-w-[140px] truncate font-mono-code text-[11px]">
                                {map.fileName}
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          <span className="shrink-0">{map.nodeCount} ノード</span>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0">{formatMapTimestamp(map.updatedAt)}</span>
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openRenameDialog(map)}
                        aria-label={`${map.title}のファイル名を変更`}
                        title="ファイル名を変更"
                        className="flex h-10 w-10 items-center justify-center rounded-xl text-[#5A6B63] dark:text-[#94A89E] transition-colors hover:bg-[#EDF5F1] hover:text-[#1B6B54] dark:hover:bg-[#24322C] dark:hover:text-[#7AD7B6]"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteMap(map)}
                        aria-label={`${map.title}を削除`}
                        title="マップを削除"
                        className="flex h-10 w-10 items-center justify-center rounded-xl text-[#5A6B63] dark:text-[#94A89E] transition-colors hover:bg-[#FDECEC] hover:text-[#B42318] dark:hover:bg-[#3B1A1A] dark:hover:text-[#F9A8A1]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer actions: PWA Install + Theme Toggle */}
        <div className="safe-bottom flex flex-col gap-2.5 border-t border-[#EDF2EE] dark:border-[#24312C] px-5 py-4">
          <PWAInstallButton variant="full" />
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] px-3.5 py-2 text-xs font-medium text-[#17211D] dark:text-[#E6EEE9] hover:bg-[#F7FAF8] dark:hover:bg-[#222E29] whitespace-nowrap"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="h-4 w-4" />
                  <span>ライトモード</span>
                </>
              ) : (
                <>
                  <Moon className="h-4 w-4" />
                  <span>ダークモード</span>
                </>
              )}
            </button>

            <span className="text-[11px] text-[#5A6B63] dark:text-[#94A89E]">
              {oneDriveAccount
                ? 'OneDrive 自動同期'
                : connectedFolderName
                  ? 'フォルダ直接保存'
                  : 'オフライン自動保存'}
            </span>
          </div>
        </div>
      </div>

      {/* Rename file dialog */}
      {renameTargetMap && (
        <div
          className="fixed inset-0 z-60 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => {
            if (!renaming) setRenameTargetMap(null);
          }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-label="ファイル名を変更"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleSubmitRename(e)}
            className="w-full max-w-sm rounded-2xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#19211E] p-6 shadow-2xl"
          >
            <h3 className="font-display text-base font-bold text-[#17211D] dark:text-[#E6EEE9]">
              ファイル名を変更
            </h3>
            <p className="mt-1.5 text-xs text-[#5A6B63] dark:text-[#94A89E]">
              新しいファイル名を入力してください（拡張子は自動で維持されます）。
            </p>
            <div className="mt-4 flex items-center gap-1.5">
              <input
                ref={renameInputRef}
                type="text"
                value={renameInput}
                disabled={renaming}
                onChange={(e) => {
                  setRenameInput(e.target.value);
                  if (renameError) setRenameError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && !renaming) {
                    e.preventDefault();
                    setRenameTargetMap(null);
                  }
                }}
                maxLength={100}
                placeholder="ファイル名"
                className="min-w-0 flex-1 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-[#F7FAF8] dark:bg-[#111614] px-3.5 py-2.5 text-sm text-[#17211D] dark:text-[#E6EEE9] outline-none focus:border-[#1B6B54] dark:focus:border-[#7AD7B6]"
              />
              <span className="shrink-0 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-[#F2F6F3] dark:bg-[#141B18] px-2.5 py-2.5 font-mono-code text-xs font-semibold text-[#5A6B63] dark:text-[#94A89E]">
                .{(renameTargetMap.fileFormat ?? defaultFileFormat) === 'opml' ? 'opml' : 'md'}
              </span>
            </div>
            {renameError && (
              <p className="mt-2 text-xs font-medium text-[#B42318] dark:text-[#F9A8A1]">
                {renameError}
              </p>
            )}
            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={renaming}
                onClick={() => setRenameTargetMap(null)}
                className="min-h-[42px] rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] px-4 py-2 text-sm font-medium text-[#17211D] dark:text-[#E6EEE9] hover:bg-[#F7FAF8] dark:hover:bg-[#222E29] disabled:opacity-50"
              >
                キャンセル
              </button>
              <button
                type="submit"
                disabled={renaming}
                className="min-h-[42px] rounded-xl bg-[#1B6B54] dark:bg-[#7AD7B6] px-4 py-2 text-sm font-bold text-white dark:text-[#0B261E] hover:opacity-90 disabled:opacity-50"
              >
                {renaming ? '変更中…' : '変更する'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete confirmation dialog */}
      {confirmDeleteMap && (
        <div
          className="fixed inset-0 z-60 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setConfirmDeleteMap(null)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label="マップの削除確認"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#19211E] p-6 shadow-2xl"
          >
            <h3 className="font-display text-base font-bold text-[#17211D] dark:text-[#E6EEE9]">
              {confirmDeleteMap.remoteItemId
                ? 'OneDrive 上のファイルを削除しますか？'
                : confirmDeleteMap.fileName
                  ? 'ファイルを削除しますか？'
                  : 'マップを削除しますか？'}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[#5A6B63] dark:text-[#94A89E]">
              「{confirmDeleteMap.title}」
              {confirmDeleteMap.fileName
                ? `（${confirmDeleteMap.fileName}）`
                : `（${confirmDeleteMap.nodeCount}ノード）`}
              は完全に削除され、元に戻せません。
            </p>
            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteMap(null)}
                className="min-h-[42px] rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] px-4 py-2 text-sm font-medium text-[#17211D] dark:text-[#E6EEE9] hover:bg-[#F7FAF8] dark:hover:bg-[#222E29]"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = confirmDeleteMap.id;
                  setConfirmDeleteMap(null);
                  onDeleteMap(id);
                }}
                className="min-h-[42px] rounded-xl bg-[#B42318] px-4 py-2 text-sm font-semibold text-white hover:brightness-105"
              >
                削除する
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
