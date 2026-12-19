import { DEFAULT_ROOT_TEXT, type MindNode } from '../types/mindmap';
import { getChildren } from './mindMapTree';
import { normalizeNodeLink } from './nodeLink';

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/\r\n?/g, '\n')
    .replace(/\n/g, '&#10;');
}

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function exportMindMapToOpml(
  nodes: MindNode[],
  rootNodeId: string,
  titleOverride?: string
): string {
  const root = nodes.find((n) => n.nodeId === rootNodeId) ?? nodes[0];
  const docTitle = (
    titleOverride ??
    root?.text ??
    DEFAULT_ROOT_TEXT
  )
    .replace(/\r?\n+/g, ' ')
    .trim() || DEFAULT_ROOT_TEXT;

  const nowRfc822 = new Date().toUTCString();
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${escapeXmlText(docTitle)}</title>`,
    `    <dateModified>${nowRfc822}</dateModified>`,
    '  </head>',
    '  <body>',
  ];

  if (root) {
    const visited = new Set<string>();

    const visit = (node: MindNode, depth: number) => {
      if (visited.has(node.nodeId)) return;
      visited.add(node.nodeId);

      const indent = '  '.repeat(depth + 2);
      const rawText = (node.text ?? '').trim() || (depth === 0 ? DEFAULT_ROOT_TEXT : 'トピック');
      const attrText = escapeXmlAttr(rawText);
      const safeUrl = normalizeNodeLink(node.url);
      const urlAttr = safeUrl ? ` url="${escapeXmlAttr(safeUrl)}"` : '';
      const children = getChildren(nodes, node.nodeId).filter((c) => !visited.has(c.nodeId));

      if (children.length === 0) {
        lines.push(`${indent}<outline text="${attrText}"${urlAttr} />`);
      } else {
        lines.push(`${indent}<outline text="${attrText}"${urlAttr}>`);
        for (const child of children) {
          visit(child, depth + 1);
        }
        lines.push(`${indent}</outline>`);
      }
    };

    visit(root, 0);
  }

  lines.push('  </body>');
  lines.push('</opml>');
  return `${lines.join('\n')}\n`;
}

export function toSafeOpmlFilename(title: string): string {
  const base = title
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .trim()
    .slice(0, 64);
  return `${base || 'mindleaf-map'}.opml`;
}
