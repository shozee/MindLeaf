import {
  BRANCH_COLORS,
  DEFAULT_CHILD_TEXT,
  MAX_NODE_TEXT_LENGTH,
  MAX_NODES,
  type DropTarget,
  type MindNode,
} from '../types/mindmap';
import { normalizeNodeLink } from './nodeLink';
import type { ClipboardNode } from './mindMapClipboard';

export function generateNodeId(): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  return `n_${raw.slice(0, 10)}`;
}

export function getChildren(nodes: MindNode[], parentId: string): MindNode[] {
  return nodes
    .filter((n) => n.parentId === parentId)
    .sort((a, b) => a.orderIndex - b.orderIndex);
}

export function getDescendantIds(nodes: MindNode[], nodeId: string): Set<string> {
  const result = new Set<string>();
  const queue = [nodeId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const n of nodes) {
      if (n.parentId === current && !result.has(n.nodeId)) {
        result.add(n.nodeId);
        queue.push(n.nodeId);
      }
    }
  }
  return result;
}

export function pickLeastUsedColorIndex(
  nodes: MindNode[],
  rootNodeId: string,
  excludeNodeId?: string
): number {
  const counts = new Array<number>(BRANCH_COLORS.length).fill(0);
  for (const n of nodes) {
    if (n.parentId === rootNodeId && n.nodeId !== excludeNodeId) {
      const idx = ((n.colorIndex % BRANCH_COLORS.length) + BRANCH_COLORS.length) % BRANCH_COLORS.length;
      counts[idx] += 1;
    }
  }
  let bestIndex = 0;
  let minCount = counts[0];
  for (let i = 1; i < counts.length; i++) {
    if (counts[i] < minCount) {
      minCount = counts[i];
      bestIndex = i;
    }
  }
  return bestIndex;
}

function normalizeSiblingOrder(nodes: MindNode[], parentId: string, orderedIds: string[]): MindNode[] {
  const orderMap = new Map<string, number>();
  orderedIds.forEach((id, idx) => orderMap.set(id, idx));
  return nodes.map((n) =>
    n.parentId === parentId && orderMap.has(n.nodeId)
      ? { ...n, orderIndex: orderMap.get(n.nodeId)! }
      : n
  );
}

export function resolveDepth1Sides(
  nodes: MindNode[],
  rootNodeId: string
): Map<string, 'LEFT' | 'RIGHT'> {
  const depth1 = getChildren(nodes, rootNodeId);
  const sideMap = new Map<string, 'LEFT' | 'RIGHT'>();
  let rightCount = 0;
  let leftCount = 0;

  for (const child of depth1) {
    if (child.side === 'RIGHT') {
      sideMap.set(child.nodeId, 'RIGHT');
      rightCount += 1;
    } else if (child.side === 'LEFT') {
      sideMap.set(child.nodeId, 'LEFT');
      leftCount += 1;
    }
  }

  for (const child of depth1) {
    if (sideMap.has(child.nodeId)) continue;
    if (rightCount <= leftCount) {
      sideMap.set(child.nodeId, 'RIGHT');
      rightCount += 1;
    } else {
      sideMap.set(child.nodeId, 'LEFT');
      leftCount += 1;
    }
  }

  return sideMap;
}

function pinDepth1Sides(
  nodes: MindNode[],
  rootNodeId: string
): { nodes: MindNode[]; sideMap: Map<string, 'LEFT' | 'RIGHT'> } {
  const sideMap = resolveDepth1Sides(nodes, rootNodeId);
  const pinned = nodes.map((n) => {
    if (n.parentId === rootNodeId) {
      const side = sideMap.get(n.nodeId);
      if (side && n.side !== side) {
        return { ...n, side };
      }
    } else if (n.side !== undefined) {
      const { side: _removed, ...rest } = n;
      return rest;
    }
    return n;
  });
  return { nodes: pinned, sideMap };
}

function pickBalancedNewSide(sideMap: Map<string, 'LEFT' | 'RIGHT'>): 'LEFT' | 'RIGHT' {
  let rightCount = 0;
  let leftCount = 0;
  for (const side of sideMap.values()) {
    if (side === 'LEFT') leftCount += 1;
    else rightCount += 1;
  }
  return rightCount <= leftCount ? 'RIGHT' : 'LEFT';
}

