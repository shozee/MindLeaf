import {
  type BranchSide,
  type LayoutEdge,
  type LayoutMode,
  type LayoutNode,
  type MindNode,
} from '../types/mindmap';
import { getChildren, resolveDepth1Sides } from './mindMapTree';

export const LEVEL_HORIZONTAL_GAP = 54;
export const SIBLING_VERTICAL_GAP = 10;
export const DEPTH1_EXTRA_VERTICAL_GAP = 8;

const ROOT_MIN_WIDTH = 136;
const ROOT_MAX_WIDTH = 300;
const ROOT_PAD_X = 24;
const ROOT_PAD_Y = 12;
const ROOT_LINE_HEIGHT = 24;

const BRANCH_MIN_WIDTH = 64;
const BRANCH_MAX_WIDTH = 280;
const BRANCH_PAD_X = 10;
const BRANCH_PAD_TOP = 3;
const BRANCH_PAD_BOTTOM = 5;

let measureCtx: CanvasRenderingContext2D | null = null;
const widthCache = new Map<string, number>();

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!measureCtx) {
    const canvas = document.createElement('canvas');
    measureCtx = canvas.getContext('2d');
  }
  return measureCtx;
}

function measureTextLineWidth(text: string, font: string): number {
  const key = `${font}::${text}`;
  const cached = widthCache.get(key);
  if (cached !== undefined) return cached;

  const ctx = getMeasureContext();
  let width: number;
  if (ctx) {
    ctx.font = font;
    width = ctx.measureText(text).width;
  } else {
    // Fallback heuristic if canvas unavailable
    let est = 0;
    for (const ch of text) {
      est += ch.charCodeAt(0) > 255 ? 15 : 8.5;
    }
    width = est;
  }

  if (widthCache.size > 2000) {
    widthCache.clear();
  }
  widthCache.set(key, width);
  return width;
}

export function getBranchStrokeWidth(depth: number, isSelected: boolean): number {
  if (depth <= 1) return isSelected ? 10.5 : 9.0;
  if (depth === 2) return isSelected ? 7.6 : 6.4;
  return isSelected ? 6.2 : 5.0;
}

function measureNodeBox(text: string, depth: number): { width: number; height: number } {
  const displayText = text.length > 0 ? text : ' ';
  const fontFamily = '"Noto Sans JP", "Plus Jakarta Sans", sans-serif';

  if (depth === 0) {
    const font = `700 16px ${fontFamily}`;
    const rawLines = displayText.split('\n');
    const maxContentWidth = ROOT_MAX_WIDTH - ROOT_PAD_X * 2;
    let totalLines = 0;
    let longestLine = 0;

    for (const line of rawLines) {
      const w = measureTextLineWidth(line || ' ', font);
      if (w <= maxContentWidth) {
        totalLines += 1;
        longestLine = Math.max(longestLine, w);
      } else {
        const wrappedCount = Math.ceil(w / maxContentWidth);
        totalLines += wrappedCount;
        longestLine = maxContentWidth;
      }
    }

    const width = Math.max(ROOT_MIN_WIDTH, Math.min(ROOT_MAX_WIDTH, Math.ceil(longestLine + ROOT_PAD_X * 2 + 4)));
    const height = Math.max(52, totalLines * ROOT_LINE_HEIGHT + ROOT_PAD_Y * 2);
    return { width, height };
  }

  const fontSize = depth === 1 ? 15 : 14;
  const fontWeight = depth === 1 ? 700 : 500;
  const lineHeight = depth === 1 ? 22 : 20;
  const font = `${fontWeight} ${fontSize}px ${fontFamily}`;
  const strokeReserve = depth === 1 ? 9 : depth === 2 ? 6.5 : 5;
  const maxContentWidth = BRANCH_MAX_WIDTH - BRANCH_PAD_X * 2;

  const rawLines = displayText.split('\n');
  let totalLines = 0;
  let longestLine = 0;

  for (const line of rawLines) {
    const w = measureTextLineWidth(line || ' ', font);
    if (w <= maxContentWidth) {
      totalLines += 1;
      longestLine = Math.max(longestLine, w);
    } else {
      const wrappedCount = Math.ceil(w / maxContentWidth);
      totalLines += wrappedCount;
      longestLine = maxContentWidth;
    }
  }

  const width = Math.max(
    BRANCH_MIN_WIDTH,
    Math.min(BRANCH_MAX_WIDTH, Math.ceil(longestLine + BRANCH_PAD_X * 2 + 8))
  );
  const height = Math.max(30, totalLines * lineHeight + BRANCH_PAD_TOP + BRANCH_PAD_BOTTOM + strokeReserve);
  return { width, height };
}

