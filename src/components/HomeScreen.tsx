import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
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
  Search,
  Sun,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import type { LocalFileFormat, MindMapDocument, MindNode } from '../types/mindmap';
import type { ThemeMode } from '../hooks/useTheme';
import type { OneDriveAccount } from '../services/oneDriveAuth';
import type { IncomingSharePayload } from '../hooks/useIncomingShare';
import { stripMapFileExtension } from '../services/localStorageRepository';
import { PWAInstallButton } from './PWAInstallButton';
import { MarkdownExportSheet } from './MarkdownExportSheet';

interface HomeScreenProps {
  maps: MindMapDocument[];
  lastActiveMapId: string | null;
  theme: ThemeMode;
  saving: boolean;
  restoringCloud: boolean;
  oneDriveConfigured: boolean;
  oneDriveRedirectUri: string;
  oneDriveAccount: OneDriveAccount | null;
  fsSupported: boolean;
  connectedFolderName: string | null;
  rememberedFolderName: string | null;
  defaultFileFormat: LocalFileFormat;
  incomingShare: IncomingSharePayload | null;
  onConsumeIncomingShare: () => void;
  onChangeDefaultFileFormat: (format: LocalFileFormat) => void;
  onConnectOneDrive: () => Promise<void>;
  onReloadOneDrive: () => Promise<void>;
  onDisconnectOneDrive: () => Promise<void>;
  onConnectFolder: () => Promise<void>;
  onReconnectFolder: () => Promise<void>;
  onReloadFolder: () => Promise<void>;
  onDisconnectFolder: () => Promise<void>;
  onOpenMap: (mapId: string) => void;
  onCreateMap: () => Promise<void>;
  onCreateMapFromNodes: (nodes: MindNode[]) => Promise<void>;
  onRenameMap: (mapId: string, newName: string) => Promise<string>;
  onDeleteMap: (mapId: string) => Promise<void>;
  onToggleTheme: () => void;
}