export function addChildNode(
  nodes: MindNode[],
  rootNodeId: string,
  parentId: string
): { nodes: MindNode[]; newNodeId: string } | null {
  if (nodes.length >= MAX_NODES) return null;
  const { nodes: pinnedNodes, sideMap } = pinDepth1Sides(nodes, rootNodeId);
  const parent = pinnedNodes.find((n) => n.nodeId === parentId);
  if (!parent) return null;

  const existingChildren = getChildren(pinnedNodes, parentId);
  const colorIndex =
    parentId === rootNodeId
      ? pickLeastUsedColorIndex(pinnedNodes, rootNodeId)
      : parent.colorIndex;

  const newNodeId = generateNodeId();
  const newNode: MindNode = {
    nodeId: newNodeId,
    parentId,
    text: DEFAULT_CHILD_TEXT,
    orderIndex: existingChildren.length,
    colorIndex,
    ...(parentId === rootNodeId ? { side: pickBalancedNewSide(sideMap) } : {}),
  };

  return {
    nodes: [...pinnedNodes, newNode],
    newNodeId,
  };
}

export function addSiblingNode(
  nodes: MindNode[],
  rootNodeId: string,
  selectedNodeId: string
): { nodes: MindNode[]; newNodeId: string } | null {
  if (selectedNodeId === rootNodeId || nodes.length >= MAX_NODES) return null;
  const { nodes: pinnedNodes, sideMap } = pinDepth1Sides(nodes, rootNodeId);
  const selected = pinnedNodes.find((n) => n.nodeId === selectedNodeId);
  if (!selected || !selected.parentId) return null;

  const parentId = selected.parentId;
  const siblings = getChildren(pinnedNodes, parentId);
  const selectedIdx = siblings.findIndex((s) => s.nodeId === selectedNodeId);
  const insertAt = selectedIdx >= 0 ? selectedIdx + 1 : siblings.length;

  const colorIndex =
    parentId === rootNodeId
      ? pickLeastUsedColorIndex(pinnedNodes, rootNodeId)
      : selected.colorIndex;

  const newNodeId = generateNodeId();
  const newNode: MindNode = {
    nodeId: newNodeId,
    parentId,
    text: DEFAULT_CHILD_TEXT,
    orderIndex: insertAt,
    colorIndex,
    ...(parentId === rootNodeId
      ? { side: sideMap.get(selectedNodeId) ?? 'RIGHT' }
      : {}),
  };

  const orderedIds = siblings.map((s) => s.nodeId);
  orderedIds.splice(insertAt, 0, newNodeId);

  const nextNodes = normalizeSiblingOrder([...pinnedNodes, newNode], parentId, orderedIds);
  return {
    nodes: nextNodes,
    newNodeId,
  };
}

export function deleteNodeSubtree(
  nodes: MindNode[],
  rootNodeId: string,
  selectedNodeId: string
): { nodes: MindNode[]; nextSelectedId: string } | null {
  if (selectedNodeId === rootNodeId) return null;
  const { nodes: pinnedNodes, sideMap } = pinDepth1Sides(nodes, rootNodeId);
  const target = pinnedNodes.find((n) => n.nodeId === selectedNodeId);
  if (!target) return null;

  const parentId = target.parentId || rootNodeId;
  const allSiblings = getChildren(pinnedNodes, parentId);
  const candidateSiblings =
    parentId === rootNodeId
      ? allSiblings.filter((s) => sideMap.get(s.nodeId) === sideMap.get(selectedNodeId))
      : allSiblings;
  const idx = candidateSiblings.findIndex((s) => s.nodeId === selectedNodeId);

  let nextSelectedId = parentId;
  if (candidateSiblings.length > 1) {
    if (idx > 0) {
      nextSelectedId = candidateSiblings[idx - 1].nodeId;
    } else if (idx === 0 && candidateSiblings.length > 1) {
      nextSelectedId = candidateSiblings[1].nodeId;
    }
  }

  const descendants = getDescendantIds(pinnedNodes, selectedNodeId);
  const toRemove = new Set<string>([selectedNodeId, ...descendants]);
  const remaining = pinnedNodes.filter((n) => !toRemove.has(n.nodeId));
  const remainingSiblings = getChildren(remaining, parentId).map((s) => s.nodeId);

  return {
    nodes: normalizeSiblingOrder(remaining, parentId, remainingSiblings),
    nextSelectedId,
  };
}

