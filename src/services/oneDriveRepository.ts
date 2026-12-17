import {
  DEFAULT_ROOT_TEXT,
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
import { getValidOneDriveAccessToken } from './oneDriveAuth';

const GRAPH_BASE_URL = 'https://graph.microsoft.com/v1.0';
const ONEDRIVE_LAYOUT_PREF_KEY = 'mindleaf_onedrive_layout_modes_v1';
const MAX_LIST_PAGES = 10;

interface CachedDriveDoc {
  lastModified: string;
  name: string;
  doc: MindMapDocument;
}

const driveItemCache = new Map<string, CachedDriveDoc>();

export function clearOneDriveCache(): void {
  driveItemCache.clear();
}

interface GraphDriveItem {
  id: string;
  name: string;
  file?: { mimeType?: string };
  createdDateTime?: string;
  lastModifiedDateTime?: string;
  '@microsoft.graph.downloadUrl'?: string;
}

interface GraphChildrenResponse {
  value?: GraphDriveItem[];
  '@odata.nextLink'?: string;
}

function loadLayoutPrefs(): Record<string, LayoutMode> {
  try {
    const raw = localStorage.getItem(ONEDRIVE_LAYOUT_PREF_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, LayoutMode>;
  } catch {
    return {};
  }
}

function saveLayoutPref(key: string, mode: LayoutMode): void {
  try {
    const prefs = loadLayoutPrefs();
    prefs[key] = mode;
    localStorage.setItem(ONEDRIVE_LAYOUT_PREF_KEY, JSON.stringify(prefs));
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

function sanitizeOneDriveFileName(rawName: string): string {
  const cleaned = rawName
    .replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\.\.+/g, '_')
    .trim();
  return cleaned || 'mindmap.md';
}

function makeOneDriveMapId(itemId: string): string {
  return `onedrive::${itemId}`;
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

function isSafeHttpsDownloadUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function downloadDriveItemText(item: GraphDriveItem, accessToken: string): Promise<string> {
  const directUrl = item['@microsoft.graph.downloadUrl'];
  if (directUrl && isSafeHttpsDownloadUrl(directUrl)) {
    // Pre-authenticated download URL avoids CORS issues on 302 redirects
    const resp = await fetch(directUrl);
    if (resp.ok) {
      return resp.text();
    }
  }

  const fallbackResp = await fetch(
    `${GRAPH_BASE_URL}/me/drive/items/${encodeURIComponent(item.id)}/content`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  if (!fallbackResp.ok) {
    throw new Error(`OneDrive ファイルの読み込みに失敗しました (${fallbackResp.status})`);
  }
  return fallbackResp.text();
}

export async function readMapsFromOneDrive(options?: {
  forceRefresh?: boolean;
}): Promise<MindMapDocument[]> {
  if (options?.forceRefresh) {
    driveItemCache.clear();
  }

  const accessToken = await getValidOneDriveAccessToken();
  const allItems: GraphDriveItem[] = [];

  let nextUrl: string | null = `${GRAPH_BASE_URL}/me/drive/special/approot/children?$top=100`;
  let pageCount = 0;

  while (nextUrl && pageCount < MAX_LIST_PAGES) {
    if (!nextUrl.startsWith('https://graph.microsoft.com/')) {
      break;
    }
    const resp = await fetch(nextUrl, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!resp.ok) {
      throw new Error(`OneDrive フォルダの取得に失敗しました (${resp.status})`);
    }
    const data = (await resp.json()) as GraphChildrenResponse;
    if (Array.isArray(data.value)) {
      allItems.push(...data.value);
    }
    nextUrl = typeof data['@odata.nextLink'] === 'string' ? data['@odata.nextLink'] : null;
    pageCount++;
  }

  const mapFiles = allItems.filter(
    (item) => Boolean(item.file) && Boolean(item.name) && isSupportedMapFilename(item.name)
  );

  // Prune deleted items from cache
  const currentIds = new Set(mapFiles.map((item) => item.id));
  for (const cachedId of Array.from(driveItemCache.keys())) {
    if (!currentIds.has(cachedId)) {
      driveItemCache.delete(cachedId);
    }
  }

  const layoutPrefs = loadLayoutPrefs();
  const docs = await Promise.all(
    mapFiles.map(async (item): Promise<MindMapDocument | null> => {
      const lastModKey = item.lastModifiedDateTime || '';
      const cached = driveItemCache.get(item.id);
      if (
        cached &&
        lastModKey &&
        cached.lastModified === lastModKey &&
        cached.name === item.name
      ) {
        const savedPref = layoutPrefs[item.id] ?? layoutPrefs[item.name];
        const preferredLayout: LayoutMode = savedPref === 'RIGHT' ? 'RIGHT' : 'BALANCED';
        return {
          ...cached.doc,
          layoutMode: preferredLayout,
        };
      }

      try {
        const content = await downloadDriveItemText(item, accessToken);
        const format = getFileFormat(item.name);
        const parsed =
          format === 'opml' || isLikelyOpml(content, item.name)
            ? parseOpmlToMindMap(content, item.name) ?? parseMarkdownToMindMap(content, item.name)
            : parseMarkdownToMindMap(content, item.name);

        const sanitized = sanitizeNodes(parsed.nodes, 'root');
        const title = deriveTitleFromNodes(sanitized, 'root');
        const createdAt = item.createdDateTime ? new Date(item.createdDateTime) : new Date();
        const updatedAt = item.lastModifiedDateTime
          ? new Date(item.lastModifiedDateTime)
          : createdAt;
        const savedPref = layoutPrefs[item.id] ?? layoutPrefs[item.name];
        const layoutMode: LayoutMode = savedPref === 'RIGHT' ? 'RIGHT' : 'BALANCED';

        const doc: MindMapDocument = {
          id: makeOneDriveMapId(item.id),
          title,
          rootNodeId: 'root',
          layoutMode,
          nodeCount: sanitized.length,
          nodes: sanitized,
          createdAt,
          updatedAt,
          fileName: item.name,
          fileFormat: format,
          remoteItemId: item.id,
        };

        if (lastModKey) {
          driveItemCache.set(item.id, {
            lastModified: lastModKey,
            name: item.name,
            doc,
          });
        }

        return doc;
      } catch (err) {
        console.error(`Failed to read OneDrive map ${item.name}:`, err);
        return null;
      }
    })
  );

  const validDocs = docs.filter((doc): doc is MindMapDocument => doc !== null);
  validDocs.sort((a, b) => {
    const ta = a.updatedAt ? a.updatedAt.getTime() : 0;
    const tb = b.updatedAt ? b.updatedAt.getTime() : 0;
    return tb - ta;
  });

  return validDocs;
}

function makeUniqueFileName(
  title: string,
  format: LocalFileFormat,
  existingNames: Set<string>
): string {
  const baseFull = sanitizeOneDriveFileName(
    format === 'md' ? toSafeMarkdownFilename(title) : toSafeOpmlFilename(title)
  );
  const ext = format === 'md' ? '.md' : '.opml';
  const stem = baseFull.endsWith(ext) ? baseFull.slice(0, -ext.length) : baseFull;

  if (!existingNames.has(baseFull.toLowerCase())) {
    return baseFull;
  }

  for (let i = 2; i < 500; i++) {
    const candidate = `${stem}_${i}${ext}`;
    if (!existingNames.has(candidate.toLowerCase())) {
      return candidate;
    }
  }

  return `${stem}_${Date.now()}${ext}`;
}

export async function createMapInOneDrive(
  nodes: MindNode[],
  layoutMode: LayoutMode,
  format: LocalFileFormat,
  existingFileNames: string[] = []
): Promise<MindMapDocument> {
  const accessToken = await getValidOneDriveAccessToken();
  const sanitized = sanitizeNodes(nodes, 'root');
  const title = deriveTitleFromNodes(sanitized, 'root') || DEFAULT_ROOT_TEXT;
  const existingSet = new Set(existingFileNames.map((n) => n.toLowerCase()));
  const fileName = makeUniqueFileName(title, format, existingSet);
  const content = serializeMap(sanitized, 'root', title, format);

  const resp = await fetch(
    `${GRAPH_BASE_URL}/me/drive/special/approot:/${encodeURIComponent(fileName)}:/content`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'text/plain; charset=utf-8',
      },
      body: content,
    }
  );

  if (!resp.ok) {
    throw new Error(`OneDrive へのファイル作成に失敗しました (${resp.status})`);
  }

  const item = (await resp.json()) as GraphDriveItem;
  const now = item.lastModifiedDateTime ? new Date(item.lastModifiedDateTime) : new Date();
  saveLayoutPref(item.id, layoutMode);

  const doc: MindMapDocument = {
    id: makeOneDriveMapId(item.id),
    title,
    rootNodeId: 'root',
    layoutMode,
    nodeCount: sanitized.length,
    nodes: sanitized,
    createdAt: item.createdDateTime ? new Date(item.createdDateTime) : now,
    updatedAt: now,
    fileName: item.name || fileName,
    fileFormat: format,
    remoteItemId: item.id,
  };

  if (item.lastModifiedDateTime) {
    driveItemCache.set(item.id, {
      lastModified: item.lastModifiedDateTime,
      name: doc.fileName || fileName,
      doc,
    });
  }

  return doc;
}

export async function saveMapToOneDrive(
  remoteItemId: string | undefined,
  fileName: string,
  format: LocalFileFormat,
  rootNodeId: string,
  nodes: MindNode[],
  layoutMode: LayoutMode
): Promise<{ title: string; updatedAt: Date; remoteItemId: string; fileName: string }> {
  const accessToken = await getValidOneDriveAccessToken();
  const sanitized = sanitizeNodes(nodes, rootNodeId);
  const title = deriveTitleFromNodes(sanitized, rootNodeId);
  const content = serializeMap(sanitized, rootNodeId, title, format);
  const safeName = sanitizeOneDriveFileName(fileName);

  const endpoint = remoteItemId
    ? `${GRAPH_BASE_URL}/me/drive/items/${encodeURIComponent(remoteItemId)}/content`
    : `${GRAPH_BASE_URL}/me/drive/special/approot:/${encodeURIComponent(safeName)}:/content`;

  const resp = await fetch(endpoint, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'text/plain; charset=utf-8',
    },
    body: content,
  });

  if (!resp.ok) {
    throw new Error(`OneDrive への保存に失敗しました (${resp.status})`);
  }

  const item = (await resp.json()) as GraphDriveItem;
  const resolvedId = item.id || remoteItemId || '';
  const resolvedName = item.name || safeName;
  const updatedAt = item.lastModifiedDateTime ? new Date(item.lastModifiedDateTime) : new Date();
  if (resolvedId) {
    saveLayoutPref(resolvedId, layoutMode);
    if (item.lastModifiedDateTime) {
      driveItemCache.set(resolvedId, {
        lastModified: item.lastModifiedDateTime,
        name: resolvedName,
        doc: {
          id: makeOneDriveMapId(resolvedId),
          title,
          rootNodeId,
          layoutMode,
          nodeCount: sanitized.length,
          nodes: sanitized,
          createdAt: item.createdDateTime ? new Date(item.createdDateTime) : updatedAt,
          updatedAt,
          fileName: resolvedName,
          fileFormat: format,
          remoteItemId: resolvedId,
        },
      });
    }
  }

  return {
    title,
    updatedAt,
    remoteItemId: resolvedId,
    fileName: resolvedName,
  };
}

export async function renameMapInOneDrive(
  remoteItemId: string,
  currentFileName: string,
  newNameInput: string,
  format: LocalFileFormat,
  existingFileNames: string[] = []
): Promise<{ fileName: string; updatedAt: Date }> {
  const targetFileName = sanitizeOneDriveFileName(normalizeMapFileName(newNameInput, format));
  if (targetFileName === currentFileName) {
    return { fileName: currentFileName, updatedAt: new Date() };
  }

  const collision = existingFileNames.some(
    (name) =>
      name.toLowerCase() === targetFileName.toLowerCase() &&
      name.toLowerCase() !== currentFileName.toLowerCase()
  );
  if (collision) {
    throw new Error(`「${targetFileName}」はすでに存在します`);
  }

  const accessToken = await getValidOneDriveAccessToken();
  const resp = await fetch(
    `${GRAPH_BASE_URL}/me/drive/items/${encodeURIComponent(remoteItemId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: targetFileName }),
    }
  );

  if (resp.status === 409) {
    throw new Error(`「${targetFileName}」はすでに存在します`);
  }
  if (!resp.ok) {
    throw new Error(`OneDrive のファイル名変更に失敗しました (${resp.status})`);
  }

  const item = (await resp.json()) as GraphDriveItem;
  const resolvedName = item.name || targetFileName;
  const updatedAt = item.lastModifiedDateTime ? new Date(item.lastModifiedDateTime) : new Date();

  const cached = driveItemCache.get(remoteItemId);
  if (cached) {
    driveItemCache.set(remoteItemId, {
      lastModified: item.lastModifiedDateTime || cached.lastModified,
      name: resolvedName,
      doc: {
        ...cached.doc,
        fileName: resolvedName,
        updatedAt,
      },
    });
  }

  return { fileName: resolvedName, updatedAt };
}

export async function deleteMapFromOneDrive(remoteItemId: string): Promise<void> {
  const accessToken = await getValidOneDriveAccessToken();
  const resp = await fetch(
    `${GRAPH_BASE_URL}/me/drive/items/${encodeURIComponent(remoteItemId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (!resp.ok && resp.status !== 404) {
    throw new Error(`OneDrive ファイルの削除に失敗しました (${resp.status})`);
  }
  driveItemCache.delete(remoteItemId);
}
