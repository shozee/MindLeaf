import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createLocalMap,
  createLocalMapWithNodes,
  deriveTitleFromNodes,
  loadLocalMaps,
  normalizeMapFileName,
  sanitizeNodes,
  saveLocalMaps,
} from './services/localStorageRepository';
import {
  clearSavedDirectoryHandle,
  createMapInDirectory,
  deleteMapFromDirectory,
  isFileSystemAccessSupported,
  loadSavedDirectoryHandle,
  pickWorkspaceDirectory,
  readMapsFromDirectory,
  renameMapInDirectory,
  saveMapToDirectory,
  verifyDirectoryPermission,
  type FSDirectoryHandle,
} from './services/fileSystemRepository';
import {
  connectOneDrivePopup,
  disconnectOneDrive,
  getOneDriveRedirectUri,
  hasPersistedOneDriveSession,
  isOneDriveConfigured,
  restoreOneDriveSession,
  type OneDriveAccount,
} from './services/oneDriveAuth';
import {
  clearOneDriveCache,
  createMapInOneDrive,
  deleteMapFromOneDrive,
  readMapsFromOneDrive,
  renameMapInOneDrive,
  saveMapToOneDrive,
} from './services/oneDriveRepository';
import {
  DEFAULT_ROOT_TEXT,
  type LayoutMode,
  type LocalFileFormat,
  type MindMapDocument,
  type MindNode,
} from './types/mindmap';
import { useTheme } from './hooks/useTheme';
import { useIncomingShare } from './hooks/useIncomingShare';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HomeScreen } from './components/HomeScreen';
import { MindMapWorkspaceScreen } from './components/MindMapWorkspaceScreen';
import { OfflineIndicator } from './components/OfflineIndicator';

const LAST_MAP_STORAGE_KEY = 'mindleaf-last-map-id';
const DEFAULT_FORMAT_STORAGE_KEY = 'mindleaf-default-file-format';