export function updateNodeText(
  nodes: MindNode[],
  nodeId: string,
  text: string
): MindNode[] {
  const clamped = text.slice(0, MAX_NODE_TEXT_LENGTH);
  return nodes.map((n) => (n.nodeId === nodeId ? { ...n, text: clamped } : n));
}

export function updateNodeUrl(
  nodes: MindNode[],
  nodeId: string,
  rawUrl: string | undefined | null
): MindNode[] {
  const safeUrl = normalizeNodeLink(rawUrl);
  return nodes.map((n) => {
    if (n.nodeId !== nodeId) return n;
    if (!safeUrl) {
      const { url: _removed, ...rest } = n;
      return rest;
    }
    return { ...n, url: safeUrl };
  });
}

export function canDropNode(
  nodes: MindNode[],
  rootNodeId: string,
  draggedNodeId: string,
  targetNodeId: string
): boolean {
  if (draggedNodeId === rootNodeId) return false;
  if (draggedNodeId === targetNodeId) return false;
  const descendants = getDescendantIds(nodes, draggedNodeId);
  if (descendants.has(targetNodeId)) return false;
  return true;
}

export function moveNode(
  nodes: MindNode[],
  rootNodeId: string,
  draggedNodeId: string,
  dropTarget: DropTarget
): MindNode[] | null {
  if (!canDropNode(nodes, rootNodeId, draggedNodeId, dropTarget.targetNodeId)) {
    return null;
  }

  const { nodes: pinnedNodes, sideMap } = pinDepth1Sides(nodes, rootNodeId);
  const dragged = pinnedNodes.find((n) => n.nodeId === draggedNodeId);
  const target = pinnedNodes.find((n) => n.nodeId === dropTarget.targetNodeId);
  if (!dragged || !target) return null;

  const effectiveZone = target.nodeId === rootNodeId ? 'CHILD' : dropTarget.zone;
  const oldParentId = dragged.parentId;
  const newParentId = effectiveZone === 'CHILD' ? target.nodeId : target.parentId;
  if (!newParentId) return null;

  // Determine new branch colorIndex for dragged node and all its descendants
  let newColorIndex = dragged.colorIndex;
  if (newParentId === rootNodeId) {
    if (oldParentId !== rootNodeId) {
      newColorIndex = pickLeastUsedColorIndex(pinnedNodes, rootNodeId, draggedNodeId);
    }
  } else {
    const newParent = pinnedNodes.find((n) => n.nodeId === newParentId);
    if (newParent) {
      newColorIndex = newParent.colorIndex;
    }
  }

  // Determine stable side when moving to depth-1 under root
  let newSide: 'LEFT' | 'RIGHT' | undefined;
  if (newParentId === rootNodeId) {
    if (effectiveZone !== 'CHILD') {
      newSide = sideMap.get(target.nodeId) ?? 'RIGHT';
    } else if (sideMap.has(draggedNodeId)) {
      newSide = sideMap.get(draggedNodeId);
    } else {
      newSide = pickBalancedNewSide(sideMap);
    }
  }

  const subtreeIds = new Set<string>([
    draggedNodeId,
    ...getDescendantIds(pinnedNodes, draggedNodeId),
  ]);

  let updated = pinnedNodes.map((n) => {
    if (n.nodeId === draggedNodeId) {
      const { side: _prevSide, ...base } = n;
      return {
        ...base,
        parentId: newParentId,
        colorIndex: newColorIndex,
        ...(newSide ? { side: newSide } : {}),
      };
    }
    if (subtreeIds.has(n.nodeId)) {
      return {
        ...n,
        colorIndex: newColorIndex,
      };
    }
    return n;
  });

  // Re-index old siblings if parent changed
  if (oldParentId && oldParentId !== newParentId) {
    const oldSiblings = getChildren(updated, oldParentId).map((s) => s.nodeId);
    updated = normalizeSiblingOrder(updated, oldParentId, oldSiblings);
  }

  // Build ordered list for new parent
  const newSiblings = getChildren(updated, newParentId)
    .filter((s) => s.nodeId !== draggedNodeId)
    .map((s) => s.nodeId);

  if (effectiveZone === 'CHILD') {
    newSiblings.push(draggedNodeId);
  } else {
    const targetIdx = newSiblings.indexOf(target.nodeId);
    const insertIdx =
      targetIdx < 0
        ? newSiblings.length
        : effectiveZone === 'ABOVE'
          ? targetIdx
          : targetIdx + 1;
    newSiblings.splice(insertIdx, 0, draggedNodeId);
  }

  updated = normalizeSiblingOrder(updated, newParentId, newSiblings);
  return updated;
}

