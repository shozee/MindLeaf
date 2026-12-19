import {
  DEFAULT_ROOT_TEXT,
  type MarkdownExportStyle,
  type MindNode,
} from '../types/mindmap';
import { getChildren } from './mindMapTree';
import { formatMarkdownNodeLink } from './nodeLink';

export function exportMindMapToMarkdown(
  nodes: MindNode[],
  rootNodeId: string,
  style: MarkdownExportStyle
): string {
  const root = nodes.find((n) => n.nodeId === rootNodeId) ?? nodes[0];
  if (!root) return `# ${DEFAULT_ROOT_TEXT}\n`;

  const lines: string[] = [];
  const visited = new Set<string>();

  const cleanLine = (text: string, fallback: string) => {
    const trimmed = text.replace(/\r?\n+/g, ' ').trim();
    return trimmed.length > 0 ? trimmed : fallback;
  };

  const visit = (node: MindNode, depth: number) => {
    if (visited.has(node.nodeId)) return;
    visited.add(node.nodeId);

    const plainText = cleanLine(node.text, depth === 0 ? DEFAULT_ROOT_TEXT : 'トピック');
    const text = formatMarkdownNodeLink(plainText, node.url);

    if (style === 'HEADINGS_AND_BULLETS') {
      if (depth === 0) {
        lines.push(`# ${text}`);
      } else if (depth === 1) {
        lines.push('');
        lines.push(`## ${text}`);
      } else {
        const indent = '  '.repeat(depth - 2);
        lines.push(`${indent}- ${text}`);
      }
    } else {
      if (depth === 0) {
        lines.push(`# ${text}`);
        lines.push('');
      } else {
        const indent = '  '.repeat(depth - 1);
        lines.push(`${indent}- ${text}`);
      }
    }

    const children = getChildren(nodes, node.nodeId);
    for (const child of children) {
      visit(child, depth + 1);
    }
  };

  visit(root, 0);
  return `${lines.join('\n').trimEnd()}\n`;
}

export function toSafeMarkdownFilename(title: string): string {
  const base = title
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .trim()
    .slice(0, 64);
  return `${base || 'mindleaf-map'}.md`;
}
