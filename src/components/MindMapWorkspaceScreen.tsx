import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  FileText,
  Home,
  Maximize2,
  Undo2,
} from 'lucide-react';
import {
  DEFAULT_CHILD_TEXT,
  DEFAULT_ROOT_TEXT,
  MAX_NODES,
  MAX_UNDO_STEPS,
  type DropTarget,
  type LayoutMode,
  type LocalFileFormat,
  type MindMapDocument,
  type MindNode,
} from '../types/mindmap';
import { deriveTitleFromNodes } from '../services/localStorageRepository';
import {
  addChildNode,
  addSiblingNode,
  deleteNodeSubtree,
  moveNode,
  pasteSubtreeNodes,
  updateNodeText,
  updateNodeUrl,
} from '../utils/mindMapTree';
import {
  extractSubtreeForClipboard,
  hasStoredNodeClipboard,
  isClipboardStorageKey,
  resolveNodesToPaste,
  saveNodeClipboard,
} from '../utils/mindMapClipboard';
import { extractMarkdownNodeLink } from '../utils/nodeLink';
import { toggleWholeTextEmphasis } from '../utils/nodeTextFormatting';
import { computeMindMapLayout, rebalanceDepth1Sides } from '../utils/mindMapLayout';
import { useVisualViewportKeyboard } from '../hooks/useVisualViewportKeyboard';
import type { ThemeMode } from '../hooks/useTheme';
import {
  MindMapCanvas,
  type MindMapCanvasHandle,
  type NodeEditCursorMode,
} from './MindMapCanvas';
import { NodeActionDock } from './NodeActionDock';
import { NodeLinkDialog } from './NodeLinkDialog';
import { MapListSheet } from './MapListSheet';
import { MarkdownExportSheet, type MarkdownSheetTab } from './MarkdownExportSheet';
import type { IncomingSharePayload } from '../hooks/useIncomingShare';
import type { OneDriveAccount } from '../services/oneDriveAuth';

const BalancedLayoutIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <circle cx="12" cy="12" r="2.8" />
    <circle cx="4.5" cy="12" r="2.2" />
    <circle cx="19.5" cy="12" r="2.2" />
    <line x1="6.7" y1="12" x2="9.2" y2="12" />
    <line x1="14.8" y1="12" x2="17.3" y2="12" />
  </svg>
);

const RadialLayoutIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <circle cx="12" cy="12" r="2.6" />
    <circle cx="5" cy="5" r="2.1" />
    <circle cx="19" cy="5" r="2.1" />
    <circle cx="5" cy="19" r="2.1" />
    <circle cx="19" cy="19" r="2.1" />
    <line x1="6.5" y1="6.5" x2="10.15" y2="10.15" />
    <line x1="17.5" y1="6.5" x2="13.85" y2="10.15" />
    <line x1="6.5" y1="17.5" x2="10.15" y2="13.85" />
    <line x1="17.5" y1="17.5" x2="13.85" y2="13.85" />
  </svg>
);

interface MindMapWorkspaceScreenProps {
  maps: MindMapDocument[];
  activeMap: MindMapDocument;
  theme: ThemeMode;
  saving: boolean;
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
  onPersistMap: (
    mapId: string,
    rootNodeId: string,
    nodes: MindNode[],
    layoutMode: LayoutMode
  ) => Promise<void>;
  onSelectMap: (mapId: string) => void;
  onCreateMap: () => Promise<void>;
  onCreateMapFromNodes: (nodes: MindNode[], layoutMode: LayoutMode) => Promise<void>;
  onRenameMap: (mapId: string, newName: string) => Promise<string>;
  onDeleteMap: (mapId: string) => Promise<void>;
  onGoHome: () => void;
  onToggleTheme: () => void;
}

interface HistorySnapshot {
  nodes: MindNode[];
  layoutMode: LayoutMode;
  selectedNodeId: string;
}