export function pasteSubtreeNodes(
  nodes: MindNode[],
  rootNodeId: string,
  targetParentId: string,
  clipboardNodes: ClipboardNode[]
): {
  nodes: MindNode[];
  pastedRootIds: string[];
  pastedCount: number;
  truncated: boolean;
} | null {
  if (clipboardNodes.length === 0) return null;
  const remainingCapacity = MAX_NODES - nodes.length;
  if (remainingCapacity <= 0) return null;

  const { nodes: pinnedNodes, sideMap } = pinDepth1Sides(nodes, rootNodeId);
  const targetParent = pinnedNodes.find((n) => n.nodeId === targetParentId);
  if (!targetParent) return null;

  const workingNodes = [...pinnedNodes];
  const workingSideMap = new Map(sideMap);
  const boundedClipboard = clipboardNodes.slice(0, remainingCapacity);
  const truncated = clipboardNodes.length > remainingCapacity;

  const idMap = new Map<string, string>();
  const colorMap = new Map<string, number>();
  const childCountByParent = new Map<string, number>();
  const pastedRootIds: string[] = [];

  const getNextOrderIndex = (parentId: string): number => {
    const cached = childCountByParent.get(parentId);
    if (cached !== undefined) {
      childCountByParent.set(parentId, cached + 1);
      return cached;
    }
    const currentCount = getChildren(workingNodes, parentId).length;
    childCountByParent.set(parentId, currentCount + 1);
    return currentCount;
  };

  for (const item of boundedClipboard) {
    const mappedParentId =
      item.localParentId && idMap.has(item.localParentId)
        ? idMap.get(item.localParentId)!
        : targetParentId;

    const isTopPasted = mappedParentId === targetParentId;
    const newNodeId = generateNodeId();
    idMap.set(item.localId, newNodeId);

    let colorIndex: number;
    let side: 'LEFT' | 'RIGHT' | undefined;

    if (mappedParentId === rootNodeId) {
      colorIndex = pickLeastUsedColorIndex(workingNodes, rootNodeId);
      side = pickBalancedNewSide(workingSideMap);
      workingSideMap.set(newNodeId, side);
    } else if (colorMap.has(mappedParentId)) {
      colorIndex = colorMap.get(mappedParentId)!;
    } else {
      colorIndex = targetParent.colorIndex;
    }

    colorMap.set(newNodeId, colorIndex);
    const safeUrl = normalizeNodeLink(item.url) ?? undefined;
    const text = String(item.text ?? '').slice(0, MAX_NODE_TEXT_LENGTH) || DEFAULT_CHILD_TEXT;

    const newNode: MindNode = {
      nodeId: newNodeId,
      parentId: mappedParentId,
      text,
      orderIndex: getNextOrderIndex(mappedParentId),
      colorIndex,
      ...(side ? { side } : {}),
      ...(safeUrl ? { url: safeUrl } : {}),
    };

    workingNodes.push(newNode);
    if (isTopPasted) {
      pastedRootIds.push(newNodeId);
    }
  }

  return {
    nodes: workingNodes,
    pastedRootIds,
    pastedCount: boundedClipboard.length,
    truncated,
  };
}
