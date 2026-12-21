import {
  DEFAULT_ROOT_TEXT,
  ID_PATTERN,
  MAX_NODE_TEXT_LENGTH,
  MAX_NODES,
  MAX_TITLE_LENGTH,
  normalizeLayoutMode,
  type LayoutMode,
  type LocalFileFormat,
  type MindMapDocument,
  type MindNode,
} from '../types/mindmap';
import { normalizeNodeLink } from '../utils/nodeLink';
import { stripInlineEmphasisMarkers } from '../utils/nodeTextFormatting';

const STORAGE_KEY = 'mindleaf_local_maps_v1';

export function makeMapId(): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  return `m_${raw.slice(0, 16)}`;
}

function sanitizeId(value: string, fallback: string): string {
  const cleaned = value.trim().slice(0, 128);
  return cleaned.length > 0 && ID_PATTERN.test(cleaned) ? cleaned : fallback;
}

export function sanitizeNodes(nodes: MindNode[], rootNodeId = 'root'): MindNode[] {
  const bounded = nodes.slice(0, MAX_NODES);
  const sanitized: MindNode[] = bounded.map((node, index) => {
    const nodeId = sanitizeId(node.nodeId, index === 0 ? rootNodeId : `n_fix_${index}`);
    const parentId =
      nodeId === rootNodeId || !node.parentId
        ? ''
        : sanitizeId(node.parentId, rootNodeId);
    const side =
      parentId === rootNodeId && (node.side === 'LEFT' || node.side === 'RIGHT')
        ? node.side
        : undefined;
    const url = normalizeNodeLink(node.url) ?? undefined;
    return {
      nodeId,
      parentId,
      text: String(node.text ?? '').slice(0, MAX_NODE_TEXT_LENGTH),
      orderIndex: Math.max(0, Math.min(1000, Math.floor(Number(node.orderIndex) || 0))),
      colorIndex: Math.max(0, Math.min(10, Math.floor(Number(node.colorIndex) || 0))),
      ...(side ? { side } : {}),
      ...(url ? { url } : {}),
    };
  });

  if (sanitized.length === 0) {
    return [
      {
        nodeId: rootNodeId,
        parentId: '',
        text: DEFAULT_ROOT_TEXT,
        orderIndex: 0,
        colorIndex: 0,
      },
    ];
  }

  return sanitized;
}

export function deriveTitleFromNodes(nodes: MindNode[], rootNodeId = 'root'): string {
  const root = nodes.find((n) => n.nodeId === rootNodeId) ?? nodes[0];
  const raw = stripInlineEmphasisMarkers(root?.text ?? '').replace(/\s+/g, ' ').trim();
  const safe = raw.length > 0 ? raw : DEFAULT_ROOT_TEXT;
  return safe.slice(0, MAX_TITLE_LENGTH);
}

export function stripMapFileExtension(name: string): string {
  return name.trim().replace(/\.(opml|md|markdown)$/i, '');
}

export function normalizeMapFileName(rawInput: string, format: LocalFileFormat): string {
  const ext = format === 'opml' ? '.opml' : '.md';
  const stem = stripMapFileExtension(rawInput)
    .replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\.\.+/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 100)
    .trim();

  if (!stem) {
    throw new Error('ファイル名を入力してください');
  }
  return `${stem}${ext}`;
}

function parseDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

export function createLocalMap(
  initialTitle = DEFAULT_ROOT_TEXT,
  layoutMode: LayoutMode = 'BALANCED'
): MindMapDocument {
  const cleanTitle = (initialTitle.trim() || DEFAULT_ROOT_TEXT).slice(0, MAX_TITLE_LENGTH);
  const now = new Date();
  const rootNode: MindNode = {
    nodeId: 'root',
    parentId: '',
    text: cleanTitle,
    orderIndex: 0,
    colorIndex: 0,
  };
  return {
    id: makeMapId(),
    title: cleanTitle,
    rootNodeId: 'root',
    layoutMode,
    nodeCount: 1,
    nodes: [rootNode],
    createdAt: now,
    updatedAt: now,
  };
}

export function createLocalMapWithNodes(
  nodes: MindNode[],
  layoutMode: LayoutMode = 'BALANCED'
): MindMapDocument {
  const sanitized = sanitizeNodes(nodes, 'root');
  const title = deriveTitleFromNodes(sanitized, 'root');
  const now = new Date();
  return {
    id: makeMapId(),
    title,
    rootNodeId: 'root',
    layoutMode,
    nodeCount: sanitized.length,
    nodes: sanitized,
    createdAt: now,
    updatedAt: now,
  };
}

export function loadLocalMaps(): MindMapDocument[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const initial = [createLocalMap(DEFAULT_ROOT_TEXT)];
      saveLocalMaps(initial);
      return initial;
    }
    const parsed = JSON.parse(raw) as Array<Record<string, unknown>>;
    if (!Array.isArray(parsed) || parsed.length === 0) {
      const initial = [createLocalMap(DEFAULT_ROOT_TEXT)];
      saveLocalMaps(initial);
      return initial;
    }
    const maps: MindMapDocument[] = parsed.map((item) => {
      const rootNodeId =
        typeof item.rootNodeId === 'string' && item.rootNodeId ? item.rootNodeId : 'root';
      const rawNodes = Array.isArray(item.nodes) ? (item.nodes as MindNode[]) : [];
      const nodes = sanitizeNodes(rawNodes, rootNodeId);
      const layoutMode: LayoutMode = normalizeLayoutMode(item.layoutMode);
      const title =
        typeof item.title === 'string' && item.title.trim().length > 0
          ? item.title.slice(0, MAX_TITLE_LENGTH)
          : deriveTitleFromNodes(nodes, rootNodeId);

      const fileName =
        typeof item.fileName === 'string' && item.fileName.trim().length > 0
          ? item.fileName.trim()
          : undefined;
      const fileFormat: LocalFileFormat | undefined =
        item.fileFormat === 'opml' || item.fileFormat === 'md' ? item.fileFormat : undefined;

      return {
        id: typeof item.id === 'string' && item.id ? item.id : makeMapId(),
        title,
        rootNodeId,
        layoutMode,
        nodeCount: nodes.length,
        nodes,
        createdAt: parseDate(item.createdAt),
        updatedAt: parseDate(item.updatedAt),
        ...(fileName ? { fileName } : {}),
        ...(fileFormat ? { fileFormat } : {}),
      };
    });

    maps.sort((a, b) => {
      const ta = a.updatedAt ? a.updatedAt.getTime() : 0;
      const tb = b.updatedAt ? b.updatedAt.getTime() : 0;
      return tb - ta;
    });

    return maps;
  } catch {
    return [createLocalMap(DEFAULT_ROOT_TEXT)];
  }
}

export function saveLocalMaps(maps: MindMapDocument[]): void {
  try {
    const serializable = maps.map((m) => ({
      id: m.id,
      title: m.title,
      rootNodeId: m.rootNodeId,
      layoutMode: m.layoutMode,
      nodeCount: m.nodes.length,
      nodes: m.nodes,
      createdAt: m.createdAt ? m.createdAt.toISOString() : null,
      updatedAt: m.updatedAt ? m.updatedAt.toISOString() : null,
      ...(m.fileName ? { fileName: m.fileName } : {}),
      ...(m.fileFormat ? { fileFormat: m.fileFormat } : {}),
    }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
  } catch {
    // Ignore storage quota errors
  }
}
