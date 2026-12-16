import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  DEFAULT_CHILD_TEXT,
  DEFAULT_ROOT_TEXT,
  getBranchColor,
  MAX_NODE_TEXT_LENGTH,
  type DropTarget,
  type LayoutMode,
  type LayoutNode,
  type MindNode,
} from '../types/mindmap';
import {
  buildBranchPath,
  computeMindMapLayout,
  getBranchStrokeWidth,
} from '../utils/mindMapLayout';
import { canDropNode, getDescendantIds } from '../utils/mindMapTree';

export interface MindMapCanvasHandle {
  fitToScreen: (animate?: boolean) => void;
  focusNodeForEditing: (nodeId: string) => void;
  ensureNodeVisible: (nodeId: string) => void;
}

interface MindMapCanvasProps {
  mapId: string;
  nodes: MindNode[];
  rootNodeId: string;
  layoutMode: LayoutMode;
  selectedNodeId: string;
  editingNodeId: string | null;
  keyboardInset: number;
  viewportHeight: number;
  isDark: boolean;
  onSelectNode: (nodeId: string) => void;
  onStartEditing: (nodeId: string) => void;
  onChangeNodeText: (nodeId: string, text: string) => void;
  onCommitEditing: (finalText?: string) => void;
  onCommitAndAddChild: (finalText?: string) => void;
  onCommitAndAddSibling: (finalText?: string) => void;
  onMoveNode: (draggedNodeId: string, dropTarget: DropTarget) => void;
}

interface CameraState {
  x: number;
  y: number;
  scale: number;
}

interface DragState {
  nodeId: string;
  text: string;
  colorIndex: number;
  depth: number;
  screenX: number;
  screenY: number;
  worldX: number;
  worldY: number;
  dropTarget: DropTarget | null;
}

const MIN_SCALE = 0.35;
const MAX_SCALE = 2.25;
const LONG_PRESS_MS = 270;
const MOVE_CANCEL_PX = 9;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function useAnimatedLayoutNodes(
  targetNodes: LayoutNode[],
  mapId: string,
  editingNodeId: string | null
): LayoutNode[] {
  const [rendered, setRendered] = useState<LayoutNode[]>(targetNodes);
  const currentRef = useRef<Map<string, LayoutNode>>(new Map());
  const lastMapIdRef = useRef<string>(mapId);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const isMapSwitch = lastMapIdRef.current !== mapId;
    lastMapIdRef.current = mapId;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (isMapSwitch || reducedMotion || currentRef.current.size === 0) {
      const nextMap = new Map<string, LayoutNode>();
      for (const n of targetNodes) nextMap.set(n.node.nodeId, n);
      currentRef.current = nextMap;
      setRendered(targetNodes);
      return;
    }

    const targetMap = new Map<string, LayoutNode>();
    for (const n of targetNodes) targetMap.set(n.node.nodeId, n);

    // Seed newly added nodes from their parent's current position for spring-out emergence
    for (const t of targetNodes) {
      if (!currentRef.current.has(t.node.nodeId)) {
        const parentCur = t.node.parentId ? currentRef.current.get(t.node.parentId) : undefined;
        if (parentCur) {
          currentRef.current.set(t.node.nodeId, {
            ...t,
            x: parentCur.anchorOutX,
            y: parentCur.y + parentCur.height / 2 - t.height / 2,
            lineY: parentCur.depth === 0 ? parentCur.y + parentCur.height / 2 : parentCur.lineY,
            anchorInX: parentCur.anchorOutX,
            anchorOutX: parentCur.anchorOutX + 10,
          });
        } else {
          currentRef.current.set(t.node.nodeId, t);
        }
      }
    }

    // Remove deleted nodes
    for (const id of Array.from(currentRef.current.keys())) {
      if (!targetMap.has(id)) {
        currentRef.current.delete(id);
      }
    }

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const step = () => {
      let maxDelta = 0;
      const nextList: LayoutNode[] = [];
      const nextMap = new Map<string, LayoutNode>();

      for (const target of targetNodes) {
        const cur = currentRef.current.get(target.node.nodeId) ?? target;
        // Snap width/height faster while actively typing in the edited node
        const isEditingThis = target.node.nodeId === editingNodeId;
        const posFactor = isEditingThis ? 0.42 : 0.24;
        const sizeFactor = isEditingThis ? 0.58 : 0.28;

        const nx = cur.x + (target.x - cur.x) * posFactor;
        const ny = cur.y + (target.y - cur.y) * posFactor;
        const nw = cur.width + (target.width - cur.width) * sizeFactor;
        const nh = cur.height + (target.height - cur.height) * sizeFactor;
        const nLineY = cur.lineY + (target.lineY - cur.lineY) * posFactor;
        const nInX = cur.anchorInX + (target.anchorInX - cur.anchorInX) * posFactor;
        const nOutX = cur.anchorOutX + (target.anchorOutX - cur.anchorOutX) * posFactor;

        maxDelta = Math.max(
          maxDelta,
          Math.abs(target.x - nx),
          Math.abs(target.y - ny),
          Math.abs(target.width - nw),
          Math.abs(target.height - nh),
          Math.abs(target.lineY - nLineY)
        );

        const settled = maxDelta < 0.35;
        const item: LayoutNode = settled
          ? target
          : {
              ...target,
              x: nx,
              y: ny,
              width: nw,
              height: nh,
              lineY: nLineY,
              anchorInX: nInX,
              anchorOutX: nOutX,
            };

        nextMap.set(target.node.nodeId, item);
        nextList.push(item);
      }

      currentRef.current = nextMap;
      setRendered(nextList);

      if (maxDelta >= 0.35) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(step);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [targetNodes, mapId, editingNodeId]);

  return rendered;
}

