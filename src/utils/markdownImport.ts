import {
  BRANCH_COLORS,
  DEFAULT_CHILD_TEXT,
  DEFAULT_ROOT_TEXT,
  MAX_NODE_TEXT_LENGTH,
  MAX_NODES,
  MAX_TITLE_LENGTH,
  type MindNode,
} from '../types/mindmap';
import { generateNodeId } from './mindMapTree';

export interface MarkdownImportResult {
  title: string;
  nodes: MindNode[];
  totalParsedCount: number;
  truncated: boolean;
}

interface RawParsedNode {
  nodeId: string;
  parentId: string;
  text: string;
}

function stripFilenameExtension(filename?: string): string {
  if (!filename) return '';
  return filename
    .replace(/\.(md|markdown|txt)$/i, '')
    .replace(/[_]+/g, ' ')
    .trim();
}

function cleanNodeText(text: string, fallback: string): string {
  const trimmed = text.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, MAX_NODE_TEXT_LENGTH);
}

function measureIndent(leadingWhitespace: string): number {
  let width = 0;
  for (const ch of leadingWhitespace) {
    width += ch === '\t' ? 2 : 1;
  }
  return width;
}

export function parseMarkdownToMindMap(
  markdown: string,
  fallbackFilename?: string
): MarkdownImportResult {
  const fallbackTitle =
    stripFilenameExtension(fallbackFilename).slice(0, MAX_TITLE_LENGTH) || DEFAULT_ROOT_TEXT;

  const rootId = 'root';
  const rawNodes: RawParsedNode[] = [
    {
      nodeId: rootId,
      parentId: '',
      text: fallbackTitle,
    },
  ];

  let rootAssignedFromH1 = false;
  const headingStack: Array<{ level: number; nodeId: string }> = [];
  const bulletStack: Array<{ indent: number; nodeId: string }> = [];

  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let inCodeFence = false;

  const getActiveHeadingParent = (): string => {
    if (headingStack.length > 0) {
      return headingStack[headingStack.length - 1].nodeId;
    }
    return rootId;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (/^```/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    if (!trimmed) continue;
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) continue;

    // Heading: # .. ######
    const headingMatch = rawLine.match(/^\s*(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2].replace(/\s+#+\s*$/, '').trim();
      if (!text) continue;

      bulletStack.length = 0;

      if (level === 1 && !rootAssignedFromH1 && rawNodes.length === 1) {
        rawNodes[0].text = cleanNodeText(text, fallbackTitle);
        rootAssignedFromH1 = true;
        headingStack.length = 0;
        headingStack.push({ level: 1, nodeId: rootId });
        continue;
      }

      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop();
      }

      const parentId = getActiveHeadingParent();
      const nodeId = generateNodeId();
      rawNodes.push({
        nodeId,
        parentId,
        text: cleanNodeText(text, DEFAULT_CHILD_TEXT),
      });
      headingStack.push({ level, nodeId });
      continue;
    }

    // Bullet or numbered list item (with optional task checkbox)
    const listMatch = rawLine.match(/^([ \t]*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/);
    if (listMatch) {
      const indent = measureIndent(listMatch[1]);
      const text = listMatch[2].trim();
      if (!text) continue;

      while (bulletStack.length > 0 && bulletStack[bulletStack.length - 1].indent >= indent) {
        bulletStack.pop();
      }

      const parentId =
        bulletStack.length > 0
          ? bulletStack[bulletStack.length - 1].nodeId
          : getActiveHeadingParent();

      const nodeId = generateNodeId();
      rawNodes.push({
        nodeId,
        parentId,
        text: cleanNodeText(text, DEFAULT_CHILD_TEXT),
      });
      bulletStack.push({ indent, nodeId });
      continue;
    }

    // Plain text line fallback
    const cleanPlain = trimmed.replace(/^>\s*/, '').trim();
    if (!cleanPlain) continue;

    if (!rootAssignedFromH1 && rawNodes.length === 1 && !fallbackFilename) {
      rawNodes[0].text = cleanNodeText(cleanPlain, fallbackTitle);
      rootAssignedFromH1 = true;
      continue;
    }

    const parentId =
      bulletStack.length > 0
        ? bulletStack[bulletStack.length - 1].nodeId
        : getActiveHeadingParent();
    const nodeId = generateNodeId();
    rawNodes.push({
      nodeId,
      parentId,
      text: cleanNodeText(cleanPlain, DEFAULT_CHILD_TEXT),
    });
  }

  const totalParsedCount = rawNodes.length;
  const truncated = totalParsedCount > MAX_NODES;
  const boundedRaw = rawNodes.slice(0, MAX_NODES);
  const includedIds = new Set(boundedRaw.map((n) => n.nodeId));

  // Normalize parent links, orderIndex per parent, and 8-color branch rotation
  const childrenByParent = new Map<string, RawParsedNode[]>();
  for (const item of boundedRaw) {
    if (item.nodeId === rootId) continue;
    const safeParent = includedIds.has(item.parentId) ? item.parentId : rootId;
    const list = childrenByParent.get(safeParent) ?? [];
    list.push({ ...item, parentId: safeParent });
    childrenByParent.set(safeParent, list);
  }

  const finalNodes: MindNode[] = [
    {
      nodeId: rootId,
      parentId: '',
      text: cleanNodeText(boundedRaw[0].text, fallbackTitle),
      orderIndex: 0,
      colorIndex: 0,
    },
  ];

  const assignSubtree = (parentId: string, inheritedColor: number | null) => {
    const children = childrenByParent.get(parentId) ?? [];
    children.forEach((child, idx) => {
      const colorIndex =
        inheritedColor === null ? idx % BRANCH_COLORS.length : inheritedColor;
      finalNodes.push({
        nodeId: child.nodeId,
        parentId,
        text: child.text,
        orderIndex: idx,
        colorIndex,
      });
      assignSubtree(child.nodeId, colorIndex);
    });
  };

  assignSubtree(rootId, null);

  const title = (finalNodes[0].text.replace(/\s+/g, ' ').trim() || DEFAULT_ROOT_TEXT).slice(
    0,
    MAX_TITLE_LENGTH
  );

  return {
    title,
    nodes: finalNodes,
    totalParsedCount,
    truncated,
  };
}
