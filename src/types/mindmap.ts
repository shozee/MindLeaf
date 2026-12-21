export type LayoutMode = 'RIGHT' | 'BALANCED' | 'RADIAL';

export function normalizeLayoutMode(value: unknown): LayoutMode {
  if (value === 'RIGHT' || value === 'RADIAL' || value === 'BALANCED') {
    return value;
  }
  return 'RADIAL';
}

export type MarkdownExportStyle = 'HEADINGS_AND_BULLETS' | 'BULLETS_ONLY';

export type BranchSide = 'CENTER' | 'RIGHT' | 'LEFT';

export type LocalFileFormat = 'opml' | 'md';

export type StorageMode = 'local' | 'folder' | 'onedrive';

export interface MindNode {
  nodeId: string;
  parentId: string;
  text: string;
  orderIndex: number;
  colorIndex: number;
  side?: 'LEFT' | 'RIGHT';
  url?: string;
}

export interface MindMapDocument {
  id: string;
  title: string;
  rootNodeId: string;
  layoutMode: LayoutMode;
  nodeCount: number;
  nodes: MindNode[];
  createdAt: Date | null;
  updatedAt: Date | null;
  fileName?: string;
  fileFormat?: LocalFileFormat;
  remoteItemId?: string;
}

export interface LayoutNode {
  node: MindNode;
  depth: number;
  side: BranchSide;
  x: number;
  y: number;
  width: number;
  height: number;
  lineY: number;
  anchorInX: number;
  anchorOutX: number;
  colorIndex: number;
}

export interface LayoutEdge {
  id: string;
  parentId: string;
  childId: string;
  depth: number;
  colorIndex: number;
  path: string;
}

export interface DropTarget {
  targetNodeId: string;
  zone: 'ABOVE' | 'BELOW' | 'CHILD';
}

export const BRANCH_COLORS = [
  '#16A074',
  '#2285D6',
  '#ED7130',
  '#8F52C8',
  '#E0A212',
  '#DC4778',
  '#10A3AC',
  '#4B66D6',
] as const;

export const MAX_NODES = 300;
export const MAX_TITLE_LENGTH = 120;
export const MAX_NODE_TEXT_LENGTH = 500;
export const MAX_UNDO_STEPS = 25;
export const DEFAULT_ROOT_TEXT = 'メインテーマ';
export const DEFAULT_CHILD_TEXT = 'トピック';
export const ID_PATTERN = /^[a-zA-Z0-9_\-]+$/;

export function getBranchColor(colorIndex: number): string {
  const len = BRANCH_COLORS.length;
  const idx = ((Math.floor(colorIndex) % len) + len) % len;
  return BRANCH_COLORS[idx];
}
