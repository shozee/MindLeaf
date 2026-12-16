import {
  BRANCH_COLORS,
  DEFAULT_CHILD_TEXT,
  MAX_NODE_TEXT_LENGTH,
  MAX_NODES,
  type DropTarget,
  type MindNode,
} from '../types/mindmap';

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

export function addChildNode(
  nodes: MindNode[],
  rootNodeId: string,
  parentId: string
): { nodes: MindNode[]; newNodeId: string } | null {
  if (nodes.length >= MAX_NODES) return null;
  const parent = nodes.find((n) => n.nodeId === parentId);
  if (!parent) return null;

  const existingChildren = getChildren(nodes, parentId);
  const colorIndex =
    parentId === rootNodeId
      ? pickLeastUsedColorIndex(nodes, rootNodeId)
      : parent.colorIndex;

  const newNodeId = generateNodeId();
  const newNode: MindNode = {
    nodeId: newNodeId,
    parentId,
    text: DEFAULT_CHILD_TEXT,
    orderIndex: existingChildren.length,
    colorIndex,
  };

  return {
    nodes: [...nodes, newNode],
    newNodeId,
  };
}

export function addSiblingNode(
  nodes: MindNode[],
  rootNodeId: string,
  selectedNodeId: string
): { nodes: MindNode[]; newNodeId: string } | null {
  if (selectedNodeId === rootNodeId || nodes.length >= MAX_NODES) return null;
  const selected = nodes.find((n) => n.nodeId === selectedNodeId);
  if (!selected || !selected.parentId) return null;

  const parentId = selected.parentId;
  const siblings = getChildren(nodes, parentId);
  const selectedIdx = siblings.findIndex((s) => s.nodeId === selectedNodeId);
  const insertAt = selectedIdx >= 0 ? selectedIdx + 1 : siblings.length;

  const colorIndex =
    parentId === rootNodeId
      ? pickLeastUsedColorIndex(nodes, rootNodeId)
      : selected.colorIndex;

  const newNodeId = generateNodeId();
  const newNode: MindNode = {
    nodeId: newNodeId,
    parentId,
    text: DEFAULT_CHILD_TEXT,
    orderIndex: insertAt,
    colorIndex,
  };

  const orderedIds = siblings.map((s) => s.nodeId);
  orderedIds.splice(insertAt, 0, newNodeId);

  const nextNodes = normalizeSiblingOrder([...nodes, newNode], parentId, orderedIds);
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
  const target = nodes.find((n) => n.nodeId === selectedNodeId);
  if (!target) return null;

  const parentId = target.parentId || rootNodeId;
  const siblings = getChildren(nodes, parentId);
  const idx = siblings.findIndex((s) => s.nodeId === selectedNodeId);

  let nextSelectedId = parentId;
  if (siblings.length > 1) {
    if (idx > 0) {
      nextSelectedId = siblings[idx - 1].nodeId;
    } else if (idx === 0 && siblings.length > 1) {
      nextSelectedId = siblings[1].nodeId;
    }
  }

  const descendants = getDescendantIds(nodes, selectedNodeId);
  const toRemove = new Set<string>([selectedNodeId, ...descendants]);
  const remaining = nodes.filter((n) => !toRemove.has(n.nodeId));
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

  const dragged = nodes.find((n) => n.nodeId === draggedNodeId);
  const target = nodes.find((n) => n.nodeId === dropTarget.targetNodeId);
  if (!dragged || !target) return null;

  const effectiveZone = target.nodeId === rootNodeId ? 'CHILD' : dropTarget.zone;
  const oldParentId = dragged.parentId;
  const newParentId = effectiveZone === 'CHILD' ? target.nodeId : target.parentId;
  if (!newParentId) return null;

  // Determine new branch colorIndex for dragged node and all its descendants
  let newColorIndex = dragged.colorIndex;
  if (newParentId === rootNodeId) {
    if (oldParentId !== rootNodeId) {
      newColorIndex = pickLeastUsedColorIndex(nodes, rootNodeId, draggedNodeId);
    }
  } else {
    const newParent = nodes.find((n) => n.nodeId === newParentId);
    if (newParent) {
      newColorIndex = newParent.colorIndex;
    }
  }

  const subtreeIds = new Set<string>([draggedNodeId, ...getDescendantIds(nodes, draggedNodeId)]);

  let updated = nodes.map((n) => {
    if (n.nodeId === draggedNodeId) {
      return {
        ...n,
        parentId: newParentId,
        colorIndex: newColorIndex,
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
