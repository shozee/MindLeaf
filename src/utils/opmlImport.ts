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
import { extractMarkdownNodeLink, normalizeNodeLink } from './nodeLink';
import type { MarkdownImportResult } from './markdownImport';

export type ImportFormat = 'OPML' | 'MARKDOWN';

export interface UnifiedImportResult extends MarkdownImportResult {
  format: ImportFormat;
}

interface RawParsedNode {
  nodeId: string;
  parentId: string;
  text: string;
  url?: string;
}

function stripFilenameExtension(filename?: string): string {
  if (!filename) return '';
  return filename
    .replace(/\.(opml|xml|md|markdown|txt)$/i, '')
    .replace(/[_]+/g, ' ')
    .trim();
}

function cleanNodeText(text: string, fallback: string): string {
  const trimmed = text.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, MAX_NODE_TEXT_LENGTH);
}

export function isLikelyOpml(content: string, filename?: string): boolean {
  if (filename && /\.(opml|xml)$/i.test(filename)) {
    return true;
  }
  const head = content.trim().slice(0, 800);
  return /<opml[\s>]/i.test(head) || /<outline[\s>]/i.test(head);
}

function sanitizeLooseXml(raw: string): string {
  // Strip UTF-8 BOM if present and escape stray unescaped ampersands
  const withoutBom = raw.replace(/^\uFEFF/, '').trim();
  return withoutBom.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');
}

function parseXmlDocument(raw: string): Document | null {
  if (typeof DOMParser === 'undefined') return null;
  const parser = new DOMParser();

  const attempt = (xmlStr: string): Document | null => {
    const doc = parser.parseFromString(xmlStr, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length === 0) {
      return doc;
    }
    return null;
  };

  const cleaned = sanitizeLooseXml(raw);
  const direct = attempt(cleaned);
  if (direct) return direct;

  // Fallback if an Android app shared only <outline> fragments without <opml> wrapper
  if (/<outline[\s>]/i.test(cleaned) && !/<opml[\s>]/i.test(cleaned)) {
    const wrapped = attempt(`<opml version="2.0"><body>${cleaned}</body></opml>`);
    if (wrapped) return wrapped;
  }

  // Last-resort HTML parser fallback for malformed OPML XML
  const htmlDoc = parser.parseFromString(cleaned, 'text/html');
  if (htmlDoc.querySelector('outline')) {
    return htmlDoc;
  }
  return null;
}

function getDirectOutlineChildren(el: Element): Element[] {
  return Array.from(el.children).filter(
    (child) => child.tagName.toLowerCase() === 'outline'
  );
}

function extractOutlineContent(
  el: Element,
  fallback: string
): { text: string; url?: string } {
  const attrUrl =
    normalizeNodeLink(el.getAttribute('url')) ??
    normalizeNodeLink(el.getAttribute('htmlUrl')) ??
    undefined;

  const rawText =
    el.getAttribute('text')?.trim() ||
    el.getAttribute('title')?.trim() ||
    el.getAttribute('_note')?.trim() ||
    '';

  if (!rawText) {
    return { text: fallback, ...(attrUrl ? { url: attrUrl } : {}) };
  }

  const parsed = extractMarkdownNodeLink(rawText);
  const url = attrUrl ?? parsed.url;
  return {
    text: cleanNodeText(parsed.text, fallback),
    ...(url ? { url } : {}),
  };
}

export function parseOpmlToMindMap(
  opmlText: string,
  fallbackFilename?: string
): UnifiedImportResult | null {
  const doc = parseXmlDocument(opmlText);
  if (!doc) return null;

  const headTitleEl = doc.querySelector('head > title');
  const headTitle = headTitleEl?.textContent?.trim() ?? '';
  const filenameTitle = stripFilenameExtension(fallbackFilename);
  const fallbackRootTitle =
    (headTitle || filenameTitle || DEFAULT_ROOT_TEXT).slice(0, MAX_TITLE_LENGTH);

  const bodyEl =
    doc.querySelector('opml > body') ??
    doc.querySelector('body') ??
    doc.documentElement;

  const topOutlines = bodyEl ? getDirectOutlineChildren(bodyEl) : [];

  const rootId = 'root';
  const rawNodes: RawParsedNode[] = [];

  const collectChildren = (parentEl: Element, parentId: string) => {
    const childOutlines = getDirectOutlineChildren(parentEl);
    for (const childEl of childOutlines) {
      const nodeId = generateNodeId();
      const content = extractOutlineContent(childEl, DEFAULT_CHILD_TEXT);
      rawNodes.push({
        nodeId,
        parentId,
        text: content.text,
        ...(content.url ? { url: content.url } : {}),
      });
      collectChildren(childEl, nodeId);
    }
  };

  if (topOutlines.length === 1) {
    // Single top-level <outline> becomes the root node directly (standard MindMap OPML)
    const rootOutline = topOutlines[0];
    const rootContent = extractOutlineContent(rootOutline, fallbackRootTitle);
    rawNodes.push({
      nodeId: rootId,
      parentId: '',
      text: rootContent.text,
      ...(rootContent.url ? { url: rootContent.url } : {}),
    });
    collectChildren(rootOutline, rootId);
  } else {
    // Multiple top-level <outline> elements (outliners like Workflowy/Dynalist) attach under head title root
    rawNodes.push({
      nodeId: rootId,
      parentId: '',
      text: fallbackRootTitle,
    });
    for (const outline of topOutlines) {
      const nodeId = generateNodeId();
      const content = extractOutlineContent(outline, DEFAULT_CHILD_TEXT);
      rawNodes.push({
        nodeId,
        parentId: rootId,
        text: content.text,
        ...(content.url ? { url: content.url } : {}),
      });
      collectChildren(outline, nodeId);
    }
  }

  if (rawNodes.length === 0) {
    return null;
  }

  const totalParsedCount = rawNodes.length;
  const truncated = totalParsedCount > MAX_NODES;
  const boundedRaw = rawNodes.slice(0, MAX_NODES);
  const includedIds = new Set(boundedRaw.map((n) => n.nodeId));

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
      text: cleanNodeText(boundedRaw[0].text, fallbackRootTitle),
      orderIndex: 0,
      colorIndex: 0,
      ...(boundedRaw[0].url ? { url: boundedRaw[0].url } : {}),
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
        ...(child.url ? { url: child.url } : {}),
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
    format: 'OPML',
    title,
    nodes: finalNodes,
    totalParsedCount,
    truncated,
  };
}
