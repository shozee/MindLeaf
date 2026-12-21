import {
  DEFAULT_ROOT_TEXT,
  normalizeLayoutMode,
  type LayoutMode,
  type LocalFileFormat,
  type MindMapDocument,
  type MindNode,
} from '../types/mindmap';
import { exportMindMapToMarkdown, toSafeMarkdownFilename } from '../utils/markdownExport';
import { parseMarkdownToMindMap } from '../utils/markdownImport';
import { exportMindMapToOpml, toSafeOpmlFilename } from '../utils/opmlExport';
import { isLikelyOpml, parseOpmlToMindMap } from '../utils/opmlImport';
import {
  deriveTitleFromNodes,
  normalizeMapFileName,
  sanitizeNodes,
} from './localStorageRepository';

// Minimal TypeScript types for File System Access API (Chromium desktop browsers)
export interface FSFileWritable {
  write: (data: string) => Promise<void>;
  close: () => Promise<void>;
}

export interface FSFileHandle {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<FSFileWritable>;
}

export interface FSDirectoryHandle {
  kind: 'directory';
  name: string;
  values: () => AsyncIterable<FSFileHandle | FSDirectoryHandle>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FSFileHandle>;
  removeEntry: (name: string) => Promise<void>;
  queryPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

interface WindowWithFS extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
  }) => Promise<FSDirectoryHandle>;
}

const IDB_NAME = 'mindleaf_fs_handles_v1';
const IDB_STORE = 'handles';
const DIR_KEY = 'workspace_dir';
const LAYOUT_PREF_KEY = 'mindleaf_fs_layout_modes_v1';

export function isFileSystemAccessSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as WindowWithFS).showDirectoryPicker === 'function'
  );
}

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveDirectoryHandle(handle: FSDirectoryHandle): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(handle, DIR_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore IDB errors
  }
}

export async function loadSavedDirectoryHandle(): Promise<FSDirectoryHandle | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openHandleDb();
    const handle = await new Promise<FSDirectoryHandle | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(DIR_KEY);
      req.onsuccess = () => resolve((req.result as FSDirectoryHandle | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return handle;
  } catch {
    return null;
  }
}