interface MeasureTree {
  node: MindNode;
  depth: number;
  width: number;
  height: number;
  subtreeHeight: number;
  children: MeasureTree[];
}

function buildMeasureTree(
  nodes: MindNode[],
  node: MindNode,
  depth: number,
  visited: Set<string>
): MeasureTree {
  visited.add(node.nodeId);
  const box = measureNodeBox(node.text, depth);
  const rawChildren = getChildren(nodes, node.nodeId).filter((c) => !visited.has(c.nodeId));
  const children = rawChildren.map((child) => buildMeasureTree(nodes, child, depth + 1, visited));

  if (children.length === 0) {
    return {
      node,
      depth,
      width: box.width,
      height: box.height,
      subtreeHeight: box.height,
      children,
    };
  }

  const childGap =
    depth === 0 ? SIBLING_VERTICAL_GAP + DEPTH1_EXTRA_VERTICAL_GAP : SIBLING_VERTICAL_GAP;
  const childrenTotalHeight =
    children.reduce((acc, c) => acc + c.subtreeHeight, 0) +
    childGap * Math.max(0, children.length - 1);

  return {
    node,
    depth,
    width: box.width,
    height: box.height,
    subtreeHeight: Math.max(box.height, childrenTotalHeight),
    children,
  };
}

function layoutSubtree(
  tree: MeasureTree,
  side: 'RIGHT' | 'LEFT',
  xStart: number,
  centerY: number,
  outNodes: Map<string, LayoutNode>
): void {
  const x = side === 'RIGHT' ? xStart : xStart - tree.width;
  const y = centerY - tree.height / 2;
  const strokeOffset = tree.depth === 1 ? 4.5 : tree.depth === 2 ? 3.5 : 3;
  const lineY = y + tree.height - strokeOffset;

  outNodes.set(tree.node.nodeId, {
    node: tree.node,
    depth: tree.depth,
    side,
    x,
    y,
    width: tree.width,
    height: tree.height,
    lineY,
    anchorInX: side === 'RIGHT' ? x : x + tree.width,
    anchorOutX: side === 'RIGHT' ? x + tree.width : x,
    colorIndex: tree.node.colorIndex,
  });

  if (tree.children.length === 0) return;

  const gap = SIBLING_VERTICAL_GAP;
  const childrenTotalHeight =
    tree.children.reduce((acc, c) => acc + c.subtreeHeight, 0) +
    gap * Math.max(0, tree.children.length - 1);

  let cursorY = centerY - childrenTotalHeight / 2;
  const nextXStart =
    side === 'RIGHT'
      ? x + tree.width + LEVEL_HORIZONTAL_GAP
      : x - LEVEL_HORIZONTAL_GAP;

  for (const child of tree.children) {
    const childCenterY = cursorY + child.subtreeHeight / 2;
    layoutSubtree(child, side, nextXStart, childCenterY, outNodes);
    cursorY += child.subtreeHeight + gap;
  }
}

export function buildBranchPath(parent: LayoutNode, child: LayoutNode): string {
  const startX =
    parent.depth === 0
      ? child.side === 'LEFT'
        ? parent.x + 12
        : parent.x + parent.width - 12
      : parent.anchorOutX;
  const startY = parent.depth === 0 ? parent.y + parent.height / 2 : parent.lineY;

  const endCurveX = child.anchorInX;
  const endCurveY = child.lineY;
  const endLineX = child.anchorOutX;

  const dx = endCurveX - startX;
  const cp1x = startX + dx * 0.48;
  const cp1y = startY;
  const cp2x = startX + dx * 0.52;
  const cp2y = endCurveY;

  return `M ${startX.toFixed(1)} ${startY.toFixed(1)} C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${endCurveX.toFixed(1)} ${endCurveY.toFixed(1)} L ${endLineX.toFixed(1)} ${endCurveY.toFixed(1)}`;
}

