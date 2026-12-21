import {
  type BranchSide,
  type LayoutEdge,
  type LayoutMode,
  type LayoutNode,
  type MindNode,
} from '../types/mindmap';
import { parseInlineEmphasis, stripInlineEmphasisMarkers } from './nodeTextFormatting';

export const LEVEL_HORIZONTAL_GAP = 54;
export const SIBLING_VERTICAL_GAP = 14;
export const DEPTH1_EXTRA_VERTICAL_GAP = 8;

function getOrderedChildren(nodes: MindNode[], parentId: string): MindNode[] {
  return nodes
    .filter((n) => n.parentId === parentId)
    .sort((a, b) => a.orderIndex - b.orderIndex);
}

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
  //   lineY - centerY = (lineHeight + labelTopOffset + labelBottomClearance) / 2 - strokeOffset = +12.5px
  // This preserves symmetric top/bottom ribbon tapering on horizontal chains while keeping
  // each label resting closely right above its own branch underline without colliding with thicker trunks.
  if (depth <= 1) {
    // 1-line height = 21 + 4 + 12 = 37; 37 / 2 - 6.0 = +12.5px; lineY - labelBottom = 6.0px (rMid = 5.70px)
    return {
      fontSize: 15,
      fontWeight: 700,
      lineHeight: 21,
      labelTopOffset: 4,
      labelBottomClearance: 12,
      strokeOffset: 6.0,
    };
  }
  if (depth === 2) {
    // 1-line height = 19 + 6 + 6 = 31; 31 / 2 - 3.0 = +12.5px; lineY - labelBottom = 3.0px (rMid = 2.84px)
    return {
      fontSize: 14,
      fontWeight: 500,
      lineHeight: 19,
      labelTopOffset: 6,
      labelBottomClearance: 6,
      strokeOffset: 3.0,
    };
  }
  // depth >= 3:
  // 1-line height = 19 + 6 + 4 = 29; 29 / 2 - 2.0 = +12.5px; lineY - labelBottom = 2.0px (rMid <= 1.52px)
  return {
    fontSize: 14,
    fontWeight: 500,
    lineHeight: 19,
    labelTopOffset: 6,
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
  // High-contrast smooth geometric taper from bold root trunk to delicate leaf twigs:
  // d=0 (root): 17.0px -> d=1: 8.25px -> d=2: 4.23px -> d=3: 2.38px -> d=4: 1.53px -> d=5: 1.13px -> 0.8px+
  return 0.8 + 16.2 * Math.pow(0.46, d);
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
  const plainText = stripInlineEmphasisMarkers(text);
  const displayText = plainText.length > 0 ? plainText : ' ';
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

function measureRichLineWidth(
  rawLine: string,
  fontSize: number,
  fontWeight: number,
  fontFamily: string
): number {
  if (!rawLine) return 0;
  const normalFont = `${fontWeight} ${fontSize}px ${fontFamily}`;
  if (!rawLine.includes('*') && !rawLine.includes('=')) {
    return measureTextLineWidth(rawLine, normalFont);
  }
  const boldFont = `${Math.max(700, fontWeight)} ${fontSize}px ${fontFamily}`;
  const segments = parseInlineEmphasis(rawLine);
  let total = 0;
  for (const seg of segments) {
    if (!seg.text) continue;
    if (seg.emphasized) {
      total += measureTextLineWidth(seg.text, boldFont) + 8;
    } else {
      total += measureTextLineWidth(seg.text, normalFont);
    }
  }
  return total;
}

function tokenizeForWrap(text: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/[A-Za-z0-9._:/?&#%+-]/.test(ch)) {
      let j = i + 1;
      while (j < text.length && /[A-Za-z0-9._:/?&#%+-]/.test(text[j])) {
        j++;
      }
      tokens.push(text.slice(i, j));
      i = j;
    } else {
      tokens.push(ch);
      i++;
    }
  }
  return tokens;
}

function measureWrappedText(
  rawText: string,
  fontSize: number,
  fontWeight: number,
  fontFamily: string,
  maxContentWidth: number
): { longestLine: number; totalLines: number } {
  const safeMax = Math.max(24, maxContentWidth);
  const wrapLimit = safeMax * 0.96;
  const normalFont = `${fontWeight} ${fontSize}px ${fontFamily}`;
  const boldFont = `${Math.max(700, fontWeight)} ${fontSize}px ${fontFamily}`;
  const rawLines = rawText.split('\n');

  let totalLines = 0;
  let longestLine = 0;

  for (const rawLine of rawLines) {
    if (!rawLine) {
      totalLines += 1;
      continue;
    }

    const fullWidth = measureRichLineWidth(rawLine, fontSize, fontWeight, fontFamily);
    if (fullWidth <= safeMax) {
      totalLines += 1;
      longestLine = Math.max(longestLine, fullWidth);
      continue;
    }

    const segments = parseInlineEmphasis(rawLine);
    let currentLineWidth = 0;
    let lineCountForParagraph = 1;

    for (const seg of segments) {
      const segFont = seg.emphasized ? boldFont : normalFont;
      const segPad = seg.emphasized ? 8 : 0;
      const tokens = tokenizeForWrap(seg.text);
      let addedPad = false;

      for (const token of tokens) {
        const extra = !addedPad ? segPad : 0;
        const tokenWidth = measureTextLineWidth(token, segFont) + extra;
        addedPad = true;

        if (currentLineWidth === 0) {
          if (tokenWidth <= wrapLimit) {
            currentLineWidth = tokenWidth;
          } else {
            for (const ch of token) {
              const chW = measureTextLineWidth(ch, segFont);
              if (currentLineWidth > 0 && currentLineWidth + chW > wrapLimit) {
                lineCountForParagraph += 1;
                currentLineWidth = chW;
              } else {
                currentLineWidth += chW;
              }
            }
          }
        } else if (currentLineWidth + tokenWidth <= wrapLimit) {
          currentLineWidth += tokenWidth;
        } else {
          if (token.trim().length === 0) {
            continue;
          }
          lineCountForParagraph += 1;
          if (tokenWidth <= wrapLimit) {
            currentLineWidth = tokenWidth;
          } else {
            currentLineWidth = 0;
            for (const ch of token) {
              const chW = measureTextLineWidth(ch, segFont);
              if (currentLineWidth > 0 && currentLineWidth + chW > wrapLimit) {
                lineCountForParagraph += 1;
                currentLineWidth = chW;
              } else {
                currentLineWidth += chW;
              }
            }
          }
        }
      }
    }

    totalLines += lineCountForParagraph;
    longestLine = safeMax;
  }

  return {
    longestLine,
    totalLines: Math.max(1, totalLines),
  };
}

function measureRadialNodeBox(
  text: string,
  depth: number,
  hasLink = false
): { width: number; height: number } {
  const displayText = text.length > 0 ? text : ' ';
  const fontFamily = '"Noto Sans JP", "Plus Jakarta Sans", sans-serif';
  const linkReserve = hasLink ? LINK_ICON_RESERVE : 0;
  // Reserve full 2px border on all sides so selecting/editing never changes text wrap
  const borderTotal = 4;

  if (depth === 0) {
    const fontSize = 16;
    const fontWeight = 700;
    const maxW = 460;
    const padX = 24;
    const padY = 10;
    const lineHeight = 24;
    const maxContentWidth = maxW - padX * 2 - borderTotal - linkReserve;
    const { longestLine, totalLines } = measureWrappedText(
      displayText,
      fontSize,
      fontWeight,
      fontFamily,
      maxContentWidth
    );
    const effectivePadY = totalLines > 1 ? padY + 2 : padY;
    return {
      width: Math.max(
        120,
        Math.min(maxW, Math.ceil(longestLine + padX * 2 + borderTotal + linkReserve + 10))
      ),
      height: Math.max(48, totalLines * lineHeight + effectivePadY * 2 + borderTotal),
    };
  }

  const isDepth1 = depth === 1;
  const fontSize = isDepth1 ? 14 : 13;
  const fontWeight = isDepth1 ? 600 : 500;
  const lineHeight = isDepth1 ? 20 : 18;
  const padX = isDepth1 ? 14 : 12;
  const padY = isDepth1 ? 6 : 5;
  const minW = isDepth1 ? 58 : 48;
  // Keep radial pills on a single clean horizontal line as much as possible before wrapping
  const maxW = isDepth1 ? 420 : 380;
  const maxContentWidth = maxW - padX * 2 - borderTotal - linkReserve;

  const { longestLine, totalLines } = measureWrappedText(
    displayText,
    fontSize,
    fontWeight,
    fontFamily,
    maxContentWidth
  );
  const effectivePadY = totalLines > 1 ? padY + 2 : padY;

  return {
    width: Math.max(
      minW,
      Math.min(maxW, Math.ceil(longestLine + padX * 2 + borderTotal + linkReserve + 10))
    ),
    height: totalLines * lineHeight + effectivePadY * 2 + borderTotal,
  };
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
  const rawChildren = getOrderedChildren(nodes, node.nodeId).filter((c) => !visited.has(c.nodeId));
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

function buildRadialNeuronBranchPath(
  parent: LayoutNode,
  child: LayoutNode,
  grandParent?: LayoutNode
): string {
  const p0x = parent.x + parent.width / 2;
  const p0y = parent.y + parent.height / 2;
  const p3x = child.x + child.width / 2;
  const p3y = child.y + child.height / 2;

  const vx = p3x - p0x;
  const vy = p3y - p0y;
  const dist = Math.hypot(vx, vy);
  if (dist < 1e-3) return '';

  const ux = vx / dist;
  const uy = vy / dist;
  const px = -uy;
  const py = ux;

  let p1x: number;
  let p1y: number;
  let p2x: number;
  let p2y: number;
  let wStart: number;
  let wEnd: number;

  if (parent.depth === 0) {
    // Primary neuron trunk emerging from central hub with gentle organic sweep
    wStart = 9.4;
    wEnd = 2.4;
    const bowSign = ux * uy >= 0 ? 1 : -1;
    p1x = p0x + ux * (dist * 0.36) + px * (dist * 0.12 * bowSign);
    p1y = p0y + uy * (dist * 0.36) + py * (dist * 0.12 * bowSign);
    p2x = p3x - ux * (dist * 0.34) - px * (dist * 0.05 * bowSign);
    p2y = p3y - uy * (dist * 0.34) - py * (dist * 0.05 * bowSign);
  } else {
    // Organic dendrite curve: leaves parent along parent's incoming flow vector,
    // then gracefully arcs into the child pill
    if (child.depth === 2) {
      wStart = 2.5;
      wEnd = 1.5;
    } else if (child.depth === 3) {
      wStart = 1.65;
      wEnd = 1.25;
    } else {
      wStart = 1.3;
      wEnd = 1.05;
    }

    let flowX = p0x;
    let flowY = p0y;
    if (grandParent) {
      flowX = p0x - (grandParent.x + grandParent.width / 2);
      flowY = p0y - (grandParent.y + grandParent.height / 2);
    }
    const flowLen = Math.hypot(flowX, flowY);
    const fx = flowLen > 1e-3 ? flowX / flowLen : ux;
    const fy = flowLen > 1e-3 ? flowY / flowLen : uy;

    const cross = fx * uy - fy * ux;
    const straightBias = Math.abs(cross) < 0.16 ? (cross >= 0 ? 1 : -1) * dist * 0.075 : 0;

    p1x = p0x + fx * (dist * 0.38) + px * straightBias;
    p1y = p0y + fy * (dist * 0.38) + py * straightBias;
    p2x = p3x - ux * (dist * 0.3) - px * (straightBias * 0.45);
    p2y = p3y - uy * (dist * 0.3) - py * (straightBias * 0.45);
  }

  const rStart = wStart / 2;
  const rEnd = wEnd / 2;
  const SAMPLES = 20;
  const leftPoints: Array<[number, number]> = [];
  const rightPoints: Array<[number, number]> = [];

  for (let i = 0; i <= SAMPLES; i++) {
    const t = i / SAMPLES;
    const mt = 1 - t;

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

    const tx =
      3 * mt * mt * (p1x - p0x) +
      6 * mt * t * (p2x - p1x) +
      3 * t * t * (p3x - p2x);
    const ty =
      3 * mt * mt * (p1y - p0y) +
      6 * mt * t * (p2y - p1y) +
      3 * t * t * (p3y - p2y);

    const len = Math.hypot(tx, ty);
    let nx = px;
    let ny = py;
    if (len > 1e-4) {
      nx = -ty / len;
      ny = tx / len;
    }

    // Smooth ease-out taper from root/parent to child pill
    const ease = t * (1.35 - 0.35 * t);
    const r = rStart + (rEnd - rStart) * ease;

    leftPoints.push([x + nx * r, y + ny * r]);
    rightPoints.push([x - nx * r, y - ny * r]);
  }

  const fmt = (n: number) => n.toFixed(1);
  const parts: string[] = [];
  parts.push(`M ${fmt(leftPoints[0][0])} ${fmt(leftPoints[0][1])}`);
  for (let i = 1; i < leftPoints.length; i++) {
    parts.push(`L ${fmt(leftPoints[i][0])} ${fmt(leftPoints[i][1])}`);
  }
  const lastL = leftPoints[leftPoints.length - 1];
  const lastR = rightPoints[rightPoints.length - 1];
  parts.push(`A ${fmt(rEnd)} ${fmt(rEnd)} 0 0 1 ${fmt(lastR[0])} ${fmt(lastR[1])}`);
  for (let i = rightPoints.length - 2; i >= 0; i--) {
    parts.push(`L ${fmt(rightPoints[i][0])} ${fmt(rightPoints[i][1])}`);
  }
  parts.push(
    `A ${fmt(rStart)} ${fmt(rStart)} 0 0 1 ${fmt(leftPoints[0][0])} ${fmt(leftPoints[0][1])} Z`
  );
  // Keep reference to lastL used cleanly (path ends at lastL before arc)
  void lastL;
  return parts.join(' ');
}

export function buildBranchPath(
  parent: LayoutNode,
  child: LayoutNode,
  isLeaf = false,
  layoutMode: LayoutMode = 'BALANCED',
  grandParent?: LayoutNode
): string {
  if (layoutMode === 'RADIAL') {
    return buildRadialNeuronBranchPath(parent, child, grandParent);
  }

  const isRootEdge = parent.depth === 0;
  const startX = isRootEdge ? parent.x + parent.width / 2 : parent.anchorOutX;
  const startY = isRootEdge ? parent.y + parent.height / 2 : parent.lineY;

  const endCurveX = child.anchorInX;
  const endCurveY = child.lineY;
  const endLineX = child.anchorOutX;

  const dx = endCurveX - startX;
  const dy = endCurveY - startY;
  const dir = child.side === 'LEFT' ? -1 : 1;

  // Seamless thickness continuity:
  // startWidth equals the parent's exact endWidth; non-leaf endWidth equals children's startWidth;
  // terminal leaf nodes taper further toward a fine organic tip.
  const wStart = getBranchThicknessAtDepth(Math.max(0, child.depth - 1));
  const wJointEnd = getBranchThicknessAtDepth(child.depth);
  const wMid = wStart * 0.36 + wJointEnd * 0.64;
  const wEnd = isLeaf ? Math.max(0.75, wJointEnd * 0.65) : wJointEnd;

  const rStart = wStart / 2;
  const rMid = wMid / 2;
  const rEnd = wEnd / 2;

  const p0x = startX;
  const p0y = startY;
  let p1x: number;
  let p1y: number;
  let p2x: number;
  let p2y: number;

  if (isRootEdge) {
    // Launch radially out of the central root hub along the spoke direction, then glide
    // horizontally into the depth-1 node underline with zero kink.
    const absDx = Math.abs(dx);
    const leadIn = Math.min(64, Math.min(absDx * 0.55, Math.max(24, absDx * 0.46)));
    p1x = startX + dx * 0.34;
    p1y = startY + dy * 0.64;
    p2x = endCurveX - dir * leadIn;
    p2y = endCurveY;
  } else {
    p1x = startX + dx * 0.48;
    p1y = startY;
    p2x = startX + dx * 0.52;
    p2y = endCurveY;
  }
  const p3x = endCurveX;
  const p3y = endCurveY;

  const SAMPLES = isRootEdge ? 20 : 16;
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

const BALANCE_DIFF_EPS = 0.5;
const EXACT_PARTITION_LIMIT = 18;

interface BalanceScore {
  diff: number;
  flips: number;
  firstOnRight: number;
  rightHeavier: number;
  countDiff: number;
  transitions: number;
}

function calcSideGroupHeight(heightSum: number, count: number, gap: number): number {
  return count <= 0 ? 0 : heightSum + gap * (count - 1);
}

function isBetterBalanceScore(candidate: BalanceScore, best: BalanceScore): boolean {
  if (candidate.diff + BALANCE_DIFF_EPS < best.diff) return true;
  if (best.diff + BALANCE_DIFF_EPS < candidate.diff) return false;
  if (candidate.flips !== best.flips) return candidate.flips < best.flips;
  if (candidate.firstOnRight !== best.firstOnRight) {
    return candidate.firstOnRight < best.firstOnRight;
  }
  if (candidate.rightHeavier !== best.rightHeavier) {
    return candidate.rightHeavier < best.rightHeavier;
  }
  if (candidate.countDiff !== best.countDiff) return candidate.countDiff < best.countDiff;
  return candidate.transitions < best.transitions;
}

function evaluateBranchSides(
  branches: MeasureTree[],
  sides: Array<'LEFT' | 'RIGHT'>,
  gap: number
): BalanceScore {
  let rightSum = 0;
  let rightCount = 0;
  let leftSum = 0;
  let leftCount = 0;
  let flips = 0;
  let transitions = 0;

  for (let i = 0; i < branches.length; i++) {
    const side = sides[i];
    const b = branches[i];
    if (side === 'LEFT') {
      leftSum += b.subtreeHeight;
      leftCount += 1;
    } else {
      rightSum += b.subtreeHeight;
      rightCount += 1;
    }
    if ((b.node.side === 'LEFT' || b.node.side === 'RIGHT') && b.node.side !== side) {
      flips += 1;
    }
    if (i > 0 && sides[i - 1] !== side) {
      transitions += 1;
    }
  }

  const rightH = calcSideGroupHeight(rightSum, rightCount, gap);
  const leftH = calcSideGroupHeight(leftSum, leftCount, gap);

  return {
    diff: Math.abs(rightH - leftH),
    flips,
    firstOnRight: branches.length > 0 && sides[0] === 'RIGHT' ? 0 : 1,
    rightHeavier: rightH >= leftH - BALANCE_DIFF_EPS ? 0 : 1,
    countDiff: Math.abs(rightCount - leftCount),
    transitions,
  };
}

function partitionDepth1Branches(
  branches: MeasureTree[],
  respectPinned: boolean
): Map<string, 'LEFT' | 'RIGHT'> {
  const sideMap = new Map<string, 'LEFT' | 'RIGHT'>();
  const n = branches.length;
  if (n === 0) return sideMap;

  const gap = SIBLING_VERTICAL_GAP + DEPTH1_EXTRA_VERTICAL_GAP;
  const fixedSides: Array<'LEFT' | 'RIGHT' | null> = new Array(n).fill(null);
  const freeIndices: number[] = [];

  let fixedRightSum = 0;
  let fixedRightCount = 0;
  let fixedLeftSum = 0;
  let fixedLeftCount = 0;

  for (let i = 0; i < n; i++) {
    const pinned = branches[i].node.side;
    if (respectPinned && (pinned === 'LEFT' || pinned === 'RIGHT')) {
      fixedSides[i] = pinned;
      if (pinned === 'LEFT') {
        fixedLeftSum += branches[i].subtreeHeight;
        fixedLeftCount += 1;
      } else {
        fixedRightSum += branches[i].subtreeHeight;
        fixedRightCount += 1;
      }
    } else {
      freeIndices.push(i);
    }
  }

  if (freeIndices.length === 0) {
    for (let i = 0; i < n; i++) {
      sideMap.set(branches[i].node.nodeId, fixedSides[i] ?? 'RIGHT');
    }
    return sideMap;
  }

  // Seed with LPT (tallest-first) greedy assignment for immediate strong upper bound
  const greedySides: Array<'LEFT' | 'RIGHT'> = fixedSides.map((s) => s ?? 'RIGHT');
  let gRightSum = fixedRightSum;
  let gRightCount = fixedRightCount;
  let gLeftSum = fixedLeftSum;
  let gLeftCount = fixedLeftCount;

  const sortedFreeByHeight = [...freeIndices].sort((a, b) => {
    const dh = branches[b].subtreeHeight - branches[a].subtreeHeight;
    if (Math.abs(dh) > 0.01) return dh;
    return a - b;
  });

  for (const idx of sortedFreeByHeight) {
    const h = branches[idx].subtreeHeight;
    const nextRightH = calcSideGroupHeight(gRightSum + h, gRightCount + 1, gap);
    const curLeftH = calcSideGroupHeight(gLeftSum, gLeftCount, gap);
    const diffIfRight = Math.abs(nextRightH - curLeftH);

    const curRightH = calcSideGroupHeight(gRightSum, gRightCount, gap);
    const nextLeftH = calcSideGroupHeight(gLeftSum + h, gLeftCount + 1, gap);
    const diffIfLeft = Math.abs(curRightH - nextLeftH);

    let choose: 'LEFT' | 'RIGHT';
    if (diffIfRight + BALANCE_DIFF_EPS < diffIfLeft) {
      choose = 'RIGHT';
    } else if (diffIfLeft + BALANCE_DIFF_EPS < diffIfRight) {
      choose = 'LEFT';
    } else if (branches[idx].node.side === 'LEFT' || branches[idx].node.side === 'RIGHT') {
      choose = branches[idx].node.side;
    } else {
      choose = curRightH <= curLeftH + BALANCE_DIFF_EPS ? 'RIGHT' : 'LEFT';
    }

    greedySides[idx] = choose;
    if (choose === 'LEFT') {
      gLeftSum += h;
      gLeftCount += 1;
    } else {
      gRightSum += h;
      gRightCount += 1;
    }
  }

  let bestSides = [...greedySides];
  let bestScore = evaluateBranchSides(branches, bestSides, gap);

  if (freeIndices.length <= EXACT_PARTITION_LIMIT) {
    // Exact branch-and-bound DFS over free branches (sorted tallest-first for aggressive pruning)
    const order = sortedFreeByHeight;
    const m = order.length;
    const suffixHeightSum = new Array<number>(m + 1).fill(0);
    for (let i = m - 1; i >= 0; i--) {
      suffixHeightSum[i] = suffixHeightSum[i + 1] + branches[order[i]].subtreeHeight;
    }

    const workingSides: Array<'LEFT' | 'RIGHT'> = [...bestSides];

    const dfs = (
      pos: number,
      rSum: number,
      rCount: number,
      lSum: number,
      lCount: number
    ) => {
      if (pos === m) {
        const rH = calcSideGroupHeight(rSum, rCount, gap);
        const lH = calcSideGroupHeight(lSum, lCount, gap);
        const diff = Math.abs(rH - lH);
        if (diff > bestScore.diff + BALANCE_DIFF_EPS) return;
        const score = evaluateBranchSides(branches, workingSides, gap);
        if (isBetterBalanceScore(score, bestScore)) {
          bestScore = score;
          bestSides = [...workingSides];
        }
        return;
      }

      const rH = calcSideGroupHeight(rSum, rCount, gap);
      const lH = calcSideGroupHeight(lSum, lCount, gap);
      const maxGain = suffixHeightSum[pos] + gap * (m - pos);
      if (Math.abs(rH - lH) - maxGain > bestScore.diff + BALANCE_DIFF_EPS) {
        return;
      }

      const idx = order[pos];
      const h = branches[idx].subtreeHeight;
      const preferRightFirst = rH <= lH;

      if (preferRightFirst) {
        workingSides[idx] = 'RIGHT';
        dfs(pos + 1, rSum + h, rCount + 1, lSum, lCount);
        workingSides[idx] = 'LEFT';
        dfs(pos + 1, rSum, rCount, lSum + h, lCount + 1);
      } else {
        workingSides[idx] = 'LEFT';
        dfs(pos + 1, rSum, rCount, lSum + h, lCount + 1);
        workingSides[idx] = 'RIGHT';
        dfs(pos + 1, rSum + h, rCount + 1, lSum, lCount);
      }
    };

    dfs(0, fixedRightSum, fixedRightCount, fixedLeftSum, fixedLeftCount);
  } else {
    // Local search (1-move & 2-swap hill climbing) for very wide maps (> 18 depth-1 branches)
    const candidateSides = [...bestSides];
    for (let pass = 0; pass < 40; pass++) {
      let improved = false;

      // 1-branch move
      for (const idx of freeIndices) {
        const prev = candidateSides[idx];
        candidateSides[idx] = prev === 'RIGHT' ? 'LEFT' : 'RIGHT';
        const score = evaluateBranchSides(branches, candidateSides, gap);
        if (isBetterBalanceScore(score, bestScore)) {
          bestScore = score;
          bestSides = [...candidateSides];
          improved = true;
        } else {
          candidateSides[idx] = prev;
        }
      }

      // 2-branch swap across opposite sides
      for (let a = 0; a < freeIndices.length; a++) {
        const i = freeIndices[a];
        for (let b = a + 1; b < freeIndices.length; b++) {
          const j = freeIndices[b];
          if (candidateSides[i] === candidateSides[j]) continue;
          const prevI = candidateSides[i];
          const prevJ = candidateSides[j];
          candidateSides[i] = prevJ;
          candidateSides[j] = prevI;
          const score = evaluateBranchSides(branches, candidateSides, gap);
          if (isBetterBalanceScore(score, bestScore)) {
            bestScore = score;
            bestSides = [...candidateSides];
            improved = true;
          } else {
            candidateSides[i] = prevI;
            candidateSides[j] = prevJ;
          }
        }
      }

      if (!improved) break;
    }
  }

  for (let i = 0; i < n; i++) {
    sideMap.set(branches[i].node.nodeId, bestSides[i]);
  }
  return sideMap;
}

export function resolveBalancedDepth1Sides(
  nodes: MindNode[],
  rootNodeId: string,
  options?: { respectPinned?: boolean }
): Map<string, 'LEFT' | 'RIGHT'> {
  const root = nodes.find((n) => n.nodeId === rootNodeId) ?? nodes[0];
  if (!root) return new Map();
  const visited = new Set<string>();
  const tree = buildMeasureTree(nodes, root, 0, visited);
  return partitionDepth1Branches(tree.children, options?.respectPinned ?? true);
}

export function measureDepth1SideHeights(
  nodes: MindNode[],
  rootNodeId: string,
  sideMap: Map<string, 'LEFT' | 'RIGHT'>
): { leftHeight: number; rightHeight: number; leftCount: number; rightCount: number } {
  const root = nodes.find((n) => n.nodeId === rootNodeId) ?? nodes[0];
  if (!root) {
    return { leftHeight: 0, rightHeight: 0, leftCount: 0, rightCount: 0 };
  }
  const visited = new Set<string>();
  const tree = buildMeasureTree(nodes, root, 0, visited);
  const gap = SIBLING_VERTICAL_GAP + DEPTH1_EXTRA_VERTICAL_GAP;

  let leftSum = 0;
  let leftCount = 0;
  let rightSum = 0;
  let rightCount = 0;

  for (const child of tree.children) {
    if (sideMap.get(child.node.nodeId) === 'LEFT') {
      leftSum += child.subtreeHeight;
      leftCount += 1;
    } else {
      rightSum += child.subtreeHeight;
      rightCount += 1;
    }
  }

  return {
    leftHeight: calcSideGroupHeight(leftSum, leftCount, gap),
    rightHeight: calcSideGroupHeight(rightSum, rightCount, gap),
    leftCount,
    rightCount,
  };
}

export function rebalanceDepth1Sides(nodes: MindNode[], rootNodeId: string): MindNode[] {
  const optimalSideMap = resolveBalancedDepth1Sides(nodes, rootNodeId, {
    respectPinned: false,
  });
  return nodes.map((n) => {
    if (n.parentId === rootNodeId) {
      const side = optimalSideMap.get(n.nodeId);
      if (side && n.side !== side) {
        return { ...n, side };
      }
      return n;
    }
    if (n.side !== undefined) {
      const { side: _removed, ...rest } = n;
      return rest;
    }
    return n;
  });
}

interface RadialTree {
  node: MindNode;
  depth: number;
  width: number;
  height: number;
  leafWeight: number;
  children: RadialTree[];
}

function buildRadialMeasureTree(
  nodes: MindNode[],
  node: MindNode,
  depth: number,
  visited: Set<string>
): RadialTree {
  visited.add(node.nodeId);
  const box = measureRadialNodeBox(node.text, depth, Boolean(node.url));
  const rawChildren = getOrderedChildren(nodes, node.nodeId).filter((c) => !visited.has(c.nodeId));
  const children = rawChildren.map((child) =>
    buildRadialMeasureTree(nodes, child, depth + 1, visited)
  );

  const leafWeight =
    children.length === 0
      ? 1 +
        Math.min(0.85, box.width / 280) +
        Math.min(0.45, Math.max(0, box.height - 36) / 60)
      : Math.max(1.25, children.reduce((acc, c) => acc + c.leafWeight, 0));

  return {
    node,
    depth,
    width: box.width,
    height: box.height,
    leafWeight,
    children,
  };
}

function computeRadialNeuronLayout(nodes: MindNode[], root: MindNode): ComputedLayout {
  const visited = new Set<string>();
  const tree = buildRadialMeasureTree(nodes, root, 0, visited);

  interface PlacedRadial {
    node: MindNode;
    depth: number;
    width: number;
    height: number;
    cx: number;
    cy: number;
    parentIdx: number;
    minParentDist: number;
    idealParentDist: number;
  }

  const placed: PlacedRadial[] = [];
  const rootIdx = 0;
  placed.push({
    node: tree.node,
    depth: 0,
    width: tree.width,
    height: tree.height,
    cx: 0,
    cy: 0,
    parentIdx: -1,
    minParentDist: 0,
    idealParentDist: 0,
  });

  const edgeClearance = (w: number, h: number, angle: number): number =>
    Math.hypot((w / 2) * Math.cos(angle), (h / 2) * Math.sin(angle));

  const placeChildren = (
    parentTree: RadialTree,
    parentIdx: number,
    parentAngle: number,
    wedgeStart: number,
    wedgeEnd: number
  ) => {
    const children = parentTree.children;
    const m = children.length;
    if (m === 0) return;

    const parent = placed[parentIdx];
    const weights = children.map((c) => Math.pow(c.leafWeight, 0.85));
    const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;

    if (parentTree.depth === 0) {
      // Depth-1 branches radiate around the full 360° circle
      const rx1 = parent.width / 2 + 136 + Math.min(90, Math.max(0, m - 4) * 16);
      const ry1 = parent.height / 2 + 128 + Math.min(90, Math.max(0, m - 4) * 16);

      const spans = weights.map((w) => (w / totalWeight) * Math.PI * 2);
      // Place branch 0 cleanly at top (-PI/2) when >= 3 branches, or horizontally when 1-2 branches
      let cursor =
        m === 1
          ? -spans[0] / 2
          : m === 2
            ? -spans[0] / 2
            : -Math.PI / 2 - spans[0] / 2;

      for (let i = 0; i < m; i++) {
        const child = children[i];
        const span = spans[i];
        const angle =
          m === 1 ? 0 : m === 2 ? (i === 0 ? 0 : Math.PI) : cursor + span / 2;

        const rBase = Math.hypot(rx1 * Math.cos(angle), ry1 * Math.sin(angle));
        const extraCrowd = child.children.length >= 4 ? 26 : 0;
        const dist = rBase + extraCrowd;
        const cx = Math.cos(angle) * dist;
        const cy = Math.sin(angle) * dist;
        const minDist =
          edgeClearance(parent.width, parent.height, angle) +
          edgeClearance(child.width, child.height, angle) +
          48;

        const childIdx = placed.length;
        placed.push({
          node: child.node,
          depth: child.depth,
          width: child.width,
          height: child.height,
          cx,
          cy,
          parentIdx,
          minParentDist: minDist,
          idealParentDist: dist,
        });

        const childWedgeStart = m <= 2 ? angle - Math.PI * 0.46 : cursor;
        const childWedgeEnd = m <= 2 ? angle + Math.PI * 0.46 : cursor + span;
        placeChildren(child, childIdx, angle, childWedgeStart, childWedgeEnd);
        cursor += span;
      }
      return;
    }

    // Depth 2+ branches fan radially outward from their parent's outward direction
    const allocatedSpan = Math.max(0.35, wedgeEnd - wedgeStart);
    const desiredSpread =
      m === 1
        ? 0
        : Math.min(
            Math.PI * 1.24,
            Math.max(allocatedSpan * 1.18, Math.min(Math.PI * 1.12, (m - 1) * 0.44))
          );

    const fanStart = parentAngle - desiredSpread / 2;
    let cursor = fanStart;

    for (let i = 0; i < m; i++) {
      const child = children[i];
      const frac = weights[i] / totalWeight;
      const subSpan = m === 1 ? allocatedSpan : desiredSpread * frac;
      const angle = m === 1 ? parentAngle : cursor + subSpan / 2;

      const pEdge = edgeClearance(parent.width, parent.height, angle);
      const cEdge = edgeClearance(child.width, child.height, angle);
      const baseGap = child.depth === 2 ? 68 : 56;
      const crowdPush = m >= 5 ? Math.min(44, (m - 4) * 9) : 0;
      const stagger = m >= 4 && i % 2 === 1 ? 26 : 0;
      const dist = pEdge + cEdge + baseGap + crowdPush + stagger;

      const cx = parent.cx + Math.cos(angle) * dist;
      const cy = parent.cy + Math.sin(angle) * dist;
      const minDist = pEdge + cEdge + 26;

      const childIdx = placed.length;
      placed.push({
        node: child.node,
        depth: child.depth,
        width: child.width,
        height: child.height,
        cx,
        cy,
        parentIdx,
        minParentDist: minDist,
        idealParentDist: dist,
      });

      placeChildren(child, childIdx, angle, cursor, cursor + subSpan);
      cursor += subSpan;
    }
  };

  placeChildren(tree, rootIdx, 0, 0, Math.PI * 2);

  // Deterministic pairwise AABB collision relaxation so rounded pill boxes NEVER overlap
  const padX = 12;
  const padY = 10;
  const count = placed.length;

  for (let iter = 0; iter < 64; iter++) {
    let anyOverlap = false;

    for (let i = 0; i < count; i++) {
      const a = placed[i];
      for (let j = i + 1; j < count; j++) {
        const b = placed[j];
        const dx = b.cx - a.cx;
        const dy = b.cy - a.cy;
        const reqX = (a.width + b.width) / 2 + padX;
        const reqY = (a.height + b.height) / 2 + padY;
        const ox = reqX - Math.abs(dx);
        const oy = reqY - Math.abs(dy);

        if (ox > 0 && oy > 0) {
          anyOverlap = true;
          let pushX = 0;
          let pushY = 0;

          if (ox < oy * 1.15) {
            const signX =
              Math.abs(dx) > 0.1
                ? Math.sign(dx)
                : b.cx + a.cx >= 0
                  ? 1
                  : -1;
            pushX = signX * (ox + 1.5);
          } else {
            const signY =
              Math.abs(dy) > 0.1
                ? Math.sign(dy)
                : b.cy + a.cy >= 0
                  ? 1
                  : -1;
            pushY = signY * (oy + 1.5);
          }

          if (i === 0) {
            // Root stays anchored at (0, 0)
            b.cx += pushX;
            b.cy += pushY;
          } else if (a.depth < b.depth) {
            a.cx -= pushX * 0.25;
            a.cy -= pushY * 0.25;
            b.cx += pushX * 0.75;
            b.cy += pushY * 0.75;
          } else if (b.depth < a.depth) {
            a.cx -= pushX * 0.75;
            a.cy -= pushY * 0.75;
            b.cx += pushX * 0.25;
            b.cy += pushY * 0.25;
          } else {
            a.cx -= pushX * 0.5;
            a.cy -= pushY * 0.5;
            b.cx += pushX * 0.5;
            b.cy += pushY * 0.5;
          }
        }
      }
    }

    // Keep children safely outside their parent & softly cohesive during early passes
    for (let i = 1; i < count; i++) {
      const n = placed[i];
      const p = placed[n.parentIdx];
      const vx = n.cx - p.cx;
      const vy = n.cy - p.cy;
      const d = Math.hypot(vx, vy);

      if (d < n.minParentDist) {
        const ux = d > 1e-3 ? vx / d : Math.cos(i);
        const uy = d > 1e-3 ? vy / d : Math.sin(i);
        n.cx = p.cx + ux * n.minParentDist;
        n.cy = p.cy + uy * n.minParentDist;
      } else if (iter < 26 && d > n.idealParentDist * 1.45) {
        const pull = (d - n.idealParentDist * 1.45) * 0.08;
        n.cx -= (vx / d) * pull;
        n.cy -= (vy / d) * pull;
      }

      // Keep depth 2+ nodes radially outside their parent's distance from the origin
      if (n.depth >= 2 && iter < 36) {
        const pOriginD = Math.hypot(p.cx, p.cy);
        const nOriginD = Math.hypot(n.cx, n.cy);
        const minOriginD = pOriginD + 22;
        if (nOriginD < minOriginD && nOriginD > 1e-3) {
          const scale = minOriginD / nOriginD;
          n.cx *= scale;
          n.cy *= scale;
        }
      }
    }

    if (!anyOverlap && iter >= 8) break;
  }

  const nodeMap = new Map<string, LayoutNode>();
  for (const item of placed) {
    const x = item.cx - item.width / 2;
    const y = item.cy - item.height / 2;
    const side: BranchSide = item.depth === 0 ? 'CENTER' : item.cx < 0 ? 'LEFT' : 'RIGHT';
    nodeMap.set(item.node.nodeId, {
      node: item.node,
      depth: item.depth,
      side,
      x,
      y,
      width: item.width,
      height: item.height,
      lineY: item.cy,
      anchorInX: item.cx,
      anchorOutX: item.cx,
      colorIndex: item.node.colorIndex,
    });
  }

  const layoutNodes = Array.from(nodeMap.values());
  const parentIdsWithChildren = new Set<string>();
  for (const ln of layoutNodes) {
    if (ln.node.parentId) parentIdsWithChildren.add(ln.node.parentId);
  }

  const edges: LayoutEdge[] = [];
  for (const layoutNode of layoutNodes) {
    if (layoutNode.depth === 0 || !layoutNode.node.parentId) continue;
    const parent = nodeMap.get(layoutNode.node.parentId);
    if (!parent) continue;
    const grandParent = parent.node.parentId ? nodeMap.get(parent.node.parentId) : undefined;
    const isLeaf = !parentIdsWithChildren.has(layoutNode.node.nodeId);
    edges.push({
      id: `${parent.node.nodeId}->${layoutNode.node.nodeId}`,
      parentId: parent.node.nodeId,
      childId: layoutNode.node.nodeId,
      depth: layoutNode.depth,
      colorIndex: layoutNode.colorIndex,
      path: buildBranchPath(parent, layoutNode, isLeaf, 'RADIAL', grandParent),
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

  if (layoutMode === 'RADIAL') {
    return computeRadialNeuronLayout(nodes, root);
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

  const rightBranches: MeasureTree[] = [];
  const leftBranches: MeasureTree[] = [];

  // Keep pinned depth-1 branches stable while optimally balancing unpinned
  // branches by actual vertical subtree height
  const sideMap = partitionDepth1Branches(tree.children, true);
  for (const child of tree.children) {
    if (sideMap.get(child.node.nodeId) === 'LEFT') {
      leftBranches.push(child);
    } else {
      rightBranches.push(child);
    }
  }

  const layoutBalancedSideGroup = (branches: MeasureTree[], side: 'RIGHT' | 'LEFT') => {
    const k = branches.length;
    if (k === 0) return;

    const baseGap = depth1Gap + 6;
    const sumHeights = branches.reduce((acc, b) => acc + b.subtreeHeight, 0);
    const naturalHeight = sumHeights + baseGap * Math.max(0, k - 1);

    // Ensure shallow maps still fan out smoothly above & below the central hub
    const minRadialSpan = k <= 1 ? 0 : Math.min(540, (k - 1) * 96 + 72);
    const gap =
      k > 1 && naturalHeight < minRadialSpan
        ? baseGap + (minRadialSpan - naturalHeight) / (k - 1)
        : baseGap;
    const totalHeight = sumHeights + gap * Math.max(0, k - 1);
    const sideHalfSpan = Math.max(115, totalHeight / 2);

    const rxMax = tree.width / 2 + 104;
    const rxMin = 30;
    const rootExclX = tree.width / 2 + 54;
    const rootExclY = tree.height / 2 + 34;

    let cursorY = -totalHeight / 2;
    for (const branch of branches) {
      const centerY = cursorY + branch.subtreeHeight / 2;
      const u = k <= 1 ? 0 : Math.max(-1, Math.min(1, centerY / sideHalfSpan));
      const arcFactor = Math.sqrt(Math.max(0, 1 - 0.9 * u * u));
      const arcX = rxMin + (rxMax - rxMin) * arcFactor;

      const clearThresholdY = rootExclY + branch.height / 2;
      let clearRootX = rxMin;
      if (Math.abs(centerY) < clearThresholdY) {
        const ty = centerY / clearThresholdY;
        clearRootX = rootExclX * Math.sqrt(Math.max(0, 1 - ty * ty)) + 18;
      }

      const distX = Math.max(arcX, clearRootX, 60);
      const startX = side === 'RIGHT' ? distX : -distX;
      layoutSubtree(branch, side, startX, centerY, nodeMap);
      cursorY += branch.subtreeHeight + gap;
    }
  };

  layoutBalancedSideGroup(rightBranches, 'RIGHT');
  layoutBalancedSideGroup(leftBranches, 'LEFT');

  const layoutNodes = Array.from(nodeMap.values());
  const parentIdsWithChildren = new Set<string>();
  for (const ln of layoutNodes) {
    if (ln.node.parentId) parentIdsWithChildren.add(ln.node.parentId);
  }
  const edges: LayoutEdge[] = [];

  for (const layoutNode of layoutNodes) {
    if (layoutNode.depth === 0 || !layoutNode.node.parentId) continue;
    const parent = nodeMap.get(layoutNode.node.parentId);
    if (!parent) continue;
    const isLeaf = !parentIdsWithChildren.has(layoutNode.node.nodeId);
    edges.push({
      id: `${parent.node.nodeId}->${layoutNode.node.nodeId}`,
      parentId: parent.node.nodeId,
      childId: layoutNode.node.nodeId,
      depth: layoutNode.depth,
      colorIndex: layoutNode.colorIndex,
      path: buildBranchPath(parent, layoutNode, isLeaf, layoutMode),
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