function MindLeafApp() {
  const { theme, toggleTheme } = useTheme();
  const { incomingShare, clearIncomingShare } = useIncomingShare();

  const fsSupported = isFileSystemAccessSupported();
  const oneDriveConfigured = isOneDriveConfigured();
  const oneDriveRedirectUri = getOneDriveRedirectUri();

  const [maps, setMaps] = useState<MindMapDocument[]>(() => loadLocalMaps());
  const [activeMapId, setActiveMapId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(LAST_MAP_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [view, setView] = useState<'home' | 'workspace'>('home');
  const [saving, setSaving] = useState(false);
  const [restoringCloud, setRestoringCloud] = useState(false);

  // OneDrive Cloud Sync state (PC & Android)
  const [oneDriveAccount, setOneDriveAccount] = useState<OneDriveAccount | null>(null);

  // Local File System Folder Sync state (PC Chrome / Edge)
  const [dirHandle, setDirHandle] = useState<FSDirectoryHandle | null>(null);
  const [rememberedHandle, setRememberedHandle] = useState<FSDirectoryHandle | null>(null);
  const [defaultFileFormat, setDefaultFileFormat] = useState<LocalFileFormat>(() => {
    try {
      return localStorage.getItem(DEFAULT_FORMAT_STORAGE_KEY) === 'opml' ? 'opml' : 'md';
    } catch {
      return 'md';
    }
  });

  const oneDriveAccountRef = useRef<OneDriveAccount | null>(null);
  oneDriveAccountRef.current = oneDriveAccount;
  const dirHandleRef = useRef<FSDirectoryHandle | null>(null);
  dirHandleRef.current = dirHandle;
  const mapsRef = useRef<MindMapDocument[]>(maps);
  mapsRef.current = maps;
  const activeMapIdRef = useRef<string | null>(activeMapId);
  activeMapIdRef.current = activeMapId;
  const savingRef = useRef<boolean>(false);
  savingRef.current = saving;
  const lastLocalWriteAtRef = useRef<number>(0);
  const autoSyncInFlightRef = useRef<boolean>(false);
  const lastAutoSyncAtRef = useRef<number>(0);

  const computeMapsSignature = (list: MindMapDocument[]): string =>
    list
      .map(
        (m) =>
          `${m.id}|${m.fileName ?? ''}|${m.updatedAt?.getTime() ?? 0}|${m.nodeCount}|${m.title}`
      )
      .join('||');

  const activateDirectory = useCallback(
    async (handle: FSDirectoryHandle) => {
      let folderMaps = await readMapsFromDirectory(handle);
      if (folderMaps.length === 0) {
        const initialNodes: MindNode[] = [
          {
            nodeId: 'root',
            parentId: '',
            text: DEFAULT_ROOT_TEXT,
            orderIndex: 0,
            colorIndex: 0,
          },
        ];
        const created = await createMapInDirectory(
          handle,
          initialNodes,
          'BALANCED',
          defaultFileFormat
        );
        folderMaps = [created];
      }
      disconnectOneDrive();
      setOneDriveAccount(null);
      setDirHandle(handle);
      setRememberedHandle(handle);
      setMaps(folderMaps);
      const nextId = folderMaps[0].id;
      setActiveMapId(nextId);
      try {
        localStorage.setItem(LAST_MAP_STORAGE_KEY, nextId);
      } catch {
        // ignore
      }
    },
    [defaultFileFormat]
  );

  // Check if a previously chosen folder handle is saved in IndexedDB
  useEffect(() => {
    if (!fsSupported) return;
    let active = true;
    void loadSavedDirectoryHandle().then(async (saved) => {
      if (!active || !saved) return;
      setRememberedHandle(saved);
      // If OneDrive session is persisted, let OneDrive auto-restore take priority
      if (oneDriveConfigured && hasPersistedOneDriveSession()) return;
      const alreadyGranted = await verifyDirectoryPermission(saved, false);
      if (alreadyGranted && active && !oneDriveAccountRef.current) {
        await activateDirectory(saved);
      }
    });
    return () => {
      active = false;
    };
  }, [fsSupported, oneDriveConfigured, activateDirectory]);

  // Keep activeMapId valid whenever maps update
  useEffect(() => {
    if (maps.length === 0) return;
    if (!activeMapId || !maps.some((m) => m.id === activeMapId)) {
      const nextId = maps[0].id;
      setActiveMapId(nextId);
      try {
        localStorage.setItem(LAST_MAP_STORAGE_KEY, nextId);
      } catch {
        // ignore
      }
    }
  }, [activeMapId, maps]);

  const handleChangeDefaultFileFormat = useCallback((format: LocalFileFormat) => {
    setDefaultFileFormat(format);
    try {
      localStorage.setItem(DEFAULT_FORMAT_STORAGE_KEY, format);
    } catch {
      // ignore
    }
  }, []);

  // OneDrive Connect / Sync / Disconnect
  const loadOneDriveWorkspace = useCallback(
    async (uploadLocalIfEmpty: boolean) => {
      let cloudMaps = await readMapsFromOneDrive();
      if (cloudMaps.length === 0) {
        const currentLocal = mapsRef.current;
        const hasEditedLocal =
          uploadLocalIfEmpty &&
          currentLocal.some((m) => m.nodes.length > 1 || m.title !== DEFAULT_ROOT_TEXT);

        if (hasEditedLocal) {
          const uploaded: MindMapDocument[] = [];
          const usedNames: string[] = [];
          for (const localMap of currentLocal) {
            const created = await createMapInOneDrive(
              localMap.nodes,
              localMap.layoutMode,
              defaultFileFormat,
              usedNames
            );
            if (created.fileName) usedNames.push(created.fileName);
            uploaded.push(created);
          }
          cloudMaps = uploaded;
        } else {
          const created = await createMapInOneDrive(
            [
              {
                nodeId: 'root',
                parentId: '',
                text: DEFAULT_ROOT_TEXT,
                orderIndex: 0,
                colorIndex: 0,
              },
            ],
            'BALANCED',
            defaultFileFormat,
            []
          );
          cloudMaps = [created];
        }
      }

      setMaps(cloudMaps);
      const preserved = cloudMaps.find((m) => m.id === activeMapIdRef.current);
      const nextId = preserved ? preserved.id : cloudMaps[0].id;
      setActiveMapId(nextId);
      try {
        localStorage.setItem(LAST_MAP_STORAGE_KEY, nextId);
      } catch {
        // ignore
      }
    },
    [defaultFileFormat]
  );

  const loadOneDriveWorkspaceRef = useRef(loadOneDriveWorkspace);
  loadOneDriveWorkspaceRef.current = loadOneDriveWorkspace;

  // Automatically restore previous OneDrive login on startup (and retry when returning online)
  useEffect(() => {
    if (!oneDriveConfigured) return;
    let active = true;

    const tryAutoRestore = async () => {
      if (!active || oneDriveAccountRef.current || dirHandleRef.current) return;
      if (!hasPersistedOneDriveSession()) return;
      setRestoringCloud(true);
      try {
        const account = await restoreOneDriveSession();
        if (!active || !account || oneDriveAccountRef.current || dirHandleRef.current) return;
        setOneDriveAccount(account);
        try {
          await loadOneDriveWorkspaceRef.current(false);
        } catch {
          // Keep local view usable if initial fetch fails (e.g. transient network issue)
          if (active) {
            setOneDriveAccount(null);
          }
        }
      } finally {
        if (active) {
          setRestoringCloud(false);
        }
      }
    };

    void tryAutoRestore();

    const handleOnline = () => {
      void tryAutoRestore();
    };
    window.addEventListener('online', handleOnline);
    return () => {
      active = false;
      window.removeEventListener('online', handleOnline);
    };
  }, [oneDriveConfigured]);

  const handleConnectOneDrive = useCallback(async () => {
    const account = await connectOneDrivePopup();
    setDirHandle(null);
    setOneDriveAccount(account);
    try {
      await loadOneDriveWorkspace(true);
    } catch (err) {
      disconnectOneDrive();
      setOneDriveAccount(null);
      throw err;
    }
  }, [loadOneDriveWorkspace]);

  const handleReloadOneDrive = useCallback(async () => {
    if (!oneDriveAccountRef.current) return;
    clearOneDriveCache();
    await loadOneDriveWorkspace(false);
  }, [loadOneDriveWorkspace]);

  const handleDisconnectOneDrive = useCallback(async () => {
    disconnectOneDrive();
    clearOneDriveCache();
    setOneDriveAccount(null);
    const localMaps = loadLocalMaps();
    setMaps(localMaps);
    if (localMaps.length > 0) {
      setActiveMapId(localMaps[0].id);
    }
  }, []);

  // Automatic background sync for OneDrive and PC local folder (periodic + on tab focus/visibility/online)
  const runSilentBackgroundSync = useCallback(async (force = false) => {
    if (autoSyncInFlightRef.current || savingRef.current) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine && oneDriveAccountRef.current) return;

    const now = Date.now();
    // Avoid racing with recent local writes
    if (now - lastLocalWriteAtRef.current < 3000) return;
    // Throttle frequent focus/visibility bursts
    if (!force && now - lastAutoSyncAtRef.current < 3500) return;

    autoSyncInFlightRef.current = true;
    lastAutoSyncAtRef.current = now;
    try {
      if (oneDriveAccountRef.current) {
        const cloudMaps = await readMapsFromOneDrive();
        if (!oneDriveAccountRef.current || savingRef.current) return;
        if (Date.now() - lastLocalWriteAtRef.current < 3000) return;
        if (cloudMaps.length === 0) return;

        if (computeMapsSignature(cloudMaps) !== computeMapsSignature(mapsRef.current)) {
          setMaps(cloudMaps);
        }
      } else if (dirHandleRef.current) {
        const folderMaps = await readMapsFromDirectory(dirHandleRef.current);
        if (!dirHandleRef.current || savingRef.current) return;
        if (Date.now() - lastLocalWriteAtRef.current < 3000) return;
        if (folderMaps.length === 0) return;

        if (computeMapsSignature(folderMaps) !== computeMapsSignature(mapsRef.current)) {
          setMaps(folderMaps);
        }
      }
    } catch {
      // Silent background sync: ignore transient network errors
    } finally {
      autoSyncInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!oneDriveAccount && !dirHandle) return;

    const handleTrigger = () => {
      if (document.visibilityState === 'visible') {
        void runSilentBackgroundSync(false);
      }
    };

    const intervalMs = oneDriveAccount ? 15_000 : 10_000;
    const timerId = window.setInterval(() => {
      void runSilentBackgroundSync(false);
    }, intervalMs);

    document.addEventListener('visibilitychange', handleTrigger);
    window.addEventListener('focus', handleTrigger);
    window.addEventListener('online', handleTrigger);

    return () => {
      window.clearInterval(timerId);
      document.removeEventListener('visibilitychange', handleTrigger);
      window.removeEventListener('focus', handleTrigger);
      window.removeEventListener('online', handleTrigger);
    };
  }, [oneDriveAccount, dirHandle, runSilentBackgroundSync]);

  // Local Folder Connect / Reconnect / Reload / Disconnect
  const handleConnectFolder = useCallback(async () => {
    const picked = await pickWorkspaceDirectory();
    if (!picked) return;
    await activateDirectory(picked);
  }, [activateDirectory]);

  const handleReconnectFolder = useCallback(async () => {
    if (!rememberedHandle) {
      await handleConnectFolder();
      return;
    }
    const granted = await verifyDirectoryPermission(rememberedHandle, true);
    if (granted) {
      await activateDirectory(rememberedHandle);
    }
  }, [rememberedHandle, activateDirectory, handleConnectFolder]);

  const handleReloadFolder = useCallback(async () => {
    if (!dirHandleRef.current) return;
    await activateDirectory(dirHandleRef.current);
  }, [activateDirectory]);

  const handleDisconnectFolder = useCallback(async () => {
    await clearSavedDirectoryHandle();
    setDirHandle(null);
    setRememberedHandle(null);
    const localMaps = loadLocalMaps();
    setMaps(localMaps);
    if (localMaps.length > 0) {
      setActiveMapId(localMaps[0].id);
    }
  }, []);

  const handleSelectMap = useCallback((mapId: string) => {
    setActiveMapId(mapId);
    try {
      localStorage.setItem(LAST_MAP_STORAGE_KEY, mapId);
    } catch {
      // ignore
    }
  }, []);

  const handleCreateMap = useCallback(async () => {
    lastLocalWriteAtRef.current = Date.now();
    setSaving(true);
    try {
      const initialNodes: MindNode[] = [
        {
          nodeId: 'root',
          parentId: '',
          text: DEFAULT_ROOT_TEXT,
          orderIndex: 0,
          colorIndex: 0,
        },
      ];

      if (oneDriveAccountRef.current) {
        const existingNames = mapsRef.current
          .map((m) => m.fileName)
          .filter((n): n is string => Boolean(n));
        const created = await createMapInOneDrive(
          initialNodes,
          'BALANCED',
          defaultFileFormat,
          existingNames
        );
        setMaps((prev) => [created, ...prev]);
        setActiveMapId(created.id);
      } else if (dirHandleRef.current) {
        const created = await createMapInDirectory(
          dirHandleRef.current,
          initialNodes,
          'BALANCED',
          defaultFileFormat
        );
        setMaps((prev) => [created, ...prev]);
        setActiveMapId(created.id);
      } else {
        const created = createLocalMap(DEFAULT_ROOT_TEXT);
        setMaps((prev) => {
          const next = [created, ...prev];
          saveLocalMaps(next);
          return next;
        });
        setActiveMapId(created.id);
      }
    } finally {
      setSaving(false);
    }
  }, [defaultFileFormat]);

  const handleCreateMapFromNodes = useCallback(
    async (nodes: MindNode[], layoutMode: LayoutMode) => {
      lastLocalWriteAtRef.current = Date.now();
      setSaving(true);
      try {
        if (oneDriveAccountRef.current) {
          const existingNames = mapsRef.current
            .map((m) => m.fileName)
            .filter((n): n is string => Boolean(n));
          const created = await createMapInOneDrive(
            nodes,
            layoutMode,
            defaultFileFormat,
            existingNames
          );
          setMaps((prev) => [created, ...prev]);
          setActiveMapId(created.id);
        } else if (dirHandleRef.current) {
          const created = await createMapInDirectory(
            dirHandleRef.current,
            nodes,
            layoutMode,
            defaultFileFormat
          );
          setMaps((prev) => [created, ...prev]);
          setActiveMapId(created.id);
        } else {
          const created = createLocalMapWithNodes(nodes, layoutMode);
          setMaps((prev) => {
            const next = [created, ...prev];
            saveLocalMaps(next);
            return next;
          });
          setActiveMapId(created.id);
        }
      } finally {
        setSaving(false);
      }
    },
    [defaultFileFormat]
  );

  const handleDeleteMap = useCallback(
    async (mapId: string) => {
      lastLocalWriteAtRef.current = Date.now();
      setSaving(true);
      try {
        const target = mapsRef.current.find((m) => m.id === mapId);
        if (oneDriveAccountRef.current && target?.remoteItemId) {
          await deleteMapFromOneDrive(target.remoteItemId);
          const remaining = mapsRef.current.filter((m) => m.id !== mapId);
          if (remaining.length === 0) {
            const created = await createMapInOneDrive(
              [
                {
                  nodeId: 'root',
                  parentId: '',
                  text: DEFAULT_ROOT_TEXT,
                  orderIndex: 0,
                  colorIndex: 0,
                },
              ],
              'BALANCED',
              defaultFileFormat,
              []
            );
            setMaps([created]);
            setActiveMapId(created.id);
          } else {
            setMaps(remaining);
            if (activeMapId === mapId) {
              setActiveMapId(remaining[0].id);
            }
          }
        } else if (dirHandleRef.current && target?.fileName) {
          await deleteMapFromDirectory(dirHandleRef.current, target.fileName);
          const remaining = mapsRef.current.filter((m) => m.id !== mapId);
          if (remaining.length === 0) {
            const created = await createMapInDirectory(
              dirHandleRef.current,
              [
                {
                  nodeId: 'root',
                  parentId: '',
                  text: DEFAULT_ROOT_TEXT,
                  orderIndex: 0,
                  colorIndex: 0,
                },
              ],
              'BALANCED',
              defaultFileFormat
            );
            setMaps([created]);
            setActiveMapId(created.id);
          } else {
            setMaps(remaining);
            if (activeMapId === mapId) {
              setActiveMapId(remaining[0].id);
            }
          }
        } else {
          const remaining = mapsRef.current.filter((m) => m.id !== mapId);
          if (remaining.length === 0) {
            const created = createLocalMap(DEFAULT_ROOT_TEXT);
            saveLocalMaps([created]);
            setMaps([created]);
            setActiveMapId(created.id);
          } else {
            saveLocalMaps(remaining);
            setMaps(remaining);
            if (activeMapId === mapId) {
              setActiveMapId(remaining[0].id);
            }
          }
        }
      } finally {
        setSaving(false);
      }
    },
    [activeMapId, defaultFileFormat]
  );

  const handleRenameMap = useCallback(
    async (mapId: string, newNameInput: string): Promise<string> => {
      const target = mapsRef.current.find((m) => m.id === mapId);
      if (!target) {
        throw new Error('対象のマップが見つかりません');
      }

      const format = target.fileFormat ?? defaultFileFormat;
      const existingNames = mapsRef.current
        .map((m) => m.fileName)
        .filter((n): n is string => Boolean(n));

      lastLocalWriteAtRef.current = Date.now();
      setSaving(true);
      try {
        if (oneDriveAccountRef.current && target.remoteItemId) {
          const renamed = await renameMapInOneDrive(
            target.remoteItemId,
            target.fileName ?? `${target.title}.${format}`,
            newNameInput,
            format,
            existingNames
          );
          setMaps((prev) =>
            prev.map((m) =>
              m.id === mapId
                ? { ...m, fileName: renamed.fileName, updatedAt: renamed.updatedAt }
                : m
            )
          );
          return renamed.fileName;
        } else if (dirHandleRef.current && target.fileName) {
          const renamed = await renameMapInDirectory(
            dirHandleRef.current,
            target.fileName,
            newNameInput,
            format,
            target.rootNodeId,
            target.nodes,
            target.layoutMode,
            existingNames
          );
          setMaps((prev) =>
            prev.map((m) =>
              m.id === mapId
                ? {
                    ...m,
                    id: renamed.id,
                    fileName: renamed.fileName,
                    updatedAt: renamed.updatedAt,
                  }
                : m
            )
          );
          if (activeMapIdRef.current === mapId) {
            setActiveMapId(renamed.id);
            try {
              localStorage.setItem(LAST_MAP_STORAGE_KEY, renamed.id);
            } catch {
              // ignore
            }
          }
          return renamed.fileName;
        } else {
          const nextFileName = normalizeMapFileName(newNameInput, format);
          const collision = mapsRef.current.some(
            (m) =>
              m.id !== mapId &&
              m.fileName &&
              m.fileName.toLowerCase() === nextFileName.toLowerCase()
          );
          if (collision) {
            throw new Error(`「${nextFileName}」はすでに存在します`);
          }
          const now = new Date();
          setMaps((prev) => {
            const next = prev.map((m) =>
              m.id === mapId
                ? { ...m, fileName: nextFileName, fileFormat: format, updatedAt: now }
                : m
            );
            saveLocalMaps(next);
            return next;
          });
          return nextFileName;
        }
      } finally {
        setSaving(false);
      }
    },
    [defaultFileFormat]
  );

  const handlePersistMap = useCallback(
    async (
      mapId: string,
      rootNodeId: string,
      nodes: MindNode[],
      layoutMode: LayoutMode
    ) => {
      lastLocalWriteAtRef.current = Date.now();
      setSaving(true);
      try {
        const sanitized = sanitizeNodes(nodes, rootNodeId);
        const title = deriveTitleFromNodes(sanitized, rootNodeId);
        const now = new Date();

        if (oneDriveAccountRef.current) {
          const existing = mapsRef.current.find((m) => m.id === mapId);
          if (existing?.fileName || existing?.remoteItemId) {
            const savedMeta = await saveMapToOneDrive(
              existing.remoteItemId,
              existing.fileName ?? `${title}.${defaultFileFormat}`,
              existing.fileFormat ?? defaultFileFormat,
              rootNodeId,
              sanitized,
              layoutMode
            );
            setMaps((prev) =>
              prev.map((m) =>
                m.id === mapId
                  ? {
                      ...m,
                      title: savedMeta.title,
                      nodes: sanitized,
                      nodeCount: sanitized.length,
                      layoutMode,
                      updatedAt: savedMeta.updatedAt,
                      remoteItemId: savedMeta.remoteItemId || m.remoteItemId,
                      fileName: savedMeta.fileName || m.fileName,
                    }
                  : m
              )
            );
          }
        } else if (dirHandleRef.current) {
          const existing = mapsRef.current.find((m) => m.id === mapId);
          if (existing?.fileName) {
            const savedMeta = await saveMapToDirectory(
              dirHandleRef.current,
              existing.fileName,
              existing.fileFormat ?? defaultFileFormat,
              rootNodeId,
              sanitized,
              layoutMode
            );
            setMaps((prev) =>
              prev.map((m) =>
                m.id === mapId
                  ? {
                      ...m,
                      title: savedMeta.title,
                      nodes: sanitized,
                      nodeCount: sanitized.length,
                      layoutMode,
                      updatedAt: savedMeta.updatedAt,
                    }
                  : m
              )
            );
          }
        } else {
          setMaps((prev) => {
            const next = prev.map((m) =>
              m.id === mapId
                ? {
                    ...m,
                    title,
                    nodes: sanitized,
                    nodeCount: sanitized.length,
                    layoutMode,
                    updatedAt: now,
                  }
                : m
            );
            saveLocalMaps(next);
            return next;
          });
        }
      } finally {
        setSaving(false);
      }
    },
    [defaultFileFormat]
  );

  const activeMap = maps.find((m) => m.id === activeMapId) ?? maps[0];

  const handleOpenMapFromHome = useCallback(
    (mapId: string) => {
      handleSelectMap(mapId);
      setView('workspace');
    },
    [handleSelectMap]
  );

  const handleCreateMapFromHome = useCallback(async () => {
    await handleCreateMap();
    setView('workspace');
  }, [handleCreateMap]);

  const handleCreateMapFromNodesOnHome = useCallback(
    async (nodes: MindNode[]) => {
      await handleCreateMapFromNodes(nodes, 'BALANCED');
      setView('workspace');
    },
    [handleCreateMapFromNodes]
  );

  return (
    <>
      {view === 'home' ? (
        <HomeScreen
          maps={maps}
          lastActiveMapId={activeMapId}
          theme={theme}
          saving={saving}
          restoringCloud={restoringCloud}
          oneDriveConfigured={oneDriveConfigured}
          oneDriveRedirectUri={oneDriveRedirectUri}
          oneDriveAccount={oneDriveAccount}
          fsSupported={fsSupported}
          connectedFolderName={dirHandle?.name ?? null}
          rememberedFolderName={rememberedHandle?.name ?? null}
          defaultFileFormat={defaultFileFormat}
          incomingShare={incomingShare}
          onConsumeIncomingShare={clearIncomingShare}
          onChangeDefaultFileFormat={handleChangeDefaultFileFormat}
          onConnectOneDrive={handleConnectOneDrive}
          onReloadOneDrive={handleReloadOneDrive}
          onDisconnectOneDrive={handleDisconnectOneDrive}
          onConnectFolder={handleConnectFolder}
          onReconnectFolder={handleReconnectFolder}
          onReloadFolder={handleReloadFolder}
          onDisconnectFolder={handleDisconnectFolder}
          onOpenMap={handleOpenMapFromHome}
          onCreateMap={handleCreateMapFromHome}
          onCreateMapFromNodes={handleCreateMapFromNodesOnHome}
          onRenameMap={handleRenameMap}
          onDeleteMap={handleDeleteMap}
          onToggleTheme={toggleTheme}
        />
      ) : (
        <MindMapWorkspaceScreen
          maps={maps}
          activeMap={activeMap}
          theme={theme}
          saving={saving}
          oneDriveConfigured={oneDriveConfigured}
          oneDriveRedirectUri={oneDriveRedirectUri}
          oneDriveAccount={oneDriveAccount}
          fsSupported={fsSupported}
          connectedFolderName={dirHandle?.name ?? null}
          rememberedFolderName={rememberedHandle?.name ?? null}
          defaultFileFormat={defaultFileFormat}
          incomingShare={incomingShare}
          onConsumeIncomingShare={clearIncomingShare}
          onChangeDefaultFileFormat={handleChangeDefaultFileFormat}
          onConnectOneDrive={handleConnectOneDrive}
          onReloadOneDrive={handleReloadOneDrive}
          onDisconnectOneDrive={handleDisconnectOneDrive}
          onConnectFolder={handleConnectFolder}
          onReconnectFolder={handleReconnectFolder}
          onReloadFolder={handleReloadFolder}
          onDisconnectFolder={handleDisconnectFolder}
          onPersistMap={handlePersistMap}
          onSelectMap={handleSelectMap}
          onCreateMap={handleCreateMap}
          onCreateMapFromNodes={handleCreateMapFromNodes}
          onRenameMap={handleRenameMap}
          onDeleteMap={handleDeleteMap}
          onGoHome={() => setView('home')}
          onToggleTheme={toggleTheme}
        />
      )}
      <OfflineIndicator />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MindLeafApp />
    </ErrorBoundary>
  );
}