export const MindMapWorkspaceScreen: React.FC<MindMapWorkspaceScreenProps> = ({
  maps,
  activeMap,
  theme,
  saving,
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
  onPersistMap,
  onSelectMap,
  onCreateMap,
  onCreateMapFromNodes,
  onRenameMap,
  onDeleteMap,
  onGoHome,
  onToggleTheme,
}) => {
  const canvasRef = useRef<MindMapCanvasHandle | null>(null);
  const { height: viewportHeight, keyboardInset } = useVisualViewportKeyboard();

  // Optimistic local state for zero-latency editing
  const [localNodes, setLocalNodes] = useState<MindNode[]>(activeMap.nodes);
  const [localLayoutMode, setLocalLayoutMode] = useState<LayoutMode>(activeMap.layoutMode);
  const [selectedNodeId, setSelectedNodeId] = useState<string>(activeMap.rootNodeId);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editCursorMode, setEditCursorMode] = useState<NodeEditCursorMode>('SELECT_ALL');
  const [hasEditedInSession, setHasEditedInSession] = useState<boolean>(
    activeMap.nodes.length > 1
  );

  // Undo stack (up to 25 steps)
  const [undoStack, setUndoStack] = useState<HistorySnapshot[]>([]);
  const preEditSnapshotRef = useRef<HistorySnapshot | null>(null);

  // Bottom sheets, dialogs & snackbar
  const [mapListOpen, setMapListOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [hasClipboard, setHasClipboard] = useState<boolean>(() => hasStoredNodeClipboard());
  const [markdownTab, setMarkdownTab] = useState<MarkdownSheetTab>('export');
  const [snackbar, setSnackbar] = useState<string | null>(null);
  const snackbarTimerRef = useRef<number | null>(null);

  // Keep cross-tab clipboard indicator synced when copying in another tab
  useEffect(() => {
    const syncClipboardState = () => setHasClipboard(hasStoredNodeClipboard());
    const handleStorage = (e: StorageEvent) => {
      if (isClipboardStorageKey(e.key)) {
        syncClipboardState();
      }
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', syncClipboardState);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', syncClipboardState);
    };
  }, []);

  // Automatically open Import tab when receiving shared OPML/Markdown from another Android app
  useEffect(() => {
    if (incomingShare && incomingShare.content.trim()) {
      setMapListOpen(false);
      setMarkdownTab('import');
      setExportOpen(true);
    }
  }, [incomingShare]);

  // Persistence debounce & dirty tracking
  const saveTimerRef = useRef<number | null>(null);
  const lastSavedJsonRef = useRef<string>('');
  const pendingLocalMutationRef = useRef<boolean>(false);
  const activeMapIdRef = useRef<string>(activeMap.id);

  const showSnackbar = useCallback((message: string) => {
    setSnackbar(message);
    if (snackbarTimerRef.current !== null) {
      window.clearTimeout(snackbarTimerRef.current);
    }
    snackbarTimerRef.current = window.setTimeout(() => {
      setSnackbar(null);
      snackbarTimerRef.current = null;
    }, 2600);
  }, []);

  // Synchronize incoming Firestore changes when switching maps or receiving remote updates
  useEffect(() => {
    const isMapSwitch = activeMapIdRef.current !== activeMap.id;
    activeMapIdRef.current = activeMap.id;

    if (isMapSwitch) {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      pendingLocalMutationRef.current = false;
      setLocalNodes(activeMap.nodes);
      setLocalLayoutMode(activeMap.layoutMode);
      setSelectedNodeId(activeMap.rootNodeId);
      setEditingNodeId(null);
      setUndoStack([]);
      preEditSnapshotRef.current = null;
      setHasEditedInSession(activeMap.nodes.length > 1);
      lastSavedJsonRef.current = JSON.stringify({
        nodes: activeMap.nodes,
        layoutMode: activeMap.layoutMode,
      });
      return;
    }

    // Avoid overwriting active in-place typing with stale snapshot echo
    if (!editingNodeId && !pendingLocalMutationRef.current) {
      const incomingSig = JSON.stringify({
        nodes: activeMap.nodes,
        layoutMode: activeMap.layoutMode,
      });
      if (incomingSig !== lastSavedJsonRef.current) {
        lastSavedJsonRef.current = incomingSig;
        setLocalNodes(activeMap.nodes);
        setLocalLayoutMode(activeMap.layoutMode);
        if (!activeMap.nodes.some((n) => n.nodeId === selectedNodeId)) {
          setSelectedNodeId(activeMap.rootNodeId);
        }
      }
    }
  }, [activeMap, editingNodeId, selectedNodeId]);

  const flushPersist = useCallback(
    (nodesToSave: MindNode[], modeToSave: LayoutMode, mapId: string, rootNodeId: string) => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      const sig = JSON.stringify({ nodes: nodesToSave, layoutMode: modeToSave });
      if (sig === lastSavedJsonRef.current) {
        pendingLocalMutationRef.current = false;
        return;
      }
      lastSavedJsonRef.current = sig;
      pendingLocalMutationRef.current = true;

      void onPersistMap(mapId, rootNodeId, nodesToSave, modeToSave)
        .catch(() => {
          showSnackbar('保存に失敗しました。通信状況をご確認ください。');
        })
        .finally(() => {
          pendingLocalMutationRef.current = false;
        });
    },
    [onPersistMap, showSnackbar]
  );

  const schedulePersist = useCallback(
    (nodesToSave: MindNode[], modeToSave: LayoutMode, immediate = false) => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      const targetMapId = activeMap.id;
      const targetRootId = activeMap.rootNodeId;

      if (immediate) {
        flushPersist(nodesToSave, modeToSave, targetMapId, targetRootId);
      } else {
        pendingLocalMutationRef.current = true;
        saveTimerRef.current = window.setTimeout(() => {
          flushPersist(nodesToSave, modeToSave, targetMapId, targetRootId);
        }, 550);
      }
    },
    [activeMap.id, activeMap.rootNodeId, flushPersist]
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      if (snackbarTimerRef.current !== null) {
        window.clearTimeout(snackbarTimerRef.current);
      }
    };
  }, []);

  const pushUndo = useCallback((snapshot: HistorySnapshot) => {
    setUndoStack((prev) => {
      const next = [...prev, snapshot];
      return next.length > MAX_UNDO_STEPS ? next.slice(next.length - MAX_UNDO_STEPS) : next;
    });
  }, []);

  const derivedTitle = useMemo(
    () => deriveTitleFromNodes(localNodes, activeMap.rootNodeId),
    [localNodes, activeMap.rootNodeId]
  );

  // Handlers for MindMapCanvas
  const handleSelectNode = useCallback((nodeId: string) => {
    setSelectedNodeId(nodeId);
  }, []);

  const handleStartEditing = useCallback(
    (nodeId: string, cursorMode: NodeEditCursorMode = 'SELECT_ALL') => {
      setSelectedNodeId(nodeId);
      setHasEditedInSession(true);
      if (editingNodeId !== nodeId) {
        preEditSnapshotRef.current = {
          nodes: localNodes,
          layoutMode: localLayoutMode,
          selectedNodeId,
        };
        setEditCursorMode(cursorMode);
        setEditingNodeId(nodeId);
      }
    },
    [editingNodeId, localLayoutMode, localNodes, selectedNodeId]
  );

  // Start editing by replacing the selected node's text from scratch (direct typing / native IME while selected)
  const handleStartOverwriteEditing = useCallback(
    (nodeId: string, initialText: string, syncFlush = false) => {
      preEditSnapshotRef.current = {
        nodes: localNodes,
        layoutMode: localLayoutMode,
        selectedNodeId: nodeId,
      };
      const replacedNodes = updateNodeText(localNodes, nodeId, initialText);
      const apply = () => {
        setSelectedNodeId(nodeId);
        setHasEditedInSession(true);
        setLocalNodes(replacedNodes);
        setEditCursorMode('CARET_END');
        setEditingNodeId(nodeId);
      };
      if (syncFlush) {
        flushSync(apply);
      } else {
        apply();
      }
      schedulePersist(replacedNodes, localLayoutMode, false);
    },
    [localLayoutMode, localNodes, schedulePersist]
  );

  const handleChangeNodeText = useCallback(
    (nodeId: string, text: string) => {
      setHasEditedInSession(true);
      setLocalNodes((prev) => {
        const next = updateNodeText(prev, nodeId, text);
        schedulePersist(next, localLayoutMode, false);
        return next;
      });
    },
    [localLayoutMode, schedulePersist]
  );

  const finalizeEditedNode = useCallback(
    (nodes: MindNode[], nodeId: string, finalText?: string): MindNode[] => {
      let next = finalText !== undefined ? updateNodeText(nodes, nodeId, finalText) : nodes;
      const editedNode = next.find((n) => n.nodeId === nodeId);
      if (!editedNode) return next;

      // Support power users typing `[label](url)` or `[label](10.xxxx/...)` directly into a node
      const parsedLink = extractMarkdownNodeLink(editedNode.text);
      if (parsedLink.url && parsedLink.text) {
        next = updateNodeText(next, nodeId, parsedLink.text);
        next = updateNodeUrl(next, nodeId, parsedLink.url);
        return next;
      }

      if (editedNode.text.trim().length === 0) {
        const fallback = nodeId === activeMap.rootNodeId ? DEFAULT_ROOT_TEXT : DEFAULT_CHILD_TEXT;
        next = updateNodeText(next, nodeId, fallback);
      }
      return next;
    },
    [activeMap.rootNodeId]
  );

  const handleCommitEditing = useCallback(
    (finalText?: string) => {
      if (!editingNodeId) return;
      const editedId = editingNodeId;
      setEditingNodeId(null);

      const finalizedNodes = finalizeEditedNode(localNodes, editedId, finalText);

      if (finalizedNodes !== localNodes) {
        setLocalNodes(finalizedNodes);
      }

      const pre = preEditSnapshotRef.current;
      preEditSnapshotRef.current = null;
      if (pre && JSON.stringify(pre.nodes) !== JSON.stringify(finalizedNodes)) {
        pushUndo(pre);
      }

      schedulePersist(finalizedNodes, localLayoutMode, true);
    },
    [
      editingNodeId,
      finalizeEditedNode,
      localLayoutMode,
      localNodes,
      pushUndo,
      schedulePersist,
    ]
  );

  // Commit active edit and immediately create a child node (for Tab key while editing)
  const handleCommitAndAddChild = useCallback(
    (finalText?: string) => {
      const parentId = editingNodeId ?? selectedNodeId;
      const finalizedNodes = editingNodeId
        ? finalizeEditedNode(localNodes, editingNodeId, finalText)
        : localNodes;

      const pre = preEditSnapshotRef.current;
      preEditSnapshotRef.current = null;
      if (pre && JSON.stringify(pre.nodes) !== JSON.stringify(finalizedNodes)) {
        pushUndo(pre);
      }

      if (finalizedNodes.length >= MAX_NODES) {
        setEditingNodeId(null);
        setLocalNodes(finalizedNodes);
        schedulePersist(finalizedNodes, localLayoutMode, true);
        showSnackbar(`ノード数は最大 ${MAX_NODES} 個までです`);
        return;
      }

      pushUndo({
        nodes: finalizedNodes,
        layoutMode: localLayoutMode,
        selectedNodeId: parentId,
      });

      const res = addChildNode(finalizedNodes, activeMap.rootNodeId, parentId);
      if (!res) {
        setEditingNodeId(null);
        setLocalNodes(finalizedNodes);
        schedulePersist(finalizedNodes, localLayoutMode, true);
        return;
      }

      setHasEditedInSession(true);
      setLocalNodes(res.nodes);
      setSelectedNodeId(res.newNodeId);
      setEditCursorMode('SELECT_ALL');
      setEditingNodeId(res.newNodeId);
      schedulePersist(res.nodes, localLayoutMode, true);
    },
    [
      activeMap.rootNodeId,
      editingNodeId,
      finalizeEditedNode,
      localLayoutMode,
      localNodes,
      pushUndo,
      schedulePersist,
      selectedNodeId,
      showSnackbar,
    ]
  );

  // Commit active edit and immediately create a sibling node (for Enter key while editing)
  const handleCommitAndAddSibling = useCallback(
    (finalText?: string) => {
      const currentId = editingNodeId ?? selectedNodeId;
      const finalizedNodes = editingNodeId
        ? finalizeEditedNode(localNodes, editingNodeId, finalText)
        : localNodes;

      const pre = preEditSnapshotRef.current;
      preEditSnapshotRef.current = null;
      if (pre && JSON.stringify(pre.nodes) !== JSON.stringify(finalizedNodes)) {
        pushUndo(pre);
      }

      // Root node has no siblings: simply commit and exit editing
      if (currentId === activeMap.rootNodeId) {
        setEditingNodeId(null);
        if (finalizedNodes !== localNodes) {
          setLocalNodes(finalizedNodes);
        }
        schedulePersist(finalizedNodes, localLayoutMode, true);
        return;
      }

      if (finalizedNodes.length >= MAX_NODES) {
        setEditingNodeId(null);
        setLocalNodes(finalizedNodes);
        schedulePersist(finalizedNodes, localLayoutMode, true);
        showSnackbar(`ノード数は最大 ${MAX_NODES} 個までです`);
        return;
      }

      pushUndo({
        nodes: finalizedNodes,
        layoutMode: localLayoutMode,
        selectedNodeId: currentId,
      });

      const res = addSiblingNode(finalizedNodes, activeMap.rootNodeId, currentId);
      if (!res) {
        setEditingNodeId(null);
        setLocalNodes(finalizedNodes);
        schedulePersist(finalizedNodes, localLayoutMode, true);
        return;
      }

      setHasEditedInSession(true);
      setLocalNodes(res.nodes);
      setSelectedNodeId(res.newNodeId);
      setEditCursorMode('SELECT_ALL');
      setEditingNodeId(res.newNodeId);
      schedulePersist(res.nodes, localLayoutMode, true);
    },
    [
      activeMap.rootNodeId,
      editingNodeId,
      finalizeEditedNode,
      localLayoutMode,
      localNodes,
      pushUndo,
      schedulePersist,
      selectedNodeId,
      showSnackbar,
    ]
  );

  const handleOpenLinkDialog = useCallback(() => {
    if (editingNodeId) {
      handleCommitEditing();
    }
    setLinkDialogOpen(true);
  }, [editingNodeId, handleCommitEditing]);

  const handleSaveNodeLink = useCallback(
    (url: string | null) => {
      const target = localNodes.find((n) => n.nodeId === selectedNodeId);
      if (!target) return;
      if ((target.url ?? null) === url) return;

      pushUndo({
        nodes: localNodes,
        layoutMode: localLayoutMode,
        selectedNodeId,
      });

      const nextNodes = updateNodeUrl(localNodes, selectedNodeId, url);
      setHasEditedInSession(true);
      setLocalNodes(nextNodes);
      schedulePersist(nextNodes, localLayoutMode, true);
      showSnackbar(url ? 'リンクを設定しました' : 'リンクを解除しました');
    },
    [localLayoutMode, localNodes, pushUndo, schedulePersist, selectedNodeId, showSnackbar]
  );

  // Copy / Cut / Paste selected node & subtree (works across different maps and tabs)
  const handleCopyNode = useCallback(() => {
    if (editingNodeId) {
      handleCommitEditing();
    }
    const payload = extractSubtreeForClipboard(localNodes, selectedNodeId);
    if (!payload) return;
    saveNodeClipboard(payload);
    setHasClipboard(true);
    const label = payload.nodes[0]?.text.trim() || DEFAULT_CHILD_TEXT;
    const shortLabel = label.length > 18 ? `${label.slice(0, 18)}…` : label;
    showSnackbar(
      payload.nodes.length > 1
        ? `「${shortLabel}」ほか計 ${payload.nodes.length} 個のノードをコピーしました`
        : `「${shortLabel}」をコピーしました`
    );
  }, [editingNodeId, handleCommitEditing, localNodes, selectedNodeId, showSnackbar]);

  const handleCutNode = useCallback(() => {
    if (editingNodeId) {
      handleCommitEditing();
    }
    const payload = extractSubtreeForClipboard(localNodes, selectedNodeId);
    if (!payload) return;
    saveNodeClipboard(payload);
    setHasClipboard(true);

    if (selectedNodeId === activeMap.rootNodeId) {
      showSnackbar('メインテーマをコピーしました（削除はされません）');
      return;
    }

    const snapshot: HistorySnapshot = {
      nodes: localNodes,
      layoutMode: localLayoutMode,
      selectedNodeId,
    };
    const res = deleteNodeSubtree(localNodes, activeMap.rootNodeId, selectedNodeId);
    if (!res) return;

    pushUndo(snapshot);
    setEditingNodeId(null);
    preEditSnapshotRef.current = null;
    setLocalNodes(res.nodes);
    setSelectedNodeId(res.nextSelectedId);
    schedulePersist(res.nodes, localLayoutMode, true);
    showSnackbar(
      payload.nodes.length > 1
        ? `${payload.nodes.length} 個のノードを切り取りました`
        : 'ノードを切り取りました'
    );
  }, [
    activeMap.rootNodeId,
    editingNodeId,
    handleCommitEditing,
    localLayoutMode,
    localNodes,
    pushUndo,
    schedulePersist,
    selectedNodeId,
    showSnackbar,
  ]);

  const handlePasteWithExternalText = useCallback(
    (externalText?: string | null) => {
      if (editingNodeId) {
        handleCommitEditing();
      }
      const clipboardNodes = resolveNodesToPaste(externalText);
      if (!clipboardNodes || clipboardNodes.length === 0) {
        showSnackbar('貼り付けできるノードがありません');
        return;
      }

      if (localNodes.length >= MAX_NODES) {
        showSnackbar(`ノード数は最大 ${MAX_NODES} 個までです`);
        return;
      }

      const res = pasteSubtreeNodes(
        localNodes,
        activeMap.rootNodeId,
        selectedNodeId,
        clipboardNodes
      );
      if (!res) {
        showSnackbar('ノードの貼り付けに失敗しました');
        return;
      }

      pushUndo({
        nodes: localNodes,
        layoutMode: localLayoutMode,
        selectedNodeId,
      });

      setHasEditedInSession(true);
      setLocalNodes(res.nodes);
      const focusNodeId = res.pastedRootIds[0] ?? selectedNodeId;
      setSelectedNodeId(focusNodeId);
      schedulePersist(res.nodes, localLayoutMode, true);
      requestAnimationFrame(() => {
        canvasRef.current?.ensureNodeVisible(focusNodeId);
        canvasRef.current?.focusStandbyEditor();
      });

      if (res.truncated) {
        showSnackbar(`${res.pastedCount} 個を貼り付けました（上限 ${MAX_NODES} 個まで）`);
      } else if (res.pastedCount > 1) {
        showSnackbar(`${res.pastedCount} 個のノードを貼り付けました`);
      } else {
        showSnackbar('ノードを貼り付けました');
      }
    },
    [
      activeMap.rootNodeId,
      editingNodeId,
      handleCommitEditing,
      localLayoutMode,
      localNodes,
      pushUndo,
      schedulePersist,
      selectedNodeId,
      showSnackbar,
    ]
  );

  const handlePasteFromButton = useCallback(async () => {
    let externalText: string | null = null;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      try {
        externalText = await navigator.clipboard.readText();
      } catch {
        // Fallback smoothly to cross-map localStorage clipboard when OS clipboard read isn't permitted
      }
    }
    handlePasteWithExternalText(externalText);
  }, [handlePasteWithExternalText]);

  // 3 Core Actions (NodeActionDock)
  const handleAddSibling = useCallback(() => {
    if (selectedNodeId === activeMap.rootNodeId) return;
    if (localNodes.length >= MAX_NODES) {
      showSnackbar(`ノード数は最大 ${MAX_NODES} 個までです`);
      return;
    }

    const snapshot: HistorySnapshot = {
      nodes: localNodes,
      layoutMode: localLayoutMode,
      selectedNodeId,
    };

    const res = addSiblingNode(localNodes, activeMap.rootNodeId, selectedNodeId);
    if (!res) return;

    pushUndo(snapshot);
    setHasEditedInSession(true);
    setLocalNodes(res.nodes);
    setSelectedNodeId(res.newNodeId);
    preEditSnapshotRef.current = null;
    setEditCursorMode('SELECT_ALL');
    setEditingNodeId(res.newNodeId);
    schedulePersist(res.nodes, localLayoutMode, true);
  }, [
    activeMap.rootNodeId,
    localLayoutMode,
    localNodes,
    pushUndo,
    schedulePersist,
    selectedNodeId,
    showSnackbar,
  ]);

  const handleAddChild = useCallback(() => {
    if (localNodes.length >= MAX_NODES) {
      showSnackbar(`ノード数は最大 ${MAX_NODES} 個までです`);
      return;
    }

    const snapshot: HistorySnapshot = {
      nodes: localNodes,
      layoutMode: localLayoutMode,
      selectedNodeId,
    };

    const res = addChildNode(localNodes, activeMap.rootNodeId, selectedNodeId);
    if (!res) return;

    pushUndo(snapshot);
    setHasEditedInSession(true);
    setLocalNodes(res.nodes);
    setSelectedNodeId(res.newNodeId);
    preEditSnapshotRef.current = null;
    setEditCursorMode('SELECT_ALL');
    setEditingNodeId(res.newNodeId);
    schedulePersist(res.nodes, localLayoutMode, true);
  }, [
    activeMap.rootNodeId,
    localLayoutMode,
    localNodes,
    pushUndo,
    schedulePersist,
    selectedNodeId,
    showSnackbar,
  ]);

  const handleDeleteSelected = useCallback(() => {
    if (selectedNodeId === activeMap.rootNodeId) return;

    const snapshot: HistorySnapshot = {
      nodes: localNodes,
      layoutMode: localLayoutMode,
      selectedNodeId,
    };

    const res = deleteNodeSubtree(localNodes, activeMap.rootNodeId, selectedNodeId);
    if (!res) return;

    pushUndo(snapshot);
    setEditingNodeId(null);
    preEditSnapshotRef.current = null;
    setLocalNodes(res.nodes);
    setSelectedNodeId(res.nextSelectedId);
    schedulePersist(res.nodes, localLayoutMode, true);
    showSnackbar('ノードを削除しました');
  }, [
    activeMap.rootNodeId,
    localLayoutMode,
    localNodes,
    pushUndo,
    schedulePersist,
    selectedNodeId,
    showSnackbar,
  ]);

  const handleToggleEmphasis = useCallback(() => {
    const target = localNodes.find((n) => n.nodeId === selectedNodeId);
    if (!target) return;
    const nextText = toggleWholeTextEmphasis(target.text);
    if (nextText === target.text) return;

    pushUndo({
      nodes: localNodes,
      layoutMode: localLayoutMode,
      selectedNodeId,
    });
    setHasEditedInSession(true);
    const nextNodes = updateNodeText(localNodes, selectedNodeId, nextText);
    setLocalNodes(nextNodes);
    schedulePersist(nextNodes, localLayoutMode, true);
  }, [localLayoutMode, localNodes, pushUndo, schedulePersist, selectedNodeId]);

  const handleMoveNode = useCallback(
    (draggedNodeId: string, dropTarget: DropTarget) => {
      const snapshot: HistorySnapshot = {
        nodes: localNodes,
        layoutMode: localLayoutMode,
        selectedNodeId,
      };
      const nextNodes = moveNode(localNodes, activeMap.rootNodeId, draggedNodeId, dropTarget);
      if (!nextNodes) return;

      pushUndo(snapshot);
      setHasEditedInSession(true);
      setLocalNodes(nextNodes);
      setSelectedNodeId(draggedNodeId);
      schedulePersist(nextNodes, localLayoutMode, true);
    },
    [activeMap.rootNodeId, localLayoutMode, localNodes, pushUndo, schedulePersist, selectedNodeId]
  );

  const handleToggleLayoutMode = useCallback(() => {
    const nextMode: LayoutMode = localLayoutMode === 'BALANCED' ? 'RADIAL' : 'BALANCED';
    const nextNodes =
      nextMode === 'BALANCED'
        ? rebalanceDepth1Sides(localNodes, activeMap.rootNodeId)
        : localNodes;

    pushUndo({
      nodes: localNodes,
      layoutMode: localLayoutMode,
      selectedNodeId,
    });
    setLocalNodes(nextNodes);
    setLocalLayoutMode(nextMode);
    schedulePersist(nextNodes, nextMode, true);
    showSnackbar(nextMode === 'RADIAL' ? '放射状モードに切替' : '左右バランス配置に切替');
    requestAnimationFrame(() => canvasRef.current?.fitToScreen(true));
  }, [
    activeMap.rootNodeId,
    localLayoutMode,
    localNodes,
    pushUndo,
    schedulePersist,
    selectedNodeId,
    showSnackbar,
  ]);

  const handleImportReplaceCurrent = useCallback(
    (importedNodes: MindNode[]) => {
      pushUndo({
        nodes: localNodes,
        layoutMode: localLayoutMode,
        selectedNodeId,
      });
      setEditingNodeId(null);
      preEditSnapshotRef.current = null;
      setHasEditedInSession(true);
      // Normalize imported root nodeId to activeMap.rootNodeId if different
      const rootId = activeMap.rootNodeId;
      const normalized =
        rootId === 'root'
          ? importedNodes
          : importedNodes.map((n) => ({
              ...n,
              nodeId: n.nodeId === 'root' ? rootId : n.nodeId,
              parentId: n.parentId === 'root' ? rootId : n.parentId,
            }));
      setLocalNodes(normalized);
      setSelectedNodeId(rootId);
      schedulePersist(normalized, localLayoutMode, true);
      requestAnimationFrame(() => canvasRef.current?.fitToScreen(true));
    },
    [activeMap.rootNodeId, localLayoutMode, localNodes, pushUndo, schedulePersist, selectedNodeId]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, prev.length - 1));
    setEditingNodeId(null);
    preEditSnapshotRef.current = null;
    setLocalNodes(last.nodes);
    setLocalLayoutMode(last.layoutMode);
    setSelectedNodeId(last.selectedNodeId);
    schedulePersist(last.nodes, last.layoutMode, true);
    showSnackbar('操作を元に戻しました');
  }, [schedulePersist, showSnackbar, undoStack]);

  // Shared spatial lookup for arrow-key navigation (supports BALANCED and 360° RADIAL modes)
  const findArrowTargetNodeId = useCallback(
    (
      nodesToSearch: MindNode[],
      fromNodeId: string,
      direction: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT'
    ): string | null => {
      const layout = computeMindMapLayout(nodesToSearch, activeMap.rootNodeId, localLayoutMode);
      const cur = layout.nodeMap.get(fromNodeId);
      if (!cur) return null;

      if (localLayoutMode === 'RADIAL') {
        const curCenterX = cur.x + cur.width / 2;
        const curCenterY = cur.y + cur.height / 2;
        const vx = direction === 'RIGHT' ? 1 : direction === 'LEFT' ? -1 : 0;
        const vy = direction === 'DOWN' ? 1 : direction === 'UP' ? -1 : 0;

        const pickBestInCone = (
          candidates: typeof layout.nodes,
          minCos: number
        ): (typeof layout.nodes)[number] | null => {
          let best: (typeof layout.nodes)[number] | null = null;
          let bestScore = Infinity;
          for (const item of candidates) {
            if (item.node.nodeId === cur.node.nodeId) continue;
            const dx = item.x + item.width / 2 - curCenterX;
            const dy = item.y + item.height / 2 - curCenterY;
            const dist = Math.hypot(dx, dy);
            if (dist < 1) continue;
            const proj = dx * vx + dy * vy;
            if (proj <= 2) continue;
            const cos = proj / dist;
            if (cos < minCos) continue;
            const score = dist * (1 + 1.35 * (1 - cos));
            if (score < bestScore) {
              bestScore = score;
              best = item;
            }
          }
          return best;
        };

        // Prefer direct graph neighbors (parent, children, siblings) in the chosen direction first
        const directNeighbors = layout.nodes.filter(
          (n) =>
            n.node.nodeId !== cur.node.nodeId &&
            (n.node.nodeId === cur.node.parentId ||
              n.node.parentId === cur.node.nodeId ||
              (cur.depth > 0 && n.node.parentId === cur.node.parentId))
        );

        const target =
          pickBestInCone(directNeighbors, 0.38) ??
          pickBestInCone(layout.nodes, 0.45) ??
          pickBestInCone(layout.nodes, 0.05);
        return target ? target.node.nodeId : null;
      }

      const curCenterY = cur.y + cur.height / 2;
      const pickClosestByY = (candidates: typeof layout.nodes) => {
        if (candidates.length === 0) return null;
        return candidates.reduce((best, item) => {
          const bestDist = Math.abs(best.y + best.height / 2 - curCenterY);
          const itemDist = Math.abs(item.y + item.height / 2 - curCenterY);
          return itemDist < bestDist ? item : best;
        });
      };

      const childrenOfCur = layout.nodes.filter((n) => n.node.parentId === cur.node.nodeId);
      let nextNode: (typeof layout.nodes)[number] | null = null;

      if (direction === 'RIGHT') {
        if (cur.depth === 0) {
          nextNode = pickClosestByY(childrenOfCur.filter((c) => c.side === 'RIGHT'));
        } else if (cur.side === 'RIGHT') {
          nextNode = pickClosestByY(childrenOfCur);
        } else {
          // LEFT side in BALANCED mode: right moves inward to parent
          nextNode = layout.nodeMap.get(cur.node.parentId) ?? null;
        }
      } else if (direction === 'LEFT') {
        if (cur.depth === 0) {
          nextNode = pickClosestByY(childrenOfCur.filter((c) => c.side === 'LEFT'));
        } else if (cur.side === 'LEFT') {
          nextNode = pickClosestByY(childrenOfCur);
        } else {
          // RIGHT side: left moves inward to parent
          nextNode = layout.nodeMap.get(cur.node.parentId) ?? null;
        }
      } else {
        // UP / DOWN: navigate siblings first, then nearest node on the same side & depth
        if (cur.depth > 0) {
          const siblings = layout.nodes
            .filter(
              (n) =>
                n.node.parentId === cur.node.parentId &&
                n.side === cur.side
            )
            .sort((a, b) => a.y - b.y);
          const idx = siblings.findIndex((n) => n.node.nodeId === cur.node.nodeId);

          if (direction === 'UP' && idx > 0) {
            nextNode = siblings[idx - 1];
          } else if (direction === 'DOWN' && idx >= 0 && idx < siblings.length - 1) {
            nextNode = siblings[idx + 1];
          } else {
            // Walk smoothly to nearest node on the same side & depth across adjacent branches
            const sameColumn = layout.nodes
              .filter(
                (n) =>
                  n.side === cur.side &&
                  n.depth === cur.depth &&
                  n.node.nodeId !== cur.node.nodeId &&
                  (direction === 'UP'
                    ? n.y + n.height / 2 < curCenterY - 1
                    : n.y + n.height / 2 > curCenterY + 1)
              )
              .sort((a, b) =>
                direction === 'UP'
                  ? b.y + b.height / 2 - (a.y + a.height / 2)
                  : a.y + a.height / 2 - (b.y + b.height / 2)
              );
            nextNode = sameColumn[0] ?? null;
          }
        }
      }

      return nextNode ? nextNode.node.nodeId : null;
    },
    [activeMap.rootNodeId, localLayoutMode]
  );

  // Arrow-key navigation between nodes when selected
  const handleArrowNavigate = useCallback(
    (direction: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT') => {
      const nextNodeId = findArrowTargetNodeId(localNodes, selectedNodeId, direction);
      if (nextNodeId) {
        setSelectedNodeId(nextNodeId);
        requestAnimationFrame(() => {
          canvasRef.current?.ensureNodeVisible(nextNodeId);
        });
      }
    },
    [findArrowTargetNodeId, localNodes, selectedNodeId]
  );

  // Arrow-key navigation from text boundaries while editing a node
  const handleCommitAndNavigate = useCallback(
    (direction: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT', finalText?: string): boolean => {
      if (!editingNodeId) return false;
      const editedId = editingNodeId;

      const finalizedNodes = finalizeEditedNode(localNodes, editedId, finalText);

      const nextNodeId = findArrowTargetNodeId(finalizedNodes, editedId, direction);
      if (!nextNodeId) {
        return false;
      }

      setEditingNodeId(null);
      if (finalizedNodes !== localNodes) {
        setLocalNodes(finalizedNodes);
      }

      const pre = preEditSnapshotRef.current;
      preEditSnapshotRef.current = null;
      if (pre && JSON.stringify(pre.nodes) !== JSON.stringify(finalizedNodes)) {
        pushUndo(pre);
      }

      schedulePersist(finalizedNodes, localLayoutMode, true);
      setSelectedNodeId(nextNodeId);
      requestAnimationFrame(() => {
        canvasRef.current?.ensureNodeVisible(nextNodeId);
      });
      return true;
    },
    [
      editingNodeId,
      finalizeEditedNode,
      findArrowTargetNodeId,
      localLayoutMode,
      localNodes,
      pushUndo,
      schedulePersist,
    ]
  );

  // Delete currently edited node when Backspace/Delete is pressed on empty text
  const handleDeleteEmptyNode = useCallback((): boolean => {
    if (!editingNodeId || editingNodeId === activeMap.rootNodeId) return false;
    const targetId = editingNodeId;

    const snapshot: HistorySnapshot = preEditSnapshotRef.current ?? {
      nodes: localNodes,
      layoutMode: localLayoutMode,
      selectedNodeId: targetId,
    };

    const res = deleteNodeSubtree(localNodes, activeMap.rootNodeId, targetId);
    if (!res) return false;

    preEditSnapshotRef.current = null;
    pushUndo(snapshot);
    setEditingNodeId(null);
    setLocalNodes(res.nodes);
    setSelectedNodeId(res.nextSelectedId);
    schedulePersist(res.nodes, localLayoutMode, true);
    showSnackbar('ノードを削除しました');
    return true;
  }, [
    activeMap.rootNodeId,
    editingNodeId,
    localLayoutMode,
    localNodes,
    pushUndo,
    schedulePersist,
    showSnackbar,
  ]);

  // Helpful keyboard shortcuts for desktop PWA users
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (mapListOpen || exportOpen || linkDialogOpen) return;

      const targetEl = e.target as HTMLElement | null;
      const isStandbyEditor = targetEl?.dataset?.standbyEditor === 'true';
      const isFormControl =
        targetEl &&
        !isStandbyEditor &&
        (targetEl.tagName === 'INPUT' ||
          targetEl.tagName === 'TEXTAREA' ||
          targetEl.tagName === 'SELECT' ||
          targetEl.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (!editingNodeId && !isFormControl) {
          e.preventDefault();
          handleUndo();
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !e.shiftKey) {
        if (!isFormControl) {
          e.preventDefault();
          handleOpenLinkDialog();
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && !e.shiftKey) {
        if (!editingNodeId && !isFormControl) {
          const selection = window.getSelection?.()?.toString() ?? '';
          if (!selection) {
            e.preventDefault();
            handleCopyNode();
          }
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'x' && !e.shiftKey) {
        if (!editingNodeId && !isFormControl) {
          e.preventDefault();
          handleCutNode();
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b' && !e.shiftKey) {
        if (!editingNodeId && !isFormControl) {
          e.preventDefault();
          handleToggleEmphasis();
        }
        return;
      }

      if (editingNodeId || isFormControl) return;

      // Clear focus from toolbar buttons when driving the canvas via keyboard
      const activeEl = document.activeElement as HTMLElement | null;
      const blurToolbarFocus = () => {
        if (activeEl && activeEl.tagName === 'BUTTON') {
          activeEl.blur();
        }
      };

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        blurToolbarFocus();
        handleArrowNavigate('UP');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        blurToolbarFocus();
        handleArrowNavigate('DOWN');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        blurToolbarFocus();
        handleArrowNavigate('LEFT');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        blurToolbarFocus();
        handleArrowNavigate('RIGHT');
      } else if (e.key === 'Tab') {
        e.preventDefault();
        blurToolbarFocus();
        handleAddChild();
      } else if (e.key === 'F2' || e.key === ' ') {
        e.preventDefault();
        blurToolbarFocus();
        handleStartEditing(selectedNodeId, 'CARET_END');
      } else if (e.key === 'Enter') {
        e.preventDefault();
        blurToolbarFocus();
        if (selectedNodeId === activeMap.rootNodeId) {
          handleStartEditing(selectedNodeId, 'CARET_END');
        } else {
          handleAddSibling();
        }
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedNodeId !== activeMap.rootNodeId) {
          e.preventDefault();
          blurToolbarFocus();
          handleDeleteSelected();
        }
      } else if (!isStandbyEditor && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // Fallback when standby IME editor isn't focused (e.g. focus was on a toolbar button)
        const isImeStart = e.key === 'Process' || e.keyCode === 229 || e.isComposing;
        const isPrintableKeyCode =
          !e.code ||
          /^Key[A-Z]$/.test(e.code) ||
          /^Digit[0-9]$/.test(e.code) ||
          /^Numpad(?:[0-9]|Decimal|Add|Subtract|Multiply|Divide)$/.test(e.code) ||
          [
            'Minus',
            'Equal',
            'BracketLeft',
            'BracketRight',
            'Backslash',
            'Semicolon',
            'Quote',
            'Comma',
            'Period',
            'Slash',
            'IntlRo',
            'IntlYen',
          ].includes(e.code);

        if (isImeStart && isPrintableKeyCode) {
          blurToolbarFocus();
          handleStartOverwriteEditing(selectedNodeId, '', true);
        } else if (!isImeStart && e.key.length === 1) {
          e.preventDefault();
          blurToolbarFocus();
          handleStartOverwriteEditing(selectedNodeId, e.key, true);
        }
      }
    };

    const handlePaste = (e: ClipboardEvent) => {
      if (mapListOpen || exportOpen || linkDialogOpen || editingNodeId) return;
      const targetEl = e.target as HTMLElement | null;
      const isStandbyEditor = targetEl?.dataset?.standbyEditor === 'true';
      const isFormControl =
        targetEl &&
        !isStandbyEditor &&
        (targetEl.tagName === 'INPUT' ||
          targetEl.tagName === 'TEXTAREA' ||
          targetEl.tagName === 'SELECT' ||
          targetEl.isContentEditable);
      if (isFormControl) return;

      e.preventDefault();
      const text = e.clipboardData?.getData('text/plain') ?? '';
      handlePasteWithExternalText(text);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('paste', handlePaste);
    };
  }, [
    activeMap.rootNodeId,
    editingNodeId,
    exportOpen,
    handleAddChild,
    handleAddSibling,
    handleArrowNavigate,
    handleCopyNode,
    handleCutNode,
    handleDeleteSelected,
    handleToggleEmphasis,
    handleOpenLinkDialog,
    handlePasteWithExternalText,
    handleStartEditing,
    handleStartOverwriteEditing,
    handleUndo,
    linkDialogOpen,
    mapListOpen,
    selectedNodeId,
  ]);

  const isRootSelected = selectedNodeId === activeMap.rootNodeId;
  const selectedNode = useMemo(
    () => localNodes.find((n) => n.nodeId === selectedNodeId) ?? localNodes[0],
    [localNodes, selectedNodeId]
  );
  const showOnboardingHint = localNodes.length <= 1 && !hasEditedInSession && !editingNodeId;
  const layoutLabel = localLayoutMode === 'RADIAL' ? '放射状' : '左右バランス';

  return (
    <div className="relative h-full w-full overflow-hidden bg-white dark:bg-[#111614]">
      {/* Full-screen dot-grid canvas */}
      <MindMapCanvas
        ref={canvasRef}
        mapId={activeMap.id}
        nodes={localNodes}
        rootNodeId={activeMap.rootNodeId}
        layoutMode={localLayoutMode}
        selectedNodeId={selectedNodeId}
        editingNodeId={editingNodeId}
        editCursorMode={editCursorMode}
        imeStandbyEnabled={!mapListOpen && !exportOpen && !linkDialogOpen}
        keyboardInset={keyboardInset}
        viewportHeight={viewportHeight}
        isDark={theme === 'dark'}
        onSelectNode={handleSelectNode}
        onStartEditing={handleStartEditing}
        onStartOverwriteEditing={(nodeId, initialText) =>
          handleStartOverwriteEditing(nodeId, initialText, false)
        }
        onChangeNodeText={handleChangeNodeText}
        onCommitEditing={handleCommitEditing}
        onCommitAndAddChild={handleCommitAndAddChild}
        onCommitAndAddSibling={handleCommitAndAddSibling}
        onCommitAndNavigate={handleCommitAndNavigate}
        onDeleteEmptyNode={handleDeleteEmptyNode}
        onMoveNode={handleMoveNode}
      />

      {/* Top Floating Toolbar (compact, single-row, <=15% mobile height) */}
      <header className="safe-top pointer-events-none fixed inset-x-0 top-0 z-30 flex justify-center px-3 pt-3 sm:px-4">
        <div className="pointer-events-auto flex h-[54px] w-full max-w-4xl items-center justify-between gap-2 rounded-2xl border border-[#DCE6DF] dark:border-[#2A3832] bg-white/92 dark:bg-[#19211E]/92 px-2 shadow-[0_6px_24px_rgba(23,33,29,0.08)] dark:shadow-[0_6px_24px_rgba(0,0,0,0.4)] backdrop-blur-md">
          {/* Left: Return to Home screen */}
          <button
            type="button"
            onClick={() => {
              if (editingNodeId) {
                handleCommitEditing();
              } else if (saveTimerRef.current !== null) {
                flushPersist(localNodes, localLayoutMode, activeMap.id, activeMap.rootNodeId);
              }
              onGoHome();
            }}
            aria-label="ホーム画面へ戻る"
            title="ホーム画面"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#17211D] dark:text-[#E6EEE9] transition-colors hover:bg-[#F2F6F3] dark:hover:bg-[#24312C]"
          >
            <Home className="h-5 w-5" />
          </button>

          {/* Center: Title synced with root + status */}
          <button
            type="button"
            onClick={() => {
              if (editingNodeId) handleCommitEditing();
              setMapListOpen(true);
            }}
            className="min-w-0 flex-1 px-1 text-left sm:text-center"
          >
            <div className="truncate font-display text-sm font-bold leading-tight text-[#17211D] dark:text-[#E6EEE9]">
              {derivedTitle}
            </div>
            <div className="mt-0.5 truncate text-[11px] font-medium text-[#5A6B63] dark:text-[#94A89E]">
              {saving
                ? '保存中…'
                : oneDriveAccount
                  ? `OneDrive · ${layoutLabel}`
                  : connectedFolderName
                    ? `${connectedFolderName} · ${layoutLabel}`
                    : layoutLabel}
            </div>
          </button>

          {/* Right: Undo, Layout Toggle, Fit to Screen, Markdown Export */}
          <div className="flex items-center gap-0.5 shrink-0 sm:gap-1">
            <button
              type="button"
              disabled={undoStack.length === 0}
              onClick={() => {
                handleUndo();
                requestAnimationFrame(() => canvasRef.current?.focusStandbyEditor());
              }}
              aria-label="元に戻す"
              title="元に戻す (Ctrl+Z)"
              className="flex h-10 w-10 items-center justify-center rounded-xl text-[#17211D] dark:text-[#E6EEE9] transition-colors hover:bg-[#F2F6F3] dark:hover:bg-[#24312C] disabled:opacity-30"
            >
              <Undo2 className="h-[19px] w-[19px]" />
            </button>

            <button
              type="button"
              onClick={() => {
                handleToggleLayoutMode();
                requestAnimationFrame(() => canvasRef.current?.focusStandbyEditor());
              }}
              aria-label="レイアウト切替"
              title={`レイアウト切替（現在: ${layoutLabel}）`}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-[#1B6B54] dark:text-[#7AD7B6] transition-colors hover:bg-[#F2F6F3] dark:hover:bg-[#24312C]"
            >
              {localLayoutMode === 'RADIAL' ? (
                <RadialLayoutIcon className="h-[19px] w-[19px]" />
              ) : (
                <BalancedLayoutIcon className="h-[19px] w-[19px]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                canvasRef.current?.fitToScreen(true);
                requestAnimationFrame(() => canvasRef.current?.focusStandbyEditor());
              }}
              aria-label="画面にフィット"
              title="全体を表示"
              className="flex h-10 w-10 items-center justify-center rounded-xl text-[#17211D] dark:text-[#E6EEE9] transition-colors hover:bg-[#F2F6F3] dark:hover:bg-[#24312C]"
            >
              <Maximize2 className="h-[18px] w-[18px]" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (editingNodeId) handleCommitEditing();
                setMarkdownTab('export');
                setExportOpen(true);
              }}
              aria-label="Markdown・OPML 出力・読み込み"
              title="Markdown / OPML 出力・読み込み"
              className="flex h-10 w-10 items-center justify-center rounded-xl text-[#17211D] dark:text-[#E6EEE9] transition-colors hover:bg-[#F2F6F3] dark:hover:bg-[#24312C]"
            >
              <FileText className="h-[19px] w-[19px]" />
            </button>
          </div>
        </div>
      </header>

      {/* Onboarding hint shown when map has <=1 node and hasn't been edited yet */}
      {showOnboardingHint && (
        <div
          className="pointer-events-none fixed inset-x-4 z-20 flex justify-center"
          style={{ bottom: 'calc(max(env(safe-area-inset-bottom), 18px) + 72px)' }}
        >
          <div className="rounded-full border border-[#DCE6DF] dark:border-[#2A3832] bg-white/95 dark:bg-[#1E2824]/95 px-4 py-2 text-center text-xs font-medium text-[#5A6B63] dark:text-[#94A89E] shadow-md backdrop-blur-md">
            タップで直接編集・長押しドラッグで移動・右下で枝追加
          </div>
        </div>
      )}

      {/* Bottom icon-only NodeActionDock + Copy/Paste dock (floats above keyboard via keyboardInset) */}
      <NodeActionDock
        canAddSibling={!isRootSelected && localNodes.length < MAX_NODES}
        canAddChild={localNodes.length < MAX_NODES}
        canDelete={!isRootSelected}
        hasLink={Boolean(selectedNode?.url)}
        hasClipboard={hasClipboard}
        keyboardInset={keyboardInset}
        onCopyNode={handleCopyNode}
        onPasteNode={() => void handlePasteFromButton()}
        onEditLink={handleOpenLinkDialog}
        onAddSibling={handleAddSibling}
        onAddChild={handleAddChild}
        onDelete={handleDeleteSelected}
      />

      {/* Snackbar feedback */}
      {snackbar && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-4 z-40 flex justify-center"
          style={{
            bottom: `calc(${keyboardInset}px + max(env(safe-area-inset-bottom), 18px) + 66px)`,
          }}
        >
          <div className="rounded-xl bg-[#17211D] dark:bg-[#E6EEE9] px-4 py-2.5 text-xs font-semibold text-white dark:text-[#111614] shadow-lg">
            {snackbar}
          </div>
        </div>
      )}

      {/* Map List Bottom Sheet */}
      <MapListSheet
        open={mapListOpen}
        maps={maps}
        activeMapId={activeMap.id}
        theme={theme}
        oneDriveConfigured={oneDriveConfigured}
        oneDriveRedirectUri={oneDriveRedirectUri}
        oneDriveAccount={oneDriveAccount}
        fsSupported={fsSupported}
        connectedFolderName={connectedFolderName}
        rememberedFolderName={rememberedFolderName}
        defaultFileFormat={defaultFileFormat}
        onChangeDefaultFileFormat={onChangeDefaultFileFormat}
        onConnectOneDrive={async () => {
          try {
            await onConnectOneDrive();
            showSnackbar('OneDrive と自動同期を開始しました');
          } catch (err) {
            showSnackbar(err instanceof Error ? err.message : 'OneDrive 接続に失敗しました');
          }
        }}
        onReloadOneDrive={async () => {
          try {
            await onReloadOneDrive();
            showSnackbar('OneDrive のマップを最新状態に同期しました');
          } catch (err) {
            showSnackbar(err instanceof Error ? err.message : 'OneDrive の同期に失敗しました');
          }
        }}
        onDisconnectOneDrive={async () => {
          await onDisconnectOneDrive();
          showSnackbar('OneDrive 同期を解除し、ブラウザ内保存へ切り替えました');
        }}
        onConnectFolder={async () => {
          await onConnectFolder();
          showSnackbar('ローカルフォルダを連携しました');
        }}
        onReconnectFolder={async () => {
          await onReconnectFolder();
          showSnackbar('ローカルフォルダに再接続しました');
        }}
        onReloadFolder={async () => {
          await onReloadFolder();
          showSnackbar('フォルダ内のファイルを再読み込みしました');
        }}
        onDisconnectFolder={async () => {
          await onDisconnectFolder();
          showSnackbar('ブラウザ内保存へ切り替えました');
        }}
        onClose={() => setMapListOpen(false)}
        onSelectMap={onSelectMap}
        onCreateMap={async () => {
          setMapListOpen(false);
          await onCreateMap();
          showSnackbar('新しいマップを作成しました');
        }}
        onOpenMarkdownImport={() => {
          setMapListOpen(false);
          setMarkdownTab('import');
          setExportOpen(true);
        }}
        onRenameMap={async (id, newName) => {
          const finalName = await onRenameMap(id, newName);
          showSnackbar(`ファイル名を「${finalName}」に変更しました`);
          return finalName;
        }}
        onDeleteMap={async (id) => {
          await onDeleteMap(id);
          showSnackbar('マップを削除しました');
        }}
        onToggleTheme={onToggleTheme}
        onNotify={showSnackbar}
      />

      {/* Node URL / DOI Link Editor Dialog */}
      <NodeLinkDialog
        open={linkDialogOpen}
        nodeText={
          selectedNode?.text ||
          (isRootSelected ? DEFAULT_ROOT_TEXT : DEFAULT_CHILD_TEXT)
        }
        initialUrl={selectedNode?.url}
        onClose={() => {
          setLinkDialogOpen(false);
          requestAnimationFrame(() => canvasRef.current?.focusStandbyEditor());
        }}
        onSave={handleSaveNodeLink}
      />

      {/* Markdown / OPML Export & Import Bottom Sheet */}
      <MarkdownExportSheet
        open={exportOpen}
        initialTab={markdownTab}
        incomingShare={incomingShare}
        title={derivedTitle}
        customFileName={activeMap.fileName}
        nodes={localNodes}
        rootNodeId={activeMap.rootNodeId}
        onClose={() => setExportOpen(false)}
        onConsumeIncomingShare={onConsumeIncomingShare}
        onImportAsNewMap={(importedNodes) => onCreateMapFromNodes(importedNodes, localLayoutMode)}
        onImportReplaceCurrent={handleImportReplaceCurrent}
        onNotify={showSnackbar}
      />
    </div>
  );
};
