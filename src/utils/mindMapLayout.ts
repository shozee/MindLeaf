import {
  type BranchSide,
  type LayoutEdge,
  type LayoutMode,
  type LayoutNode,
  type MindNode,
} from '../types/mindmap';
import { getChildren, resolveDepth1Sides } from './mindMapTree';

export const LEVEL_HORIZONTAL_GAP = 54;
export const SIBLING_VERTICAL_GAP = 14;
export const DEPTH1_EXTRA_VERTICAL_GAP = 8;

const ROOT_MIN_WIDTH = 136;
const ROOT_MAX_WIDTH = 300;
const ROOT_PAD_X = 24;
const ROOT_PAD_Y = 12;
const ROOT_LINE_HEIGHT = 24;

const BRANCH_MIN_WIDTH = 64;
const BRANCH_MAX_WIDTH = 280;
const BRANCH_PAD_X = 10;

export interface BranchBoxMetrics {
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  labelTopOffset: number;
  labelBottomClearance: number;
  strokeOffset: number;
}

export function getBranchBoxMetrics(depth: number): BranchBoxMetrics {
  // Single-line nodes across all depths share the exact same centerline offset:
  //   lineY - centerY = (lineHeight + labelTopOffset + labelBottomClearance) / 2 - strokeOffset = +11.5px
  // This preserves symmetric top/bottom ribbon tapering on horizontal chains while keeping
  // each label resting closely (~2.5-3.5px) right above its own branch underline.
  if (depth <= 1) {
    // 1-line height = 21 + 2 + 9 = 32; 32 / 2 - 4.5 = +11.5px; lineY - labelBottom = 4.5px (rMid = 4.21px)
    return {
      fontSize: 15,
      fontWeight: 700,
      lineHeight: 21,
      labelTopOffset: 2,
      labelBottomClearance: 9,
      strokeOffset: 4.5,
    };
  }
  if (depth === 2) {
    // 1-line height = 19 + 4 + 5 = 28; 28 / 2 - 2.5 = +11.5px; lineY - labelBottom = 2.5px (rMid = 2.50px)
    return {
      fontSize: 14,
      fontWeight: 500,
      lineHeight: 19,
      labelTopOffset: 4,
      labelBottomClearance: 5,
      strokeOffset: 2.5,
    };
  }
  // depth >= 3:
  // 1-line height = 19 + 4 + 4 = 27; 27 / 2 - 2.0 = +11.5px; lineY - labelBottom = 2.0px (rMid <= 1.64px)
  return {
    fontSize: 14,
    fontWeight: 500,
    lineHeight: 19,
    labelTopOffset: 4,
    labelBottomClearance: 4,
    strokeOffset: 2.0,
  };
}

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

export function getBranchThicknessAtDepth(depth: number): number {
  const d = Math.max(0, depth);
  // Smooth continuous geometric taper across depths:
  // d=0 (root): 11.2px -> d=1: 6.4px -> d=2: 4.0px -> d=3: 2.75px -> d=4: 2.1px -> 1.6px+
  return 1.5 + 9.7 * Math.pow(0.505, d);
}

export function getBranchStrokeWidth(depth: number, isSelected: boolean): number {
  const base = getBranchThicknessAtDepth(depth);
  return isSelected ? base + 1.0 : base;
}

const LINK_ICON_RESERVE = 24;

