import {
  DEFAULT_CHILD_TEXT,
  MAX_NODE_TEXT_LENGTH,
  MAX_NODES,
  type MindNode,
} from '../types/mindmap';
import { getChildren } from './mindMapTree';
import {
  extractMarkdownNodeLink,
  formatMarkdownNodeLink,
  normalizeNodeLink,
} from './nodeLink';

const CLIPBOARD_STORAGE_KEY = 'mindleaf_node_clipboard_v1';

export interface ClipboardNode {
  localId: string;
  localParentId: string;
  text: string;
  url?: string;
}

export interface StoredNodeClipboard {
  version: 1;
  copiedAt: number;
  markdownText: string;
  osClipboardSynced: boolean;
  nodes: ClipboardNode[];
}

function formatSubtreeAsMarkdown(clipboardNodes: ClipboardNode[]): string {
  if (clipboardNodes.length === 0) return '';

  const childrenMap = new Map<string, ClipboardNode[]>();
  for (const node of clipboardNodes) {
    const list = childrenMap.get(node.localParentId) ?? [];
    list.push(node);
    childrenMap.set(node.localParentId, list);
  }

  const roots = childrenMap.get('') ?? [];
  if (clipboardNodes.length === 1 && roots.length === 1) {
    const single = roots[0];
    const cleanText = single.text.replace(/\r?\n+/g, ' ').trim() || DEFAULT_CHILD_TEXT;
    return formatMarkdownNodeLink(cleanText, single.url);
  }

  const lines: string[] = [];
  const visit = (node: ClipboardNode, depth: number) => {
    const cleanText = node.text.replace(/\r?\n+/g, ' ').trim() || DEFAULT_CHILD_TEXT;
    const formatted = formatMarkdownNodeLink(cleanText, node.url);
    lines.push(`${'  '.repeat(depth)}- ${formatted}`);
    const children = childrenMap.get(node.localId) ?? [];
    for (const child of children) {
      visit(child, depth + 1);
    }
  };

  for (const root of roots) {
    visit(root, 0);
  }
  return lines.join('\n');
}

export function extractSubtreeForClipboard(
  nodes: MindNode[],
  selectedNodeId: string
): StoredNodeClipboard | null {
  const root = nodes.find((n) => n.nodeId === selectedNodeId);
  if (!root) return null;

  const collected: ClipboardNode[] = [];
  const visited = new Set<string>();
  let seq = 0;

  const visit = (node: MindNode, localParentId: string) => {
    if (visited.has(node.nodeId) || collected.length >= MAX_NODES) return;
    visited.add(node.nodeId);
    const localId = `c_${seq++}`;
    const safeUrl = normalizeNodeLink(node.url) ?? undefined;
    collected.push({
      localId,
      localParentId,
      text: String(node.text ?? '').slice(0, MAX_NODE_TEXT_LENGTH),
      ...(safeUrl ? { url: safeUrl } : {}),
    });
    const children = getChildren(nodes, node.nodeId);
    for (const child of children) {
      visit(child, localId);
    }
  };

  visit(root, '');
  if (collected.length === 0) return null;

  return {
    version: 1,
    copiedAt: Date.now(),
    markdownText: formatSubtreeAsMarkdown(collected),
    osClipboardSynced: false,
    nodes: collected,
  };
}

export function saveNodeClipboard(payload: StoredNodeClipboard): void {
  const initialPayload: StoredNodeClipboard = { ...payload, osClipboardSynced: false };
  try {
    localStorage.setItem(CLIPBOARD_STORAGE_KEY, JSON.stringify(initialPayload));
  } catch {
    // Ignore storage quota / private mode errors
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard
      .writeText(payload.markdownText)
      .then(() => {
        try {
          const current = loadNodeClipboard();
          if (current && current.copiedAt === payload.copiedAt) {
            localStorage.setItem(
              CLIPBOARD_STORAGE_KEY,
              JSON.stringify({ ...current, osClipboardSynced: true })
            );
          }
        } catch {
          // ignore
        }
      })
      .catch(() => {
        // Ignore clipboard write permission errors; localStorage still persists across maps/tabs
      });
  }
}