export interface ComputedLayout {
  nodes: LayoutNode[];
  nodeMap: Map<string, LayoutNode>;
  edges: LayoutEdge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
}

export function computeMindMapLayout(
  nodes: MindNode[],
  rootNodeId: string,
  layoutMode: LayoutMode
): ComputedLayout {
  const root = nodes.find((n) => n.nodeId === rootNodeId) ?? nodes[0];
  if (!root) {
    return {
      nodes: [],
      nodeMap: new Map(),
      edges: [],
      bounds: { minX: -100, minY: -50, maxX: 100, maxY: 50, width: 200, height: 100 },
    };
  }

  const visited = new Set<string>();
  const tree = buildMeasureTree(nodes, root, 0, visited);
  const nodeMap = new Map<string, LayoutNode>();

  const rootX = -tree.width / 2;
  const rootY = -tree.height / 2;

  const rootLayout: LayoutNode = {
    node: tree.node,
    depth: 0,
    side: 'CENTER',
    x: rootX,
    y: rootY,
    width: tree.width,
    height: tree.height,
    lineY: 0,
    anchorInX: rootX,
    anchorOutX: rootX + tree.width,
    colorIndex: tree.node.colorIndex,
  };
  nodeMap.set(tree.node.nodeId, rootLayout);

  const depth1Gap = SIBLING_VERTICAL_GAP + DEPTH1_EXTRA_VERTICAL_GAP;

  let rightBranches: MeasureTree[] = [];
  let leftBranches: MeasureTree[] = [];

  if (layoutMode === 'RIGHT') {
    rightBranches = tree.children;
  } else {
    // BALANCED: keep each depth-1 branch on its pinned/stable side and preserve vertical order
    // (never flip existing nodes left/right or swap vertical order when subtrees grow or siblings are added)
    const sideMap = resolveDepth1Sides(nodes, root.nodeId);
    for (const child of tree.children) {
      if (sideMap.get(child.node.nodeId) === 'LEFT') {
        leftBranches.push(child);
      } else {
        rightBranches.push(child);
      }
    }
  }

  const layoutSideGroup = (branches: MeasureTree[], side: 'RIGHT' | 'LEFT') => {
    if (branches.length === 0) return;
    const totalHeight =
      branches.reduce((acc, b) => acc + b.subtreeHeight, 0) +
      depth1Gap * Math.max(0, branches.length - 1);
    let cursorY = -totalHeight / 2;
    const startX =
      side === 'RIGHT'
        ? rootX + tree.width + LEVEL_HORIZONTAL_GAP
        : rootX - LEVEL_HORIZONTAL_GAP;

    for (const branch of branches) {
      const centerY = cursorY + branch.subtreeHeight / 2;
      layoutSubtree(branch, side, startX, centerY, nodeMap);
      cursorY += branch.subtreeHeight + depth1Gap;
    }
  };

  layoutSideGroup(rightBranches, 'RIGHT');
  layoutSideGroup(leftBranches, 'LEFT');

  const layoutNodes = Array.from(nodeMap.values());
  const edges: LayoutEdge[] = [];

  for (const layoutNode of layoutNodes) {
    if (layoutNode.depth === 0 || !layoutNode.node.parentId) continue;
    const parent = nodeMap.get(layoutNode.node.parentId);
    if (!parent) continue;
    edges.push({
      id: `${parent.node.nodeId}->${layoutNode.node.nodeId}`,
      parentId: parent.node.nodeId,
      childId: layoutNode.node.nodeId,
      depth: layoutNode.depth,
      colorIndex: layoutNode.colorIndex,
      path: buildBranchPath(parent, layoutNode),
    });
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ln of layoutNodes) {
    minX = Math.min(minX, ln.x);
    minY = Math.min(minY, ln.y);
    maxX = Math.max(maxX, ln.x + ln.width);
    maxY = Math.max(maxY, ln.y + ln.height);
  }

  if (!Number.isFinite(minX)) {
    minX = -100;
    minY = -50;
    maxX = 100;
    maxY = 50;
  }

  return {
    nodes: layoutNodes,
    nodeMap,
    edges,
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    },
  };
}