export async function clearSavedDirectoryHandle(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(DIR_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}

export async function pickWorkspaceDirectory(): Promise<FSDirectoryHandle | null> {
  const win = window as WindowWithFS;
  if (!win.showDirectoryPicker) return null;
  try {
    const handle = await win.showDirectoryPicker({
      id: 'mindleaf-workspace',
      mode: 'readwrite',
    });
    await saveDirectoryHandle(handle);
    return handle;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    throw err;
  }
}

export async function verifyDirectoryPermission(
  handle: FSDirectoryHandle,
  requestIfNeeded: boolean
): Promise<boolean> {
  if (typeof handle.queryPermission === 'function') {
    const state = await handle.queryPermission({ mode: 'readwrite' });
    if (state === 'granted') return true;
  }
  if (requestIfNeeded && typeof handle.requestPermission === 'function') {
    const state = await handle.requestPermission({ mode: 'readwrite' });
    return state === 'granted';
  }
  return false;
}

function loadLayoutPrefs(): Record<string, LayoutMode> {
  try {
    const raw = localStorage.getItem(LAYOUT_PREF_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, LayoutMode>;
  } catch {
    return {};
  }
}

function saveLayoutPref(fileName: string, mode: LayoutMode): void {
  try {
    const prefs = loadLayoutPrefs();
    prefs[fileName] = mode;
    localStorage.setItem(LAYOUT_PREF_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

function isSupportedMapFilename(name: string): boolean {
  return /\.(opml|md|markdown)$/i.test(name) && !name.startsWith('.');
}

function getFileFormat(name: string): LocalFileFormat {
  return /\.opml$/i.test(name) ? 'opml' : 'md';
}

function makeFileMapId(fileName: string): string {
  return `fs::${fileName}`;
}

export async function readMapsFromDirectory(
  dirHandle: FSDirectoryHandle
): Promise<MindMapDocument[]> {
  const maps: MindMapDocument[] = [];
  const layoutPrefs = loadLayoutPrefs();

  for await (const entry of dirHandle.values()) {
    if (entry.kind !== 'file' || !isSupportedMapFilename(entry.name)) {
      continue;
    }

    try {
      const file = await entry.getFile();
      const content = await file.text();
      const format = getFileFormat(entry.name);
      const parsed =
        format === 'opml' || isLikelyOpml(content, entry.name)
          ? parseOpmlToMindMap(content, entry.name) ?? parseMarkdownToMindMap(content, entry.name)
          : parseMarkdownToMindMap(content, entry.name);

      const sanitized = sanitizeNodes(parsed.nodes, 'root');
      const title = deriveTitleFromNodes(sanitized, 'root');
      const modified = new Date(file.lastModified || Date.now());
      const layoutMode: LayoutMode = normalizeLayoutMode(layoutPrefs[entry.name]);

      maps.push({
        id: makeFileMapId(entry.name),
        title,
        rootNodeId: 'root',
        layoutMode,
        nodeCount: sanitized.length,
        nodes: sanitized,
        createdAt: modified,
        updatedAt: modified,
        fileName: entry.name,
        fileFormat: format,
      });
    } catch (err) {
      console.error(`Failed to read map file ${entry.name}:`, err);
    }
  }

  maps.sort((a, b) => {
    const ta = a.updatedAt ? a.updatedAt.getTime() : 0;
    const tb = b.updatedAt ? b.updatedAt.getTime() : 0;
    return tb - ta;
  });

  return maps;
}

function serializeMap(
  nodes: MindNode[],
  rootNodeId: string,
  title: string,
  format: LocalFileFormat
): string {
  if (format === 'md') {
    return exportMindMapToMarkdown(nodes, rootNodeId, 'HEADINGS_AND_BULLETS');
  }
  return exportMindMapToOpml(nodes, rootNodeId, title);
}

async function fileExists(dirHandle: FSDirectoryHandle, fileName: string): Promise<boolean> {
  try {
    await dirHandle.getFileHandle(fileName, { create: false });
    return true;
  } catch {
    return false;
  }
}

async function makeUniqueFilename(
  dirHandle: FSDirectoryHandle,
  title: string,
  format: LocalFileFormat
): Promise<string> {
  const baseFull =
    format === 'md' ? toSafeMarkdownFilename(title) : toSafeOpmlFilename(title);
  const ext = format === 'md' ? '.md' : '.opml';
  const stem = baseFull.slice(0, -ext.length);

  if (!(await fileExists(dirHandle, baseFull))) {
    return baseFull;
  }

  for (let i = 2; i < 500; i++) {
    const candidate = `${stem}_${i}${ext}`;
    if (!(await fileExists(dirHandle, candidate))) {
      return candidate;
    }
  }

  return `${stem}_${Date.now()}${ext}`;
}

export async function createMapInDirectory(
  dirHandle: FSDirectoryHandle,
  nodes: MindNode[],
  layoutMode: LayoutMode,
  format: LocalFileFormat
): Promise<MindMapDocument> {
  const sanitized = sanitizeNodes(nodes, 'root');
  const title = deriveTitleFromNodes(sanitized, 'root') || DEFAULT_ROOT_TEXT;
  const fileName = await makeUniqueFilename(dirHandle, title, format);
  const content = serializeMap(sanitized, 'root', title, format);

  const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(content);
  await writable.close();

  saveLayoutPref(fileName, layoutMode);
  const now = new Date();

  return {
    id: makeFileMapId(fileName),
    title,
    rootNodeId: 'root',
    layoutMode,
    nodeCount: sanitized.length,
    nodes: sanitized,
    createdAt: now,
    updatedAt: now,
    fileName,
    fileFormat: format,
  };
}

export async function saveMapToDirectory(
  dirHandle: FSDirectoryHandle,
  fileName: string,
  format: LocalFileFormat,
  rootNodeId: string,
  nodes: MindNode[],
  layoutMode: LayoutMode
): Promise<{ title: string; updatedAt: Date }> {
  const sanitized = sanitizeNodes(nodes, rootNodeId);
  const title = deriveTitleFromNodes(sanitized, rootNodeId);
  const content = serializeMap(sanitized, rootNodeId, title, format);

  const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(content);
  await writable.close();

  saveLayoutPref(fileName, layoutMode);
  return { title, updatedAt: new Date() };
}

export async function renameMapInDirectory(
  dirHandle: FSDirectoryHandle,
  oldFileName: string,
  newNameInput: string,
  format: LocalFileFormat,
  rootNodeId: string,
  nodes: MindNode[],
  layoutMode: LayoutMode,
  existingFileNames: string[] = []
): Promise<{ id: string; fileName: string; updatedAt: Date }> {
  const targetFileName = normalizeMapFileName(newNameInput, format);
  if (targetFileName === oldFileName) {
    return { id: makeFileMapId(oldFileName), fileName: oldFileName, updatedAt: new Date() };
  }

  const collisionInList = existingFileNames.some(
    (name) =>
      name.toLowerCase() === targetFileName.toLowerCase() &&
      name.toLowerCase() !== oldFileName.toLowerCase()
  );
  if (collisionInList || (await fileExists(dirHandle, targetFileName))) {
    throw new Error(`「${targetFileName}」はすでに存在します`);
  }

  const sanitized = sanitizeNodes(nodes, rootNodeId);
  const title = deriveTitleFromNodes(sanitized, rootNodeId);
  const content = serializeMap(sanitized, rootNodeId, title, format);

  const newHandle = await dirHandle.getFileHandle(targetFileName, { create: true });
  const writable = await newHandle.createWritable();
  await writable.write(content);
  await writable.close();

  try {
    await dirHandle.removeEntry(oldFileName);
  } catch (err) {
    // Roll back new file if removing the original failed
    await dirHandle.removeEntry(targetFileName).catch(() => {});
    throw err;
  }

  saveLayoutPref(targetFileName, layoutMode);
  return {
    id: makeFileMapId(targetFileName),
    fileName: targetFileName,
    updatedAt: new Date(),
  };
}

export async function deleteMapFromDirectory(
  dirHandle: FSDirectoryHandle,
  fileName: string
): Promise<void> {
  await dirHandle.removeEntry(fileName);
}