interface InlineNodeEditorProps {
  nodeId: string;
  initialText: string;
  ariaLabel: string;
  className: string;
  onChangeText: (nodeId: string, text: string) => void;
  onCommit: (finalText?: string) => void;
  onCommitAndAddChild: (finalText?: string) => void;
  onCommitAndAddSibling: (finalText?: string) => void;
}

const InlineNodeEditor: React.FC<InlineNodeEditorProps> = ({
  nodeId,
  initialText,
  ariaLabel,
  className,
  onChangeText,
  onCommit,
  onCommitAndAddChild,
  onCommitAndAddSibling,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isComposingRef = useRef(false);
  const lastCompositionEndRef = useRef(0);
  const committedRef = useRef(false);

  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      el.select();
      try {
        el.setSelectionRange(0, el.value.length);
      } catch {
        // Fallback already handled by el.select()
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [nodeId]);

  const safeCommit = () => {
    if (committedRef.current) return;
    committedRef.current = true;
    const el = textareaRef.current;
    onCommit(el ? el.value : undefined);
  };

  return (
    <textarea
      ref={textareaRef}
      rows={1}
      defaultValue={initialText}
      maxLength={MAX_NODE_TEXT_LENGTH}
      onChange={(e) => {
        onChangeText(nodeId, e.currentTarget.value);
      }}
      onCompositionStart={() => {
        isComposingRef.current = true;
      }}
      onCompositionEnd={(e) => {
        isComposingRef.current = false;
        lastCompositionEndRef.current = performance.now();
        onChangeText(nodeId, e.currentTarget.value);
      }}
      onKeyDown={(e) => {
        // Prevent canvas/global hotkeys from intercepting while typing
        e.stopPropagation();

        const isImeActive =
          isComposingRef.current ||
          e.nativeEvent.isComposing ||
          e.keyCode === 229 ||
          e.key === 'Process';

        if (e.key === 'Tab') {
          if (isImeActive) return;
          e.preventDefault();
          if (committedRef.current) return;
          committedRef.current = true;
          const el = textareaRef.current;
          onCommitAndAddChild(el ? el.value : undefined);
          return;
        }

        if (e.key === 'Enter' && !e.shiftKey) {
          // Guard against Safari/macOS Chrome firing keydown(Enter) right after compositionend
          const justFinishedComposition =
            performance.now() - lastCompositionEndRef.current < 100;
          if (isImeActive || justFinishedComposition) {
            return;
          }
          e.preventDefault();
          if (committedRef.current) return;
          committedRef.current = true;
          const el = textareaRef.current;
          onCommitAndAddSibling(el ? el.value : undefined);
        } else if (e.key === 'Escape') {
          if (isImeActive) return;
          e.preventDefault();
          safeCommit();
        }
      }}
      onBlur={() => {
        safeCommit();
      }}
      enterKeyHint="done"
      aria-label={ariaLabel}
      className={`select-text ${className}`}
    />
  );
};

export const MindMapCanvas = forwardRef<MindMapCanvasHandle, MindMapCanvasProps>(
  function MindMapCanvas(
    {
      mapId,
      nodes,
      rootNodeId,
      layoutMode,
      selectedNodeId,
      editingNodeId,
      keyboardInset,
      viewportHeight,
      isDark,
      onSelectNode,
      onStartEditing,
      onChangeNodeText,
      onCommitEditing,
      onCommitAndAddChild,
      onCommitAndAddSibling,
      onMoveNode,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);

    const [camera, setCamera] = useState<CameraState>({ x: 0, y: 0, scale: 1 });
    const cameraRef = useRef<CameraState>(camera);
    cameraRef.current = camera;

    const cameraAnimRef = useRef<number | null>(null);

    const [dragState, setDragState] = useState<DragState | null>(null);
    const dragStateRef = useRef<DragState | null>(null);
    dragStateRef.current = dragState;

    const computedLayout = useMemo(
      () => computeMindMapLayout(nodes, rootNodeId, layoutMode),
      [nodes, rootNodeId, layoutMode]
    );
    const computedLayoutRef = useRef(computedLayout);
    computedLayoutRef.current = computedLayout;

    const animatedNodes = useAnimatedLayoutNodes(computedLayout.nodes, mapId, editingNodeId);

    const animatedNodeMap = useMemo(() => {
      const m = new Map<string, LayoutNode>();
      for (const ln of animatedNodes) m.set(ln.node.nodeId, ln);
      return m;
    }, [animatedNodes]);

    const animatedEdges = useMemo(() => {
      const list: Array<{
        id: string;
        parentId: string;
        childId: string;
        depth: number;
        colorIndex: number;
        path: string;
      }> = [];
      for (const ln of animatedNodes) {
        if (ln.depth === 0 || !ln.node.parentId) continue;
        const parent = animatedNodeMap.get(ln.node.parentId);
        if (!parent) continue;
        list.push({
          id: `${parent.node.nodeId}->${ln.node.nodeId}`,
          parentId: parent.node.nodeId,
          childId: ln.node.nodeId,
          depth: ln.depth,
          colorIndex: ln.colorIndex,
          path: buildBranchPath(parent, ln),
        });
      }
      return list;
    }, [animatedNodes, animatedNodeMap]);

    const draggedSubtreeIds = useMemo(() => {
      if (!dragState) return new Set<string>();
      const set = getDescendantIds(nodes, dragState.nodeId);
      set.add(dragState.nodeId);
      return set;
    }, [dragState, nodes]);

    const animateCameraTo = useCallback((target: CameraState, animate = true) => {
      if (cameraAnimRef.current !== null) {
        cancelAnimationFrame(cameraAnimRef.current);
        cameraAnimRef.current = null;
      }

      if (!animate) {
        cameraRef.current = target;
        setCamera(target);
        return;
      }

      const start = { ...cameraRef.current };
      const startTime = performance.now();
      const duration = 260;

      const tick = (now: number) => {
        const t = Math.min(1, (now - startTime) / duration);
        const ease = 1 - Math.pow(1 - t, 3);
        const next: CameraState = {
          x: start.x + (target.x - start.x) * ease,
          y: start.y + (target.y - start.y) * ease,
          scale: start.scale + (target.scale - start.scale) * ease,
        };
        cameraRef.current = next;
        setCamera(next);
        if (t < 1) {
          cameraAnimRef.current = requestAnimationFrame(tick);
        } else {
          cameraAnimRef.current = null;
        }
      };

      cameraAnimRef.current = requestAnimationFrame(tick);
    }, []);

    const fitToScreen = useCallback(
      (animate = true) => {
        const el = containerRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const availW = Math.max(200, rect.width - 72);
        const availH = Math.max(200, rect.height - 160);
        const b = computedLayout.bounds;

        const scaleX = availW / Math.max(b.width + 64, 180);
        const scaleY = availH / Math.max(b.height + 64, 140);
        const targetScale = clamp(Math.min(scaleX, scaleY, 1.08), MIN_SCALE, MAX_SCALE);

        const centerX = (b.minX + b.maxX) / 2;
        const centerY = (b.minY + b.maxY) / 2;

        const targetX = rect.width / 2 - centerX * targetScale;
        const targetY = rect.height / 2 - centerY * targetScale;

        animateCameraTo({ x: targetX, y: targetY, scale: targetScale }, animate);
      },
      [computedLayout.bounds, animateCameraTo]
    );

    const focusNodeForEditing = useCallback(
      (nodeId: string) => {
        const el = containerRef.current;
        const target = computedLayoutRef.current.nodeMap.get(nodeId);
        if (!el || !target) return;
        const rect = el.getBoundingClientRect();
        const visibleHeight = Math.max(240, viewportHeight || rect.height);
        const desiredScreenY = visibleHeight * 0.32;
        const desiredScreenX = rect.width * 0.5;
        const currentScale = clamp(cameraRef.current.scale, 0.85, 1.35);

        const nodeCenterX = target.x + target.width / 2;
        const nodeCenterY = target.y + target.height / 2;

        animateCameraTo(
          {
            x: desiredScreenX - nodeCenterX * currentScale,
            y: desiredScreenY - nodeCenterY * currentScale,
            scale: currentScale,
          },
          true
        );
      },
      [viewportHeight, animateCameraTo]
    );

    const ensureNodeVisible = useCallback(
      (nodeId: string) => {
        const el = containerRef.current;
        const target = computedLayoutRef.current.nodeMap.get(nodeId);
        if (!el || !target) return;
        const rect = el.getBoundingClientRect();
        const cam = cameraRef.current;

        const left = target.x * cam.scale + cam.x;
        const right = (target.x + target.width) * cam.scale + cam.x;
        const top = target.y * cam.scale + cam.y;
        const bottom = (target.y + target.height) * cam.scale + cam.y;

        const padX = 72;
        const padTop = 96;
        const padBottom = 104;

        let dx = 0;
        let dy = 0;

        if (left < padX) {
          dx = padX - left;
        } else if (right > rect.width - padX) {
          dx = rect.width - padX - right;
        }

        if (top < padTop) {
          dy = padTop - top;
        } else if (bottom > rect.height - padBottom) {
          dy = rect.height - padBottom - bottom;
        }

        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          animateCameraTo(
            {
              x: cam.x + dx,
              y: cam.y + dy,
              scale: cam.scale,
            },
            true
          );
        }
      },
      [animateCameraTo]
    );

    useImperativeHandle(
      ref,
      () => ({
        fitToScreen,
        focusNodeForEditing,
        ensureNodeVisible,
      }),
      [fitToScreen, focusNodeForEditing, ensureNodeVisible]
    );

    // Fit screen automatically on initial map load or map switch
    const fittedMapIdRef = useRef<string | null>(null);
    useEffect(() => {
      if (fittedMapIdRef.current !== mapId && computedLayout.nodes.length > 0) {
        fittedMapIdRef.current = mapId;
        requestAnimationFrame(() => fitToScreen(false));
      }
    }, [mapId, computedLayout.nodes.length, fitToScreen]);

    // Move edited node to ~30% screen height when entering edit mode
    const lastFocusedEditRef = useRef<string | null>(null);
    useEffect(() => {
      if (!editingNodeId) {
        lastFocusedEditRef.current = null;
        return;
      }

      if (lastFocusedEditRef.current !== editingNodeId) {
        lastFocusedEditRef.current = editingNodeId;
        focusNodeForEditing(editingNodeId);
      }
    }, [editingNodeId, focusNodeForEditing]);

    // Re-center edited node once when mobile keyboard opens
    const prevKeyboardInsetRef = useRef(0);
    useEffect(() => {
      const opened = prevKeyboardInsetRef.current === 0 && keyboardInset > 0;
      prevKeyboardInsetRef.current = keyboardInset;
      if (editingNodeId && opened) {
        focusNodeForEditing(editingNodeId);
      }
    }, [editingNodeId, keyboardInset, focusNodeForEditing]);

    // Browser back button / mobile gesture commits editing cleanly
    useEffect(() => {
      if (!editingNodeId) return;
      const handlePop = () => {
        onCommitEditing();
      };
      window.addEventListener('popstate', handlePop);
      return () => window.removeEventListener('popstate', handlePop);
    }, [editingNodeId, onCommitEditing]);

    // Coordinate conversion helpers
    const screenToWorld = useCallback((clientX: number, clientY: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      const sx = clientX - (rect?.left ?? 0);
      const sy = clientY - (rect?.top ?? 0);
      const cam = cameraRef.current;
      return {
        sx,
        sy,
        wx: (sx - cam.x) / cam.scale,
        wy: (sy - cam.y) / cam.scale,
      };
    }, []);

    // Drop target hit-testing (top 27% ABOVE, bottom 27% BELOW, center/root CHILD)
    const computeDropTarget = useCallback(
      (draggedNodeId: string, worldX: number, worldY: number): DropTarget | null => {
        let bestTarget: DropTarget | null = null;
        let bestDist = Infinity;

        for (const ln of computedLayout.nodes) {
          if (!canDropNode(nodes, rootNodeId, draggedNodeId, ln.node.nodeId)) continue;

          const padX = 26;
          const padY = 9;
          const withinX = worldX >= ln.x - padX && worldX <= ln.x + ln.width + padX;
          const withinY = worldY >= ln.y - padY && worldY <= ln.y + ln.height + padY;
          if (!withinX || !withinY) continue;

          const cx = ln.x + ln.width / 2;
          const cy = ln.y + ln.height / 2;
          const dist = Math.hypot(worldX - cx, worldY - cy);

          if (dist < bestDist) {
            bestDist = dist;
            if (ln.node.nodeId === rootNodeId) {
              bestTarget = { targetNodeId: ln.node.nodeId, zone: 'CHILD' };
            } else {
              const relY = (worldY - ln.y) / Math.max(1, ln.height);
              if (relY < 0.27) {
                bestTarget = { targetNodeId: ln.node.nodeId, zone: 'ABOVE' };
              } else if (relY > 0.73) {
                bestTarget = { targetNodeId: ln.node.nodeId, zone: 'BELOW' };
              } else {
                bestTarget = { targetNodeId: ln.node.nodeId, zone: 'CHILD' };
              }
            }
          }
        }

        return bestTarget;
      },
      [computedLayout.nodes, nodes, rootNodeId]
    );

    // Multi-pointer tracking (pan, pinch-zoom, node tap vs long-press drag)
    const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
    const panOriginRef = useRef<{
      pointerId: number;
      startX: number;
      startY: number;
      camX: number;
      camY: number;
      moved: boolean;
    } | null>(null);
    const pinchOriginRef = useRef<{
      dist: number;
      midX: number;
      midY: number;
      camX: number;
      camY: number;
      scale: number;
    } | null>(null);
    const nodePressRef = useRef<{
      pointerId: number;
      nodeId: string;
      startX: number;
      startY: number;
      timer: number | null;
      dragging: boolean;
      moved: boolean;
    } | null>(null);

    const clearLongPressTimer = () => {
      if (nodePressRef.current?.timer !== null && nodePressRef.current?.timer !== undefined) {
        window.clearTimeout(nodePressRef.current.timer);
        nodePressRef.current.timer = null;
      }
    };

    // Wheel / trackpad zoom
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;

      const handleWheel = (e: WheelEvent) => {
        e.preventDefault();
        if (cameraAnimRef.current !== null) {
          cancelAnimationFrame(cameraAnimRef.current);
          cameraAnimRef.current = null;
        }

        const rect = el.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;

        const cam = cameraRef.current;
        if (e.ctrlKey || Math.abs(e.deltaY) > 0) {
          const factor = e.ctrlKey
            ? Math.exp(-e.deltaY * 0.01)
            : Math.exp(-e.deltaY * 0.0014);
          const nextScale = clamp(cam.scale * factor, MIN_SCALE, MAX_SCALE);
          const ratio = nextScale / cam.scale;
          const nextCam: CameraState = {
            x: px - (px - cam.x) * ratio,
            y: py - (py - cam.y) * ratio,
            scale: nextScale,
          };
          cameraRef.current = nextCam;
          setCamera(nextCam);
        }
      };

      el.addEventListener('wheel', handleWheel, { passive: false });
      return () => el.removeEventListener('wheel', handleWheel);
    }, []);

    const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      // Ignore if clicking directly on the active textarea
      if ((e.target as HTMLElement).tagName === 'TEXTAREA') return;

      // Clear lingering focus on toolbar buttons so PC keyboard shortcuts stay clean
      const active = document.activeElement as HTMLElement | null;
      if (active && active.tagName === 'BUTTON') {
        active.blur();
      }

      if (cameraAnimRef.current !== null) {
        cancelAnimationFrame(cameraAnimRef.current);
        cameraAnimRef.current = null;
      }

      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePointersRef.current.size === 2) {
        // Begin pinch zoom
        clearLongPressTimer();
        nodePressRef.current = null;
        panOriginRef.current = null;
        setDragState(null);

        const pts = Array.from(activePointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const rect = containerRef.current?.getBoundingClientRect();
        const midX = (pts[0].x + pts[1].x) / 2 - (rect?.left ?? 0);
        const midY = (pts[0].y + pts[1].y) / 2 - (rect?.top ?? 0);

        pinchOriginRef.current = {
          dist: Math.max(10, dist),
          midX,
          midY,
          camX: cameraRef.current.x,
          camY: cameraRef.current.y,
          scale: cameraRef.current.scale,
        };
        return;
      }

      if (activePointersRef.current.size === 1 && !nodePressRef.current) {
        e.currentTarget.setPointerCapture(e.pointerId);
        panOriginRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          camX: cameraRef.current.x,
          camY: cameraRef.current.y,
          moved: false,
        };
      }
    };

    const handleNodePointerDown = (
      e: React.PointerEvent<HTMLDivElement>,
      ln: LayoutNode
    ) => {
      if (editingNodeId === ln.node.nodeId) {
        return;
      }
      e.stopPropagation();

      if (cameraAnimRef.current !== null) {
        cancelAnimationFrame(cameraAnimRef.current);
        cameraAnimRef.current = null;
      }

      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointersRef.current.size >= 2) {
        clearLongPressTimer();
        nodePressRef.current = null;
        return;
      }

      containerRef.current?.setPointerCapture(e.pointerId);

      const isRoot = ln.node.nodeId === rootNodeId;
      const pressRecord = {
        pointerId: e.pointerId,
        nodeId: ln.node.nodeId,
        startX: e.clientX,
        startY: e.clientY,
        timer: null as number | null,
        dragging: false,
        moved: false,
      };

      if (!isRoot) {
        pressRecord.timer = window.setTimeout(() => {
          if (!nodePressRef.current || nodePressRef.current.pointerId !== e.pointerId) return;
          nodePressRef.current.dragging = true;
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(18);
          }
          if (editingNodeId) {
            onCommitEditing();
          }
          onSelectNode(ln.node.nodeId);
          const pos = screenToWorld(
            activePointersRef.current.get(e.pointerId)?.x ?? e.clientX,
            activePointersRef.current.get(e.pointerId)?.y ?? e.clientY
          );
          setDragState({
            nodeId: ln.node.nodeId,
            text: ln.node.text || DEFAULT_CHILD_TEXT,
            colorIndex: ln.colorIndex,
            depth: ln.depth,
            screenX: pos.sx,
            screenY: pos.sy,
            worldX: pos.wx,
            worldY: pos.wy,
            dropTarget: computeDropTarget(ln.node.nodeId, pos.wx, pos.wy),
          });
        }, LONG_PRESS_MS);
      }

      nodePressRef.current = pressRecord;
    };

    const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (activePointersRef.current.has(e.pointerId)) {
        activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      // 2-finger pinch zoom
      if (activePointersRef.current.size === 2 && pinchOriginRef.current) {
        const pts = Array.from(activePointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const rect = containerRef.current?.getBoundingClientRect();
        const curMidX = (pts[0].x + pts[1].x) / 2 - (rect?.left ?? 0);
        const curMidY = (pts[0].y + pts[1].y) / 2 - (rect?.top ?? 0);

        const origin = pinchOriginRef.current;
        const nextScale = clamp(origin.scale * (dist / origin.dist), MIN_SCALE, MAX_SCALE);
        const ratio = nextScale / origin.scale;

        const nextCam: CameraState = {
          x: curMidX - (origin.midX - origin.camX) * ratio,
          y: curMidY - (origin.midY - origin.camY) * ratio,
          scale: nextScale,
        };
        cameraRef.current = nextCam;
        setCamera(nextCam);
        return;
      }

      // Node press / drag handling
      const np = nodePressRef.current;
      if (np && np.pointerId === e.pointerId) {
        const moveDist = Math.hypot(e.clientX - np.startX, e.clientY - np.startY);
        if (!np.dragging) {
          if (moveDist > MOVE_CANCEL_PX) {
            clearLongPressTimer();
            np.moved = true;
            // Convert accidental drag on a node into smooth canvas pan
            nodePressRef.current = null;
            panOriginRef.current = {
              pointerId: e.pointerId,
              startX: np.startX,
              startY: np.startY,
              camX: cameraRef.current.x,
              camY: cameraRef.current.y,
              moved: true,
            };
          }
          return;
        }

        // Actively dragging node!
        const pos = screenToWorld(e.clientX, e.clientY);
        const dropTarget = computeDropTarget(np.nodeId, pos.wx, pos.wy);
        setDragState((prev) =>
          prev
            ? {
                ...prev,
                screenX: pos.sx,
                screenY: pos.sy,
                worldX: pos.wx,
                worldY: pos.wy,
                dropTarget,
              }
            : null
        );
        return;
      }

      // Canvas background panning
      const pan = panOriginRef.current;
      if (pan && pan.pointerId === e.pointerId) {
        const dx = e.clientX - pan.startX;
        const dy = e.clientY - pan.startY;
        if (Math.hypot(dx, dy) > 4) {
          pan.moved = true;
        }
        const nextCam: CameraState = {
          x: pan.camX + dx,
          y: pan.camY + dy,
          scale: cameraRef.current.scale,
        };
        cameraRef.current = nextCam;
        setCamera(nextCam);
      }
    };

    const handleCanvasPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      activePointersRef.current.delete(e.pointerId);
      if (activePointersRef.current.size < 2) {
        pinchOriginRef.current = null;
      }

      const np = nodePressRef.current;
      if (np && np.pointerId === e.pointerId) {
        clearLongPressTimer();
        const wasDragging = np.dragging;
        const nodeId = np.nodeId;
        nodePressRef.current = null;

        if (wasDragging) {
          const currentDrag = dragStateRef.current;
          setDragState(null);
          if (currentDrag?.dropTarget) {
            onMoveNode(currentDrag.nodeId, currentDrag.dropTarget);
          }
        } else if (!np.moved) {
          // Quick tap -> immediately select & start in-place edit!
          onStartEditing(nodeId);
        }
        return;
      }

      const pan = panOriginRef.current;
      if (pan && pan.pointerId === e.pointerId) {
        const wasTap = !pan.moved;
        panOriginRef.current = null;
        if (wasTap && editingNodeId) {
          onCommitEditing();
        }
      }
    };

    // Dot grid zoom-linked background style
    const dotSpacing = Math.max(10, 28 * camera.scale);
    const dotRadius = clamp(1.25 * Math.sqrt(camera.scale), 0.9, 1.8);
    const dotColor = isDark ? '#222E29' : '#E3EAE5';
    const canvasBg = isDark ? '#111614' : '#FFFFFF';
    const accentSecondary = isDark ? '#E38656' : '#C96A3B';

    // Render drop indicator overlay inside world space
    const renderDropGuide = () => {
      if (!dragState?.dropTarget) return null;
      const target = animatedNodeMap.get(dragState.dropTarget.targetNodeId);
      if (!target) return null;

      if (dragState.dropTarget.zone === 'ABOVE' || dragState.dropTarget.zone === 'BELOW') {
        const y =
          dragState.dropTarget.zone === 'ABOVE'
            ? target.y - 7
            : target.y + target.height + 7;
        const x1 = target.x - 6;
        const x2 = target.x + target.width + 6;
        const dotX = target.side === 'LEFT' ? x2 : x1;
        return (
          <g className="pointer-events-none">
            <line
              x1={x1}
              y1={y}
              x2={x2}
              y2={y}
              stroke={accentSecondary}
              strokeWidth={3.5}
              strokeLinecap="round"
            />
            <circle cx={dotX} cy={y} r={5.5} fill={accentSecondary} />
          </g>
        );
      }

      // CHILD drop target: dashed Bezier connection curve from target to ghost cursor
      const startX =
        target.depth === 0
          ? dragState.worldX < target.x + target.width / 2
            ? target.x + 12
            : target.x + target.width - 12
          : target.anchorOutX;
      const startY = target.depth === 0 ? target.y + target.height / 2 : target.lineY;
      const endX = dragState.worldX;
      const endY = dragState.worldY;
      const dx = endX - startX;
      const d = `M ${startX} ${startY} C ${startX + dx * 0.48} ${startY}, ${startX + dx * 0.52} ${endY}, ${endX} ${endY}`;

      return (
        <g className="pointer-events-none">
          <rect
            x={target.x - 4}
            y={target.y - 4}
            width={target.width + 8}
            height={target.height + 8}
            rx={target.depth === 0 ? 30 : 12}
            fill="none"
            stroke={accentSecondary}
            strokeWidth={2.5}
            strokeDasharray="6 4"
          />
          <path
            d={d}
            fill="none"
            stroke={accentSecondary}
            strokeWidth={3.5}
            strokeDasharray="7 5"
            strokeLinecap="round"
          />
          <circle cx={endX} cy={endY} r={5} fill={accentSecondary} />
        </g>
      );
    };

    return (
      <div
        ref={containerRef}
        className="relative h-full w-full overflow-hidden touch-none select-none"
        style={{
          backgroundColor: canvasBg,
          backgroundImage: `radial-gradient(${dotColor} ${dotRadius}px, transparent ${dotRadius}px)`,
          backgroundSize: `${dotSpacing}px ${dotSpacing}px`,
          backgroundPosition: `${camera.x}px ${camera.y}px`,
        }}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
      >
        {/* Transformed world container */}
        <div
          className="absolute left-0 top-0 origin-top-left will-change-transform"
          style={{
            transform: `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.scale})`,
          }}
        >
          {/* SVG continuous branch curves + underlines + drop guides */}
          <svg
            className="pointer-events-none overflow-visible"
            width="1"
            height="1"
            style={{ position: 'absolute', left: 0, top: 0 }}
          >
            {animatedEdges.map((edge) => {
              const isSelectedBranch = edge.childId === selectedNodeId;
              const isDragged = draggedSubtreeIds.has(edge.childId);
              const color = getBranchColor(edge.colorIndex);
              const strokeWidth = getBranchStrokeWidth(edge.depth, isSelectedBranch);

              return (
                <path
                  key={edge.id}
                  d={edge.path}
                  fill="none"
                  stroke={color}
                  strokeWidth={strokeWidth}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={isDragged ? 0.28 : 1}
                />
              );
            })}
            {renderDropGuide()}
          </svg>

          {/* Interactive MindMap Nodes */}
          {animatedNodes.map((ln) => {
            const isRoot = ln.depth === 0;
            const isSelected = ln.node.nodeId === selectedNodeId;
            const isEditing = ln.node.nodeId === editingNodeId;
            const isDragged = draggedSubtreeIds.has(ln.node.nodeId);
            const branchColor = getBranchColor(ln.colorIndex);

            if (isRoot) {
              return (
                <div
                  key={ln.node.nodeId}
                  onPointerDown={(e) => handleNodePointerDown(e, ln)}
                  style={{
                    position: 'absolute',
                    left: ln.x,
                    top: ln.y,
                    width: ln.width,
                    height: ln.height,
                    boxShadow: isSelected || isEditing
                      ? `0 0 0 3px ${accentSecondary}, 0 10px 28px rgba(27, 107, 84, 0.28)`
                      : isDark
                        ? '0 10px 26px rgba(0, 0, 0, 0.45)'
                        : '0 10px 26px rgba(27, 107, 84, 0.24)',
                  }}
                  className="flex cursor-pointer items-center justify-center rounded-[26px] bg-[#1B6B54] dark:bg-[#7AD7B6] px-6 py-3 text-white dark:text-[#0B261E] transition-shadow duration-150"
                >
                  {isEditing ? (
                    <InlineNodeEditor
                      key={ln.node.nodeId}
                      nodeId={ln.node.nodeId}
                      initialText={computedLayout.nodeMap.get(ln.node.nodeId)?.node.text ?? ln.node.text}
                      ariaLabel="メインテーマを編集"
                      className="h-full w-full resize-none overflow-hidden bg-transparent text-center text-[16px] font-bold leading-[24px] text-white dark:text-[#0B261E] outline-none placeholder:text-white/60 dark:placeholder:text-[#0B261E]/60"
                      onChangeText={onChangeNodeText}
                      onCommit={onCommitEditing}
                      onCommitAndAddChild={onCommitAndAddChild}
                      onCommitAndAddSibling={onCommitAndAddSibling}
                    />
                  ) : (
                    <div className="w-full break-words text-center text-[16px] font-bold leading-[24px] whitespace-pre-wrap">
                      {ln.node.text || DEFAULT_ROOT_TEXT}
                    </div>
                  )}
                </div>
              );
            }

            // Branch node (depth >= 1): borderless label sitting cleanly right above its organic underline
            const fontSize = ln.depth === 1 ? 'text-[15px] font-bold leading-[22px]' : 'text-[14px] font-medium leading-[20px]';
            const strokeClearance = ln.depth === 1 ? 10 : ln.depth === 2 ? 8 : 7;

            return (
              <div
                key={ln.node.nodeId}
                onPointerDown={(e) => handleNodePointerDown(e, ln)}
                style={{
                  position: 'absolute',
                  left: ln.x,
                  top: ln.y,
                  width: ln.width,
                  height: Math.max(24, ln.height - strokeClearance),
                  opacity: isDragged ? 0.3 : 1,
                  backgroundColor: canvasBg,
                  borderColor: isSelected || isEditing ? branchColor : 'transparent',
                  borderWidth: '1.5px',
                  borderStyle: 'solid',
                }}
                className="flex cursor-pointer items-center rounded-[10px] px-2.5 py-0.5 text-[#17211D] dark:text-[#E6EEE9] transition-opacity duration-150"
              >
                {isEditing ? (
                  <InlineNodeEditor
                    key={ln.node.nodeId}
                    nodeId={ln.node.nodeId}
                    initialText={computedLayout.nodeMap.get(ln.node.nodeId)?.node.text ?? ln.node.text}
                    ariaLabel="トピックを編集"
                    className={`h-full w-full resize-none overflow-hidden bg-transparent outline-none ${fontSize} text-[#17211D] dark:text-[#E6EEE9]`}
                    onChangeText={onChangeNodeText}
                    onCommit={onCommitEditing}
                    onCommitAndAddChild={onCommitAndAddChild}
                    onCommitAndAddSibling={onCommitAndAddSibling}
                  />
                ) : (
                  <div className={`w-full break-words whitespace-pre-wrap ${fontSize}`}>
                    {ln.node.text || DEFAULT_CHILD_TEXT}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Floating drag ghost preview following pointer */}
        {dragState && (
          <div
            className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full rounded-xl px-3.5 py-2 shadow-xl"
            style={{
              left: dragState.screenX,
              top: dragState.screenY - 14,
              backgroundColor: isDark ? '#1E2824' : '#FFFFFF',
              border: `2px solid ${getBranchColor(dragState.colorIndex)}`,
            }}
          >
            <div className="max-w-[220px] truncate text-sm font-semibold text-[#17211D] dark:text-[#E6EEE9]">
              {dragState.text}
            </div>
            <div
              className="mt-1 h-[3px] w-full rounded-full"
              style={{ backgroundColor: getBranchColor(dragState.colorIndex) }}
            />
          </div>
        )}
      </div>
    );
  }
);