function measureNodeBox(
  text: string,
  depth: number,
  hasLink = false
): { width: number; height: number } {
  const displayText = text.length > 0 ? text : ' ';
  const fontFamily = '"Noto Sans JP", "Plus Jakarta Sans", sans-serif';
  const linkReserve = hasLink ? LINK_ICON_RESERVE : 0;

  if (depth === 0) {
    const font = `700 16px ${fontFamily}`;
    const rawLines = displayText.split('\n');
    const maxContentWidth = ROOT_MAX_WIDTH - ROOT_PAD_X * 2 - linkReserve;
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
      ROOT_MIN_WIDTH,
      Math.min(ROOT_MAX_WIDTH, Math.ceil(longestLine + ROOT_PAD_X * 2 + linkReserve + 4))
    );
    const height = Math.max(52, totalLines * ROOT_LINE_HEIGHT + ROOT_PAD_Y * 2);
    return { width, height };
  }

  const metrics = getBranchBoxMetrics(depth);
  const font = `${metrics.fontWeight} ${metrics.fontSize}px ${fontFamily}`;
  const maxContentWidth = BRANCH_MAX_WIDTH - BRANCH_PAD_X * 2 - linkReserve;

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
    Math.min(BRANCH_MAX_WIDTH, Math.ceil(longestLine + BRANCH_PAD_X * 2 + linkReserve + 8))
  );
  const height =
    Math.max(1, totalLines) * metrics.lineHeight +
    metrics.labelTopOffset +
    metrics.labelBottomClearance;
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
  const box = measureNodeBox(node.text, depth, Boolean(node.url));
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
  const { strokeOffset } = getBranchBoxMetrics(tree.depth);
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
  const dir = child.side === 'LEFT' ? -1 : 1;

  // Seamless thickness continuity:
  // startWidth equals the parent's exact endWidth, and endWidth equals children's exact startWidth
  const wStart = getBranchThicknessAtDepth(Math.max(0, child.depth - 1));
  const wEnd = getBranchThicknessAtDepth(child.depth);
  const wMid = wStart * 0.42 + wEnd * 0.58;

  const rStart = wStart / 2;
  const rMid = wMid / 2;
  const rEnd = wEnd / 2;

  const p0x = startX;
  const p0y = startY;
  const p1x = startX + dx * 0.48;
  const p1y = startY;
  const p2x = startX + dx * 0.52;
  const p2y = endCurveY;
  const p3x = endCurveX;
  const p3y = endCurveY;

  const SAMPLES = 16;
  const topPoints: Array<[number, number]> = [];
  const bottomPoints: Array<[number, number]> = [];

  for (let i = 0; i <= SAMPLES; i++) {
    const t = i / SAMPLES;
    const mt = 1 - t;

    // Cubic Bezier position B(t)
    const x =
      mt * mt * mt * p0x +
      3 * mt * mt * t * p1x +
      3 * mt * t * t * p2x +
      t * t * t * p3x;
    const y =
      mt * mt * mt * p0y +
      3 * mt * mt * t * p1y +
      3 * mt * t * t * p2y +
      t * t * t * p3y;

    // Analytical tangent B'(t)
    const tx =
      3 * mt * mt * (p1x - p0x) +
      6 * mt * t * (p2x - p1x) +
      3 * t * t * (p3x - p2x);
    const ty =
      3 * mt * mt * (p1y - p0y) +
      6 * mt * t * (p2y - p1y) +
      3 * t * t * (p3y - p2y);

    const len = Math.hypot(tx, ty);
    let nx = 0;
    let ny = -1;
    if (len > 1e-4) {
      const ux = tx / len;
      const uy = ty / len;
      // Consistent upward normal for both RIGHT (dir = 1) and LEFT (dir = -1) branches
      nx = dir * uy;
      ny = -dir * ux;
    }

    // Gentle ease-out taper along curve so slope transitions smoothly into the underline
    const ease = t * (1.25 - 0.25 * t);
    const r = rStart + (rMid - rStart) * ease;

    topPoints.push([x + nx * r, y + ny * r]);
    bottomPoints.push([x - nx * r, y - ny * r]);
  }

  const fmt = (n: number) => n.toFixed(1);
  const sweep = dir > 0 ? 1 : 0;

  const parts: string[] = [];
  parts.push(`M ${fmt(topPoints[0][0])} ${fmt(topPoints[0][1])}`);
  for (let i = 1; i < topPoints.length; i++) {
    parts.push(`L ${fmt(topPoints[i][0])} ${fmt(topPoints[i][1])}`);
  }

  // Tapered horizontal underline under the node text + rounded tip cap
  parts.push(`L ${fmt(endLineX)} ${fmt(endCurveY - rEnd)}`);
  parts.push(
    `A ${fmt(rEnd)} ${fmt(rEnd)} 0 0 ${sweep} ${fmt(endLineX)} ${fmt(endCurveY + rEnd)}`
  );

  // Return along the bottom edge back to the parent joint
  for (let i = bottomPoints.length - 1; i >= 0; i--) {
    parts.push(`L ${fmt(bottomPoints[i][0])} ${fmt(bottomPoints[i][1])}`);
  }

  // Rounded start cap sits concentrically on the parent's rounded tip for seamless multi-child forks
  parts.push(
    `A ${fmt(rStart)} ${fmt(rStart)} 0 0 ${sweep} ${fmt(topPoints[0][0])} ${fmt(topPoints[0][1])} Z`
  );

  return parts.join(' ');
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