export function loadNodeClipboard(): StoredNodeClipboard | null {
  try {
    const raw = localStorage.getItem(CLIPBOARD_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredNodeClipboard>;
    if (parsed?.version !== 1 || !Array.isArray(parsed.nodes) || parsed.nodes.length === 0) {
      return null;
    }

    const validNodes: ClipboardNode[] = [];
    const seenIds = new Set<string>();
    for (const item of parsed.nodes.slice(0, MAX_NODES)) {
      if (!item || typeof item.localId !== 'string' || !item.localId) continue;
      if (seenIds.has(item.localId)) continue;
      seenIds.add(item.localId);
      const localParentId =
        typeof item.localParentId === 'string' && seenIds.has(item.localParentId)
          ? item.localParentId
          : '';
      const safeUrl = normalizeNodeLink(item.url) ?? undefined;
      validNodes.push({
        localId: item.localId,
        localParentId,
        text: String(item.text ?? '').slice(0, MAX_NODE_TEXT_LENGTH) || DEFAULT_CHILD_TEXT,
        ...(safeUrl ? { url: safeUrl } : {}),
      });
    }

    if (validNodes.length === 0) return null;
    return {
      version: 1,
      copiedAt: typeof parsed.copiedAt === 'number' ? parsed.copiedAt : Date.now(),
      markdownText:
        typeof parsed.markdownText === 'string'
          ? parsed.markdownText
          : formatSubtreeAsMarkdown(validNodes),
      osClipboardSynced: Boolean(parsed.osClipboardSynced),
      nodes: validNodes,
    };
  } catch {
    return null;
  }
}

export function hasStoredNodeClipboard(): boolean {
  return loadNodeClipboard() !== null;
}

export function isClipboardStorageKey(key: string | null): boolean {
  return key === CLIPBOARD_STORAGE_KEY;
}

function measureIndent(leadingWhitespace: string): number {
  let width = 0;
  for (const ch of leadingWhitespace) {
    width += ch === '\t' ? 2 : 1;
  }
  return width;
}

function parseSingleLineContent(raw: string): { text: string; url?: string } {
  const trimmed = raw.trim();
  const mdLink = extractMarkdownNodeLink(trimmed);
  if (mdLink.url) {
    return {
      text: mdLink.text.slice(0, MAX_NODE_TEXT_LENGTH) || DEFAULT_CHILD_TEXT,
      url: mdLink.url,
    };
  }
  // If a bare URL or bare DOI was copied externally, make it a clickable node automatically
  const bareUrl = normalizeNodeLink(trimmed);
  if (bareUrl && !/\s/.test(trimmed)) {
    return {
      text: trimmed.slice(0, MAX_NODE_TEXT_LENGTH),
      url: bareUrl,
    };
  }
  return {
    text: mdLink.text.slice(0, MAX_NODE_TEXT_LENGTH) || DEFAULT_CHILD_TEXT,
  };
}

/**
 * Parses external plain text or Markdown (headings, nested bullets, links, bare URLs/DOIs)
 * into a list of ClipboardNode items ready to attach directly under a selected node.
 */
export function parseExternalTextToClipboardNodes(rawText: string): ClipboardNode[] {
  const normalized = rawText.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  const result: ClipboardNode[] = [];
  const headingStack: Array<{ level: number; localId: string }> = [];
  const bulletStack: Array<{ indent: number; localId: string }> = [];
  let inCodeFence = false;
  let seq = 0;

  const getActiveHeadingParent = (): string =>
    headingStack.length > 0 ? headingStack[headingStack.length - 1].localId : '';

  for (const rawLine of lines) {
    if (result.length >= MAX_NODES) break;
    const trimmed = rawLine.trim();
    if (/^```/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence || !trimmed) continue;
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) continue;

    // Heading line: # .. ######
    const headingMatch = rawLine.match(/^\s*(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = headingMatch[2].replace(/\s+#+\s*$/, '').trim();
      if (!content) continue;

      bulletStack.length = 0;
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop();
      }

      const localId = `p_${seq++}`;
      const parsed = parseSingleLineContent(content);
      result.push({
        localId,
        localParentId: getActiveHeadingParent(),
        text: parsed.text,
        ...(parsed.url ? { url: parsed.url } : {}),
      });
      headingStack.push({ level, localId });
      continue;
    }

    // Bullet or numbered list item (with optional checkbox)
    const listMatch = rawLine.match(/^([ \t]*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/);
    if (listMatch) {
      const indent = measureIndent(listMatch[1]);
      const content = listMatch[2].trim();
      if (!content) continue;

      while (bulletStack.length > 0 && bulletStack[bulletStack.length - 1].indent >= indent) {
        bulletStack.pop();
      }

      const localParentId =
        bulletStack.length > 0
          ? bulletStack[bulletStack.length - 1].localId
          : getActiveHeadingParent();
      const localId = `p_${seq++}`;
      const parsed = parseSingleLineContent(content);
      result.push({
        localId,
        localParentId,
        text: parsed.text,
        ...(parsed.url ? { url: parsed.url } : {}),
      });
      bulletStack.push({ indent, localId });
      continue;
    }

    // Plain text line (respects leading tab/space indentation if present)
    const plainIndentMatch = rawLine.match(/^([ \t]*)(.*)$/);
    const indent = measureIndent(plainIndentMatch?.[1] ?? '');
    const cleanPlain = trimmed.replace(/^>\s*/, '').trim();
    if (!cleanPlain) continue;

    if (bulletStack.length > 0) {
      while (bulletStack.length > 0 && bulletStack[bulletStack.length - 1].indent >= indent) {
        bulletStack.pop();
      }
    }

    const localParentId =
      bulletStack.length > 0
        ? bulletStack[bulletStack.length - 1].localId
        : getActiveHeadingParent();
    const localId = `p_${seq++}`;
    const parsed = parseSingleLineContent(cleanPlain);
    result.push({
      localId,
      localParentId,
      text: parsed.text,
      ...(parsed.url ? { url: parsed.url } : {}),
    });
    if (indent > 0 || bulletStack.length > 0) {
      bulletStack.push({ indent, localId });
    }
  }

  return result;
}

/**
 * Resolves the best node subtree to paste:
 * - If external clipboard text matches our stored MindLeaf clipboard markdown (or is empty),
 *   reuses the exact structured MindLeaf subtree (preserving multi-line node text and links).
 * - If OS clipboard write was blocked when copying inside MindLeaf (osClipboardSynced === false),
 *   prefers the stored MindLeaf subtree so stale OS clipboard text does not override it.
 * - Otherwise, if external clipboard text is different (user copied text/Markdown/URL from another app),
 *   parses that text into clean nodes.
 */
export function resolveNodesToPaste(externalText?: string | null): ClipboardNode[] | null {
  const stored = loadNodeClipboard();
  const trimmedExternal = externalText?.trim() ?? '';

  if (stored && !stored.osClipboardSynced) {
    return stored.nodes;
  }

  if (trimmedExternal) {
    if (stored && stored.markdownText.trim() === trimmedExternal) {
      return stored.nodes;
    }
    const parsed = parseExternalTextToClipboardNodes(externalText ?? '');
    if (parsed.length > 0) {
      return parsed;
    }
  }

  return stored ? stored.nodes : null;
}