function formatMapTimestamp(date: Date | null): string {
  if (!date) return '保存済み';
  const m = date.getMonth() + 1;
  const d = date.getDate();
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${m}/${d} ${hh}:${mm}`;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  maps,
  lastActiveMapId,
  theme,
  saving,
  restoringCloud,
  oneDriveConfigured,
  oneDriveRedirectUri,
  oneDriveAccount,
  fsSupported,
  connectedFolderName,
  rememberedFolderName,
  defaultFileFormat,
  incomingShare,
  onConsumeIncomingShare,
  onChangeDefaultFileFormat,
  onConnectOneDrive,
  onReloadOneDrive,
  onDisconnectOneDrive,
  onConnectFolder,
  onReconnectFolder,
  onReloadFolder,
  onDisconnectFolder,
  onOpenMap,
  onCreateMap,
  onCreateMapFromNodes,
  onRenameMap,
  onDeleteMap,
  onToggleTheme,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmDeleteMap, setConfirmDeleteMap] = useState<MindMapDocument | null>(null);
  const [renameTargetMap, setRenameTargetMap] = useState<MindMapDocument | null>(null);
  const [renameInput, setRenameInput] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [busySync, setBusySync] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [snackbar, setSnackbar] = useState<string | null>(null);

  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const snackbarTimerRef = useRef<number | null>(null);

  const showSnackbar = (message: string) => {
    setSnackbar(message);
    if (snackbarTimerRef.current !== null) {
      window.clearTimeout(snackbarTimerRef.current);
    }
    snackbarTimerRef.current = window.setTimeout(() => {
      setSnackbar(null);
      snackbarTimerRef.current = null;
    }, 2600);
  };

  useEffect(() => {
    return () => {
      if (snackbarTimerRef.current !== null) {
        window.clearTimeout(snackbarTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (incomingShare && incomingShare.content.trim()) {
      setImportOpen(true);
    }
  }, [incomingShare]);

  useEffect(() => {
    if (renameTargetMap) {
      const raf = requestAnimationFrame(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [renameTargetMap]);

  const filteredMaps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return maps;
    return maps.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        (m.fileName ? m.fileName.toLowerCase().includes(q) : false)
    );
  }, [maps, searchQuery]);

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
      const finalName = await onRenameMap(renameTargetMap.id, renameInput);
      setRenameTargetMap(null);
      showSnackbar(`ファイル名を「${finalName}」に変更しました`);
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : 'ファイル名の変更に失敗しました');
    } finally {
      setRenaming(false);
    }
  };

  const runSyncAction = async (fn: () => Promise<void>, successMessage?: string) => {
    setBusySync(true);
    try {
      await fn();
      if (successMessage) showSnackbar(successMessage);
    } catch (err) {
      showSnackbar(err instanceof Error ? err.message : '同期処理に失敗しました');
    } finally {
      setBusySync(false);
    }
  };

  const handleCopyRedirectUri = async () => {
    try {
      await navigator.clipboard.writeText(oneDriveRedirectUri);
      showSnackbar('リダイレクト URI をコピーしました');
    } catch {
      showSnackbar('コピーに失敗しました');
    }
  };

  const storageSummary = oneDriveAccount
    ? `OneDrive（${oneDriveAccount.email || oneDriveAccount.displayName}）`
    : connectedFolderName
      ? `ローカルフォルダ「${connectedFolderName}」`
      : 'ブラウザ内ローカル保存';

  const activeFallbackMap = maps[0];

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#F7FAF8] dark:bg-[#111614] text-[#17211D] dark:text-[#E6EEE9]">
      {/* Sticky Top Navigation Bar */}
      <header className="safe-top shrink-0 border-b border-[#DCE6DF] dark:border-[#24312C] bg-white/92 dark:bg-[#19211E]/92 backdrop-blur-md">
        <div className="mx-auto flex h-[56px] w-full max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          {/* Brand Zone */}
          <div className="flex items-center gap-2.5 shrink-0">
            <img
              src={`${import.meta.env.BASE_URL}icon.svg`}
              alt="MindLeaf"
              className="h-8 w-8 shrink-0 rounded-lg"
              referrerPolicy="no-referrer"
            />
            <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
              MindLeaf
            </span>
          </div>

          {/* Primary Actions */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'ライトモードへ切替' : 'ダークモードへ切替'}
              title={theme === 'dark' ? 'ライトモード' : 'ダークモード'}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-[#5A6B63] dark:text-[#94A89E] transition-colors hover:bg-[#EDF3EF] dark:hover:bg-[#24322C]"
            >
              {theme === 'dark' ? <Sun className="h-[19px] w-[19px]" /> : <Moon className="h-[19px] w-[19px]" />}
            </button>

            <button
              type="button"
              onClick={() => setImportOpen(true)}
              title="Markdown / OPML を読み込み"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-3 text-xs font-semibold text-[#17211D] dark:text-[#E6EEE9] transition-colors hover:bg-[#F2F6F3] dark:hover:bg-[#24322C] whitespace-nowrap shrink-0"
            >
              <FileUp className="h-4 w-4" />
              <span>読込</span>
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => void onCreateMap()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#1B6B54] dark:bg-[#7AD7B6] px-4 text-xs font-bold text-white dark:text-[#0B261E] transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              <span>新規作成</span>
            </button>
          </div>
        </div>
      </header>

      {/* Scrollable Body */}
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto grid w-full max-w-5xl grid-cols-1 items-start gap-6 px-4 py-6 sm:px-6 sm:py-8 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-8">
          {/* Primary Column: Text-Based Map List */}
          <section aria-label="マップ一覧" className="min-w-0">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <div className="min-w-0">
                <h1 className="font-display text-xl font-bold tracking-tight text-[#17211D] dark:text-[#E6EEE9] sm:text-2xl">
                  マップ一覧
                </h1>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#5A6B63] dark:text-[#94A89E] tabular-nums">
                  <span className="truncate">{storageSummary}</span>
                  <span aria-hidden="true">·</span>
                  <span>{maps.length} 件</span>
                  {(restoringCloud || busySync || saving) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#1B6B54] dark:text-[#7AD7B6]">同期中…</span>
                    </>
                  )}
                </div>
              </div>

              {(oneDriveAccount || connectedFolderName) && (
                <button
                  type="button"
                  disabled={busySync}
                  onClick={() =>
                    void runSyncAction(
                      oneDriveAccount ? onReloadOneDrive : onReloadFolder,
                      oneDriveAccount
                        ? 'OneDrive のマップを最新状態に同期しました'
                        : 'フォルダ内のファイルを再読み込みしました'
                    )
                  }
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#19211E] px-3 text-xs font-semibold text-[#17211D] dark:text-[#E6EEE9] transition-colors hover:bg-[#EDF3EF] dark:hover:bg-[#24322C] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${busySync ? 'animate-spin' : ''}`} />
                  <span>再読み込み</span>
                </button>
              )}
            </div>

            {/* Lightweight text filter when multiple maps exist */}
            {maps.length > 4 && (
              <div className="relative mb-3">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5A6B63] dark:text-[#94A89E]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="タイトル・ファイル名で絞り込み"
                  aria-label="マップを検索"
                  className="h-11 w-full rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#19211E] pl-10 pr-9 text-sm text-[#17211D] dark:text-[#E6EEE9] outline-none placeholder:text-[#8A9B93] focus:border-[#1B6B54] dark:focus:border-[#7AD7B6]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="検索をクリア"
                    className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[#5A6B63] dark:text-[#94A89E] hover:bg-[#F2F6F3] dark:hover:bg-[#24322C]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            )}

            {/* Text-based Map List Container */}
            <div className="overflow-hidden rounded-2xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#19211E]">
              {filteredMaps.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <p className="text-sm font-medium text-[#5A6B63] dark:text-[#94A89E]">
                    {searchQuery.trim()
                      ? `「${searchQuery.trim()}」に一致するマップが見つかりません`
                      : 'マップがまだありません。「新規作成」から始めましょう。'}
                  </p>
                  {!searchQuery.trim() && (
                    <button
                      type="button"
                      onClick={() => void onCreateMap()}
                      className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#1B6B54] dark:bg-[#7AD7B6] px-4 text-xs font-bold text-white dark:text-[#0B261E] transition-opacity hover:opacity-90 whitespace-nowrap"
                    >
                      <Plus className="h-4 w-4" />
                      <span>新しいマップを作成</span>
                    </button>
                  )}
                </div>
              ) : (
                <ul className="divide-y divide-[#EDF2EE] dark:divide-[#24312C]">
                  {filteredMaps.map((map) => {
                    const isLastOpened = map.id === lastActiveMapId;
                    return (
                      <li
                        key={map.id}
                        className="flex items-center gap-1.5 px-2 py-1.5 transition-colors hover:bg-[#F7FAF8] dark:hover:bg-[#1E2824] sm:px-3"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenMap(map.id)}
                          className="group flex min-h-[58px] min-w-0 flex-1 items-center justify-between gap-3 rounded-xl px-2.5 py-2.5 text-left"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span
                                className={`truncate text-sm font-bold sm:text-[15px] ${
                                  isLastOpened
                                    ? 'text-[#1B6B54] dark:text-[#7AD7B6]'
                                    : 'text-[#17211D] dark:text-[#E6EEE9]'
                                }`}
                              >
                                {map.title}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5A6B63] dark:text-[#94A89E] tabular-nums">
                              {map.fileName && (
                                <>
                                  <span className="max-w-[200px] truncate font-mono-code text-[11px] sm:max-w-[260px]">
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

                          <ChevronRight className="h-4 w-4 shrink-0 text-[#8A9B93] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#1B6B54] dark:group-hover:text-[#7AD7B6]" />
                        </button>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => openRenameDialog(map)}
                            aria-label={`${map.title}のファイル名を変更`}
                            title="ファイル名を変更"
                            className="flex h-11 w-11 items-center justify-center rounded-xl text-[#5A6B63] dark:text-[#94A89E] transition-colors hover:bg-[#EDF5F1] hover:text-[#1B6B54] dark:hover:bg-[#24322C] dark:hover:text-[#7AD7B6]"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteMap(map)}
                            aria-label={`${map.title}を削除`}
                            title="マップを削除"
                            className="flex h-11 w-11 items-center justify-center rounded-xl text-[#5A6B63] dark:text-[#94A89E] transition-colors hover:bg-[#FDECEC] hover:text-[#B42318] dark:hover:bg-[#3B1A1A] dark:hover:text-[#F9A8A1]"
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
          </section>

          {/* Secondary Column: Storage Folder & Sync Controls */}
          <aside aria-label="データ格納フォルダ設定" className="flex flex-col gap-4">
            <div className="overflow-hidden rounded-2xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#19211E]">
              <div className="border-b border-[#EDF2EE] dark:border-[#24312C] px-4 py-3">
                <h2 className="font-display text-xs font-bold tracking-wide text-[#5A6B63] dark:text-[#94A89E]">
                  データ格納フォルダ
                </h2>
              </div>

              {/* OneDrive Panel */}
              <div className="px-4 py-4">
                {oneDriveAccount ? (
                  <div className="flex flex-col gap-3">
                    <div className="flex items-start gap-2.5">
                      <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-[#1B6B54] dark:text-[#7AD7B6]" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-[#17211D] dark:text-[#E6EEE9]">
                          OneDrive 自動同期中
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-[#5A6B63] dark:text-[#94A89E]">
                          {oneDriveAccount.displayName}
                          {oneDriveAccount.email ? `（${oneDriveAccount.email}）` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[#5A6B63] dark:text-[#94A89E]">
                        新規保存形式
                      </span>
                      <div className="flex items-center gap-1 rounded-lg bg-[#EDF3EF] dark:bg-[#111614] p-0.5">
                        <button
                          type="button"
                          onClick={() => onChangeDefaultFileFormat('md')}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                            defaultFileFormat === 'md'
                              ? 'bg-white dark:bg-[#1E2824] text-[#1B6B54] dark:text-[#7AD7B6] shadow-xs'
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
                              ? 'bg-white dark:bg-[#1E2824] text-[#1B6B54] dark:text-[#7AD7B6] shadow-xs'
                              : 'text-[#5A6B63] dark:text-[#94A89E]'
                          }`}
                        >
                          .opml
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busySync}
                        onClick={() =>
                          void runSyncAction(
                            onReloadOneDrive,
                            'OneDrive のマップを最新状態に同期しました'
                          )
                        }
                        className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-3 text-xs font-semibold text-[#17211D] dark:text-[#E6EEE9] hover:bg-[#F2F6F3] dark:hover:bg-[#24322C] disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${busySync ? 'animate-spin' : ''}`} />
                        <span>再同期</span>
                      </button>
                      <button
                        type="button"
                        disabled={busySync}
                        onClick={() =>
                          void runSyncAction(
                            onDisconnectOneDrive,
                            'OneDrive 同期を解除し、ブラウザ内保存へ切り替えました'
                          )
                        }
                        className="inline-flex h-9 items-center justify-center gap-1 rounded-xl px-3 text-xs font-semibold text-[#5A6B63] dark:text-[#94A89E] hover:bg-[#FDECEC] hover:text-[#B42318] dark:hover:bg-[#3B1A1A] dark:hover:text-[#F9A8A1] whitespace-nowrap"
                      >
                        <Unlink className="h-3.5 w-3.5" />
                        <span>解除</span>
                      </button>
                    </div>
                  </div>
                ) : oneDriveConfigured ? (
                  <div className="flex flex-col gap-3">
                    <div className="flex items-start gap-2.5">
                      <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-[#1B6B54] dark:text-[#7AD7B6]" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#17211D] dark:text-[#E6EEE9]">
                          OneDrive 自動同期
                        </p>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-[#5A6B63] dark:text-[#94A89E]">
                          PC・Android 間で専用フォルダに .md / .opml を自動保存します
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busySync}
                      onClick={() =>
                        void runSyncAction(
                          onConnectOneDrive,
                          'OneDrive と自動同期を開始しました'
                        )
                      }
                      className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-[#1B6B54] dark:bg-[#7AD7B6] px-4 text-xs font-bold text-white dark:text-[#0B261E] hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                    >
                      <LogIn className="h-3.5 w-3.5" />
                      <span>{busySync ? '接続中…' : 'OneDrive にサインイン'}</span>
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
                        <p className="mt-0.5 text-[11px] leading-relaxed text-[#5A6B63] dark:text-[#94A89E]">
                          環境変数 <code className="font-mono-code">VITE_ONEDRIVE_CLIENT_ID</code>{' '}
                          を設定すると Microsoft ログインで自動同期が使えます。
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 rounded-lg border border-[#DCE6DF] dark:border-[#2A3832] bg-[#F7FAF8] dark:bg-[#111614] px-2.5 py-1.5">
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

              {/* PC Local Folder Panel (shown when File System Access API supported & not on OneDrive) */}
              {fsSupported && !oneDriveAccount && (
                <div className="border-t border-[#EDF2EE] dark:border-[#24312C] px-4 py-4">
                  {connectedFolderName ? (
                    <div className="flex flex-col gap-3">
                      <div className="flex items-start gap-2.5">
                        <FolderSync className="mt-0.5 h-4 w-4 shrink-0 text-[#1B6B54] dark:text-[#7AD7B6]" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold text-[#17211D] dark:text-[#E6EEE9]">
                            {connectedFolderName}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[#5A6B63] dark:text-[#94A89E]">
                            ローカルフォルダへ直接保存中
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-[#5A6B63] dark:text-[#94A89E]">
                          新規保存形式
                        </span>
                        <div className="flex items-center gap-1 rounded-lg bg-[#EDF3EF] dark:bg-[#111614] p-0.5">
                          <button
                            type="button"
                            onClick={() => onChangeDefaultFileFormat('md')}
                            className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                              defaultFileFormat === 'md'
                                ? 'bg-white dark:bg-[#1E2824] text-[#1B6B54] dark:text-[#7AD7B6] shadow-xs'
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
                                ? 'bg-white dark:bg-[#1E2824] text-[#1B6B54] dark:text-[#7AD7B6] shadow-xs'
                                : 'text-[#5A6B63] dark:text-[#94A89E]'
                            }`}
                          >
                            .opml
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busySync}
                          onClick={() =>
                            void runSyncAction(
                              onReloadFolder,
                              'フォルダ内のファイルを再読み込みしました'
                            )
                          }
                          className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-3 text-xs font-semibold text-[#17211D] dark:text-[#E6EEE9] hover:bg-[#F2F6F3] dark:hover:bg-[#24322C] disabled:opacity-50 whitespace-nowrap"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${busySync ? 'animate-spin' : ''}`} />
                          <span>再読込</span>
                        </button>
                        <button
                          type="button"
                          disabled={busySync}
                          onClick={() =>
                            void runSyncAction(
                              onDisconnectFolder,
                              'ブラウザ内保存へ切り替えました'
                            )
                          }
                          className="inline-flex h-9 items-center justify-center gap-1 rounded-xl px-3 text-xs font-semibold text-[#5A6B63] dark:text-[#94A89E] hover:bg-[#FDECEC] hover:text-[#B42318] dark:hover:bg-[#3B1A1A] dark:hover:text-[#F9A8A1] whitespace-nowrap"
                        >
                          <Unlink className="h-3.5 w-3.5" />
                          <span>解除</span>
                        </button>
                      </div>
                    </div>
                  ) : rememberedFolderName ? (
                    <div className="flex flex-col gap-3">
                      <div className="flex items-start gap-2.5">
                        <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-[#5A6B63] dark:text-[#94A89E]" />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-[#17211D] dark:text-[#E6EEE9]">
                            前回のフォルダ「{rememberedFolderName}」
                          </p>
                          <p className="mt-0.5 text-[11px] text-[#5A6B63] dark:text-[#94A89E]">
                            PC ローカルフォルダの .md / .opml に再接続できます
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busySync}
                          onClick={() =>
                            void runSyncAction(
                              onReconnectFolder,
                              'ローカルフォルダに再接続しました'
                            )
                          }
                          className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#1B6B54]/30 dark:border-[#7AD7B6]/35 bg-white dark:bg-[#1E2824] px-3 text-xs font-bold text-[#1B6B54] dark:text-[#7AD7B6] hover:bg-[#EDF5F1] dark:hover:bg-[#24322C] disabled:opacity-50 whitespace-nowrap"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          <span>再接続</span>
                        </button>
                        <button
                          type="button"
                          disabled={busySync}
                          onClick={() =>
                            void runSyncAction(
                              onConnectFolder,
                              'ローカルフォルダを連携しました'
                            )
                          }
                          className="inline-flex h-9 items-center justify-center rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-3 text-xs font-medium text-[#17211D] dark:text-[#E6EEE9] hover:bg-[#F2F6F3] dark:hover:bg-[#24322C] whitespace-nowrap"
                        >
                          変更
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-3">
                      <div className="flex items-start gap-2.5">
                        <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-[#5A6B63] dark:text-[#94A89E]" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#17211D] dark:text-[#E6EEE9]">
                            PC ローカルフォルダと直接連携
                          </p>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-[#5A6B63] dark:text-[#94A89E]">
                            ローカルの .md / .opml フォルダを直接読み書きします
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busySync}
                        onClick={() =>
                          void runSyncAction(
                            onConnectFolder,
                            'ローカルフォルダを連携しました'
                          )
                        }
                        className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white dark:bg-[#1E2824] px-3 text-xs font-semibold text-[#17211D] dark:text-[#E6EEE9] hover:bg-[#F2F6F3] dark:hover:bg-[#24322C] disabled:opacity-50 whitespace-nowrap"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        <span>フォルダを選択</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <PWAInstallButton variant="full" />
          </aside>
        </div>
      </main>

      {/* Snackbar feedback */}
      {snackbar && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-4 bottom-6 z-40 flex justify-center"
        >
          <div className="rounded-xl bg-[#17211D] dark:bg-[#E6EEE9] px-4 py-2.5 text-xs font-semibold text-white dark:text-[#111614] shadow-lg">
            {snackbar}
          </div>
        </div>
      )}

      {/* Rename file dialog */}
      {renameTargetMap && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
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
                  void onDeleteMap(id)
                    .then(() => showSnackbar('マップを削除しました'))
                    .catch(() => showSnackbar('マップの削除に失敗しました'));
                }}
                className="min-h-[42px] rounded-xl bg-[#B42318] px-4 py-2 text-sm font-semibold text-white hover:brightness-105"
              >
                削除する
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Markdown / OPML Import Sheet triggered from Home or Android Web Share */}
      {activeFallbackMap && (
        <MarkdownExportSheet
          open={importOpen}
          initialTab="import"
          importOnly
          incomingShare={incomingShare}
          title={activeFallbackMap.title}
          customFileName={activeFallbackMap.fileName}
          nodes={activeFallbackMap.nodes}
          rootNodeId={activeFallbackMap.rootNodeId}
          onClose={() => setImportOpen(false)}
          onConsumeIncomingShare={onConsumeIncomingShare}
          onImportAsNewMap={async (importedNodes) => {
            await onCreateMapFromNodes(importedNodes);
          }}
          onImportReplaceCurrent={(importedNodes) => {
            void onCreateMapFromNodes(importedNodes);
          }}
          onNotify={showSnackbar}
        />
      )}
    </div>
  );
};
