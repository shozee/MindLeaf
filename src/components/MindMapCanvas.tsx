import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ExternalLink } from 'lucide-react';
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
  getBranchBoxMetrics,
} from '../utils/mindMapLayout';
import { canDropNode, getDescendantIds } from '../utils/mindMapTree';
import { isSafeHttpUrl } from '../utils/nodeLink';
import {
  parseInlineEmphasis,
  stripInlineEmphasisMarkers,
  toggleEmphasisAroundSelection,
} from '../utils/nodeTextFormatting';

const FormattedNodeText: React.FC<{ text: string; isRoot?: boolean }> = ({
  text,
  isRoot = false,
}) => {
  const segments = parseInlineEmphasis(text);
  const markerClass = isRoot ? 'ml-emphasis-marker-root' : 'ml-emphasis-marker';
  return (
    <>
      {segments.map((seg, idx) =>
        seg.emphasized ? (
          <span key={idx} className={markerClass}>
            {seg.text}
          </span>
        ) : (
          <React.Fragment key={idx}>{seg.text}</React.Fragment>
        )
      )}
    </>
  );
};

export type NodeEditCursorMode = 'SELECT_ALL' | 'CARET_END';

export interface MindMapCanvasHandle {
  fitToScreen: (animate?: boolean) => void;
  focusNodeForEditing: (nodeId: string) => void;
  ensureNodeVisible: (nodeId: string) => void;
  focusStandbyEditor: () => void;
}

interface MindMapCanvasProps {
  mapId: string;
  nodes: MindNode[];
  rootNodeId: string;
  layoutMode: LayoutMode;
  selectedNodeId: string;
  editingNodeId: string | null;
  editCursorMode: NodeEditCursorMode;
  imeStandbyEnabled: boolean;
  keyboardInset: number;
  viewportHeight: number;
  isDark: boolean;
  onSelectNode: (nodeId: string) => void;
  onStartEditing: (nodeId: string, cursorMode?: NodeEditCursorMode) => void;
  onStartOverwriteEditing: (nodeId: string, initialText: string) => void;
  onChangeNodeText: (nodeId: string, text: string) => void;
  onCommitEditing: (finalText?: string) => void;
  onCommitAndAddChild: (finalText?: string) => void;
  onCommitAndAddSibling: (finalText?: string) => void;
  onCommitAndNavigate: (direction: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT', finalText?: string) => boolean;
  onDeleteEmptyNode: () => boolean;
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
  isEditing: boolean;
  standbyFocusable: boolean;
  initialText: string;
  cursorMode: NodeEditCursorMode;
  ariaLabel: string;
  className: string;
  onStartOverwriteEditing: (nodeId: string, initialText: string) => void;
  onChangeText: (nodeId: string, text: string) => void;
  onCommit: (finalText?: string) => void;
  onCommitAndAddChild: (finalText?: string) => void;
  onCommitAndAddSibling: (finalText?: string) => void;
  onCommitAndNavigate: (direction: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT', finalText?: string) => boolean;
  onDeleteEmptyNode: () => boolean;
}

const InlineNodeEditor: React.FC<InlineNodeEditorProps> = ({
  nodeId,
  isEditing,
  standbyFocusable,
  initialText,
  cursorMode,
  ariaLabel,
  className,
  onStartOverwriteEditing,
  onChangeText,
  onCommit,
  onCommitAndAddChild,
  onCommitAndAddSibling,
  onCommitAndNavigate,
  onDeleteEmptyNode,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isComposingRef = useRef(false);
  const lastCompositionEndRef = useRef(0);
  const committedRef = useRef(false);
  const mountedRef = useRef(false);
  const prevIsEditingRef = useRef(isEditing);
  const startedByOverwriteRef = useRef(false);
  const promotedToEditRef = useRef(false);
  const initialTextRef = useRef(initialText);
  initialTextRef.current = initialText;

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;

    const wasMounted = mountedRef.current;
    const wasEditing = prevIsEditingRef.current;
    mountedRef.current = true;
    prevIsEditingRef.current = isEditing;

    const isOtherFormControlFocused = () => {
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === el) return false;
      return (
        active.tagName === 'INPUT' ||
        active.tagName === 'TEXTAREA' ||
        active.tagName === 'SELECT' ||
        active.isContentEditable
      );
    };

    const applyEditFocusAndSelection = () => {
      const target = textareaRef.current;
      if (!target) return;
      target.focus({ preventScroll: true });
      const len = target.value.length;
      if (cursorMode === 'SELECT_ALL') {
        target.select();
        try {
          target.setSelectionRange(0, len);
        } catch {
          // Fallback already handled by target.select()
        }
      } else {
        try {
          target.setSelectionRange(len, len);
        } catch {
          // Ignore selection errors
        }
      }
    };

    if (isEditing) {
      committedRef.current = false;
      promotedToEditRef.current = true;

      if (startedByOverwriteRef.current) {
        // Already focused and either mid-IME composition or holding the first typed char:
        // do NOT overwrite el.value or touch selection/focus!
        startedByOverwriteRef.current = false;
        return;
      }

      if (!wasMounted || !wasEditing) {
        el.value = initialTextRef.current;
        applyEditFocusAndSelection();
        const rafId = requestAnimationFrame(() => {
          const target = textareaRef.current;
          if (target && document.activeElement !== target) {
            applyEditFocusAndSelection();
          }
        });
        return () => cancelAnimationFrame(rafId);
      }
      return;
    }

    // STANDBY mode (node is selected on desktop, ready to capture native OS IME from keystroke #1)
    committedRef.current = false;
    promotedToEditRef.current = false;
    startedByOverwriteRef.current = false;
    isComposingRef.current = false;
    if (el.value !== '') {
      el.value = '';
    }

    if (standbyFocusable && !isOtherFormControlFocused()) {
      el.focus({ preventScroll: true });
    }
  }, [nodeId, isEditing, cursorMode, standbyFocusable]);

  const safeCommit = () => {
    if (!isEditing && !promotedToEditRef.current) return;
    if (committedRef.current) return;
    committedRef.current = true;
    const el = textareaRef.current;
    onCommit(el ? el.value : undefined);
  };

  return (
    <textarea
      ref={textareaRef}
      rows={1}
      defaultValue=""
      maxLength={MAX_NODE_TEXT_LENGTH}
      data-standby-editor={!isEditing ? 'true' : undefined}
      tabIndex={isEditing || standbyFocusable ? 0 : -1}
      aria-hidden={!isEditing ? true : undefined}
      onChange={(e) => {
        const val = e.currentTarget.value;
        if (!isEditing && !promotedToEditRef.current) {
          startedByOverwriteRef.current = true;
          promotedToEditRef.current = true;
          onStartOverwriteEditing(nodeId, val);
          return;
        }
        onChangeText(nodeId, val);
      }}
      onCompositionStart={() => {
        isComposingRef.current = true;
        if (!isEditing && !promotedToEditRef.current) {
          startedByOverwriteRef.current = true;
          promotedToEditRef.current = true;
          onStartOverwriteEditing(nodeId, '');
        }
      }}
      onCompositionEnd={(e) => {
        isComposingRef.current = false;
        lastCompositionEndRef.current = performance.now();
        const val = e.currentTarget.value;
        if (!isEditing && !promotedToEditRef.current) {
          if (val.length > 0) {
            startedByOverwriteRef.current = true;
            promotedToEditRef.current = true;
            onStartOverwriteEditing(nodeId, val);
          }
          return;
        }
        onChangeText(nodeId, val);
      }}
      onPaste={(e) => {
        // In STANDBY mode, stop pasted text from entering the hidden textarea and let window's paste handler paste nodes
        if (!isEditing && !promotedToEditRef.current) {
          e.preventDefault();
        }
      }}
      onKeyDown={(e) => {
        const isImeActive =
          isComposingRef.current ||
          e.nativeEvent.isComposing ||
          e.keyCode === 229 ||
          e.key === 'Process';

        // STANDBY mode: let canvas shortcuts bubble to window, let native typing/IME flow into this textarea
        if (!isEditing && !promotedToEditRef.current) {
          if (isImeActive) {
            e.stopPropagation();
            return;
          }

          const lowerKey = e.key.toLowerCase();
          if (
            (e.metaKey || e.ctrlKey) &&
            !e.shiftKey &&
            (lowerKey === 'z' ||
              lowerKey === 'k' ||
              lowerKey === 'c' ||
              lowerKey === 'x' ||
              lowerKey === 'b')
          ) {
            e.preventDefault();
            return;
          }

          if ((e.metaKey || e.ctrlKey) && !e.shiftKey && lowerKey === 'v') {
            // Allow native paste event to fire and bubble to window's node-paste listener
            return;
          }

          if (
            e.key === 'ArrowUp' ||
            e.key === 'ArrowDown' ||
            e.key === 'ArrowLeft' ||
            e.key === 'ArrowRight' ||
            e.key === 'Tab' ||
            e.key === 'Enter' ||
            e.key === 'Backspace' ||
            e.key === 'Delete' ||
            e.key === 'F2' ||
            e.key === ' '
          ) {
            e.preventDefault();
            return;
          }

          e.stopPropagation();
          return;
        }

        // EDITING mode: prevent canvas/global hotkeys from intercepting while typing
        e.stopPropagation();

        if (
          (e.metaKey || e.ctrlKey) &&
          !e.shiftKey &&
          e.key.toLowerCase() === 'b' &&
          !isImeActive
        ) {
          e.preventDefault();
          const el = textareaRef.current;
          if (el) {
            const { nextValue, nextStart, nextEnd } = toggleEmphasisAroundSelection(
              el.value,
              el.selectionStart ?? el.value.length,
              el.selectionEnd ?? el.value.length
            );
            if (nextValue !== el.value) {
              el.value = nextValue;
              el.setSelectionRange(nextStart, nextEnd);
              onChangeText(nodeId, nextValue);
            }
          }
          return;
        }

        if (e.key === 'Tab') {
          if (isImeActive) return;
          e.preventDefault();
          if (committedRef.current) return;
          committedRef.current = true;
          const el = textareaRef.current;
          onCommitAndAddChild(el ? el.value : undefined);
          return;
        }

        if ((e.key === 'Backspace' || e.key === 'Delete') && !isImeActive) {
          const el = textareaRef.current;
          if (el && el.value.length === 0) {
            e.preventDefault();
            if (committedRef.current) return;
            if (onDeleteEmptyNode()) {
              committedRef.current = true;
            }
            return;
          }
        }

        if (
          !isImeActive &&
          !e.shiftKey &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.altKey &&
          (e.key === 'ArrowLeft' ||
            e.key === 'ArrowRight' ||
            e.key === 'ArrowUp' ||
            e.key === 'ArrowDown')
        ) {
          const el = textareaRef.current;
          if (el) {
            const start = el.selectionStart ?? 0;
            const end = el.selectionEnd ?? 0;
            const len = el.value.length;
            const isCollapsed = start === end;

            let dir: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT' | null = null;
            if (e.key === 'ArrowLeft' && isCollapsed && start === 0) {
              dir = 'LEFT';
            } else if (e.key === 'ArrowRight' && isCollapsed && end === len) {
              dir = 'RIGHT';
            } else if (e.key === 'ArrowUp' && !el.value.slice(0, start).includes('\n')) {
              dir = 'UP';
            } else if (e.key === 'ArrowDown' && !el.value.slice(end).includes('\n')) {
              dir = 'DOWN';
            }

            if (dir) {
              if (committedRef.current) return;
              if (onCommitAndNavigate(dir, el.value)) {
                e.preventDefault();
                committedRef.current = true;
              }
              return;
            }
          }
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
      className={
        isEditing
          ? `select-text ${className}`
          : 'pointer-events-none absolute inset-0 h-full w-full resize-none overflow-hidden bg-transparent opacity-0 outline-none select-none caret-transparent'
      }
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
      editCursorMode,
      imeStandbyEnabled,
      keyboardInset,
      viewportHeight,
      isDark,
      onSelectNode,
      onStartEditing,
      onStartOverwriteEditing,
      onChangeNodeText,
      onCommitEditing,
      onCommitAndAddChild,
      onCommitAndAddSibling,
      onCommitAndNavigate,
      onDeleteEmptyNode,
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
      const parentIdsWithChildren = new Set<string>();
      for (const ln of animatedNodes) {
        if (ln.node.parentId) parentIdsWithChildren.add(ln.node.parentId);
      }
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
        const grandParent = parent.node.parentId
          ? animatedNodeMap.get(parent.node.parentId)
          : undefined;
        const isLeaf = !parentIdsWithChildren.has(ln.node.nodeId);
        list.push({
          id: `${parent.node.nodeId}->${ln.node.nodeId}`,
          parentId: parent.node.nodeId,
          childId: ln.node.nodeId,
          depth: ln.depth,
          colorIndex: ln.colorIndex,
          path: buildBranchPath(parent, ln, isLeaf, layoutMode, grandParent),
        });
      }
      return list;
    }, [animatedNodes, animatedNodeMap, layoutMode]);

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

    const lastPointerTypeRef = useRef<string>('mouse');
    const isFinePointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: fine)').matches;

    const focusStandbyEditor = useCallback(() => {
      if (!imeStandbyEnabled || editingNodeId) return;
      if (!isFinePointer || lastPointerTypeRef.current === 'touch') return;
      const standby = containerRef.current?.querySelector<HTMLTextAreaElement>(
        'textarea[data-standby-editor="true"]'
      );
      if (standby && document.activeElement !== standby) {
        standby.focus({ preventScroll: true });
      }
    }, [editingNodeId, imeStandbyEnabled, isFinePointer]);

    useImperativeHandle(
      ref,
      () => ({
        fitToScreen,
        focusNodeForEditing,
        ensureNodeVisible,
        focusStandbyEditor,
      }),
      [fitToScreen, focusNodeForEditing, ensureNodeVisible, focusStandbyEditor]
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
      pointerType: string;
      nodeId: string;
      startX: number;
      startY: number;
      timer: number | null;
      dragging: boolean;
      moved: boolean;
    } | null>(null);
    const lastMouseClickRef = useRef<{ nodeId: string; time: number } | null>(null);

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
      lastPointerTypeRef.current = e.pointerType;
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
      lastPointerTypeRef.current = e.pointerType;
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
      const active = document.activeElement as HTMLElement | null;
      if (active && active.tagName === 'BUTTON') {
        active.blur();
      }

      const pressRecord = {
        pointerId: e.pointerId,
        pointerType: e.pointerType,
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
          if (np.pointerType === 'mouse') {
            const now = performance.now();
            const prev = lastMouseClickRef.current;
            if (prev && prev.nodeId === nodeId && now - prev.time <= 350) {
              // Mouse double-click -> preserve existing text & place caret at end
              lastMouseClickRef.current = null;
              onStartEditing(nodeId, 'CARET_END');
            } else {
              // Mouse single-click -> select node cleanly & focus standby IME editor
              lastMouseClickRef.current = { nodeId, time: now };
              onSelectNode(nodeId);
              focusStandbyEditor();
              requestAnimationFrame(() => focusStandbyEditor());
            }
          } else {
            // Touch / pen tap -> immediate in-place edit with select-all
            onStartEditing(nodeId, 'SELECT_ALL');
          }
        }
        return;
      }

      const pan = panOriginRef.current;
      if (pan && pan.pointerId === e.pointerId) {
        const wasTap = !pan.moved;
        panOriginRef.current = null;
        if (wasTap && editingNodeId) {
          onCommitEditing();
        } else if (wasTap && e.pointerType === 'mouse') {
          requestAnimationFrame(() => focusStandbyEditor());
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
      const isRadialMode = layoutMode === 'RADIAL';
      const startX = isRadialMode
        ? target.x + target.width / 2
        : target.depth === 0
          ? dragState.worldX < target.x + target.width / 2
            ? target.x + 12
            : target.x + target.width - 12
          : target.anchorOutX;
      const startY =
        isRadialMode || target.depth === 0 ? target.y + target.height / 2 : target.lineY;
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
            rx={target.depth === 0 ? 28 : isRadialMode ? 20 : 12}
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
              const isDragged = draggedSubtreeIds.has(edge.childId);
              const color = getBranchColor(edge.colorIndex);

              return (
                <path
                  key={edge.id}
                  d={edge.path}
                  fill={color}
                  stroke="none"
                  opacity={isDragged ? 0.28 : 1}
                />
              );
            })}
            {renderDropGuide()}
          </svg>

          {/* Interactive MindMap Nodes */}
          {animatedNodes.map((ln) => {
            const isRoot = ln.depth === 0;
            const isRadial = layoutMode === 'RADIAL';
            const isSelected = ln.node.nodeId === selectedNodeId;
            const isEditing = ln.node.nodeId === editingNodeId;
            const isDragged = draggedSubtreeIds.has(ln.node.nodeId);
            const branchColor = getBranchColor(ln.colorIndex);

            const standbyFocusable =
              imeStandbyEnabled && isFinePointer && lastPointerTypeRef.current !== 'touch';

            const safeLinkUrl = isSafeHttpUrl(ln.node.url) ? ln.node.url : null;

            if (isRoot) {
              const rootBorderColor = isDark ? '#7AD7B6' : '#1B6B54';
              return (
                <div
                  key={ln.node.nodeId}
                  onPointerDown={(e) => handleNodePointerDown(e, ln)}
                  style={{
                    position: 'absolute',
                    left: ln.x,
                    top: ln.y,
                    width: ln.width,
                    ...(isRadial && !isEditing
                      ? { minHeight: ln.height }
                      : { height: ln.height }),
                    ...(isRadial
                      ? {
                          backgroundColor: isDark ? '#19211E' : '#FFFFFF',
                          border: `2px solid ${rootBorderColor}`,
                          boxShadow:
                            isSelected || isEditing
                              ? `0 0 0 3px ${accentSecondary}, 0 8px 24px rgba(27, 107, 84, 0.22)`
                              : isDark
                                ? '0 8px 22px rgba(0, 0, 0, 0.42)'
                                : '0 6px 20px rgba(23, 33, 29, 0.10)',
                        }
                      : {
                          boxShadow:
                            isSelected || isEditing
                              ? `0 0 0 3px ${accentSecondary}, 0 10px 28px rgba(27, 107, 84, 0.28)`
                              : isDark
                                ? '0 10px 26px rgba(0, 0, 0, 0.45)'
                                : '0 10px 26px rgba(27, 107, 84, 0.24)',
                        }),
                  }}
                  className={
                    isRadial
                      ? 'flex cursor-pointer items-center justify-center rounded-[24px] px-6 py-2.5 text-[#17211D] dark:text-[#E6EEE9] transition-shadow duration-150'
                      : 'flex cursor-pointer items-center justify-center rounded-[26px] bg-[#1B6B54] dark:bg-[#7AD7B6] px-6 py-3 text-white dark:text-[#0B261E] transition-shadow duration-150'
                  }
                >
                  {!isEditing && (
                    <div className="flex w-full items-center justify-center gap-1.5">
                      <div
                        className={`min-w-0 break-words text-center text-[16px] font-bold leading-[24px] whitespace-pre-wrap ${
                          safeLinkUrl
                            ? isRadial
                              ? 'underline decoration-[#1B6B54]/45 dark:decoration-[#7AD7B6]/50 underline-offset-2'
                              : 'underline decoration-white/55 dark:decoration-[#0B261E]/55 underline-offset-2'
                            : ''
                        }`}
                      >
                        <FormattedNodeText
                          text={ln.node.text || DEFAULT_ROOT_TEXT}
                          isRoot={!isRadial}
                        />
                      </div>
                      {safeLinkUrl && (
                        <a
                          href={safeLinkUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => e.stopPropagation()}
                          title={safeLinkUrl}
                          aria-label={`${stripInlineEmphasisMarkers(ln.node.text || DEFAULT_ROOT_TEXT)} のリンクを開く`}
                          className={
                            isRadial
                              ? 'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#1B6B54] dark:text-[#7AD7B6] transition-colors hover:bg-[#1B6B54]/14 dark:hover:bg-[#7AD7B6]/18'
                              : 'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-white/90 dark:text-[#0B261E]/90 transition-colors hover:bg-white/20 dark:hover:bg-black/10'
                          }
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  )}
                  {(isSelected || isEditing) && (
                    <InlineNodeEditor
                      key={ln.node.nodeId}
                      nodeId={ln.node.nodeId}
                      isEditing={isEditing}
                      standbyFocusable={standbyFocusable}
                      initialText={computedLayout.nodeMap.get(ln.node.nodeId)?.node.text ?? ln.node.text}
                      cursorMode={editCursorMode}
                      ariaLabel="メインテーマを編集"
                      className={
                        isRadial
                          ? 'h-full w-full resize-none overflow-hidden bg-transparent text-center text-[16px] font-bold leading-[24px] text-[#17211D] dark:text-[#E6EEE9] outline-none placeholder:text-[#5A6B63]/60 dark:placeholder:text-[#94A89E]/60'
                          : 'h-full w-full resize-none overflow-hidden bg-transparent text-center text-[16px] font-bold leading-[24px] text-white dark:text-[#0B261E] outline-none placeholder:text-white/60 dark:placeholder:text-[#0B261E]/60'
                      }
                      onStartOverwriteEditing={onStartOverwriteEditing}
                      onChangeText={onChangeNodeText}
                      onCommit={onCommitEditing}
                      onCommitAndAddChild={onCommitAndAddChild}
                      onCommitAndAddSibling={onCommitAndAddSibling}
                      onCommitAndNavigate={onCommitAndNavigate}
                      onDeleteEmptyNode={onDeleteEmptyNode}
                    />
                  )}
                </div>
              );
            }

            if (isRadial) {
              // Radial neuron mode: crisp opaque rounded pill box with branch-colored border
              const radialFontSize =
                ln.depth === 1
                  ? 'text-[14px] font-semibold leading-[20px]'
                  : 'text-[13px] font-medium leading-[18px]';
              const radialPadding = ln.depth === 1 ? 'px-3.5 py-1.5' : 'px-3 py-1';
              const borderWidth = isSelected || isEditing ? 2 : ln.depth === 1 ? 1.5 : 1.25;

              return (
                <div
                  key={ln.node.nodeId}
                  onPointerDown={(e) => handleNodePointerDown(e, ln)}
                  style={{
                    position: 'absolute',
                    left: ln.x,
                    top: ln.y,
                    width: ln.width,
                    ...(isEditing ? { height: ln.height } : { minHeight: ln.height }),
                    opacity: isDragged ? 0.3 : 1,
                  }}
                  className="cursor-pointer transition-opacity duration-150"
                >
                  <div
                    style={{
                      backgroundColor: isDark ? '#19211E' : '#FFFFFF',
                      border: `${borderWidth}px solid ${branchColor}`,
                      ...(isEditing ? undefined : { minHeight: ln.height }),
                      boxShadow:
                        isSelected || isEditing
                          ? `0 0 0 3px ${branchColor}33, 0 4px 14px rgba(23, 33, 29, 0.12)`
                          : isDark
                            ? '0 2px 8px rgba(0, 0, 0, 0.28)'
                            : '0 2px 8px rgba(23, 33, 29, 0.05)',
                    }}
                    className={`relative flex w-full items-center justify-center rounded-[18px] ${
                      isEditing ? 'h-full' : ''
                    } ${radialPadding} text-[#17211D] dark:text-[#E6EEE9] transition-shadow duration-150`}
                  >
                    {!isEditing && (
                      <div className="flex w-full items-center justify-center gap-1">
                        <div
                          className={`min-w-0 flex-1 break-words text-center whitespace-pre-wrap ${radialFontSize} ${
                            safeLinkUrl
                              ? 'text-[#145542] dark:text-[#8EE0C2] underline decoration-[#1B6B54]/40 dark:decoration-[#7AD7B6]/45 underline-offset-2'
                              : ''
                          }`}
                        >
                          <FormattedNodeText text={ln.node.text || DEFAULT_CHILD_TEXT} />
                        </div>
                        {safeLinkUrl && (
                          <a
                            href={safeLinkUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                            title={safeLinkUrl}
                            aria-label={`${stripInlineEmphasisMarkers(ln.node.text || DEFAULT_CHILD_TEXT)} のリンクを開く`}
                            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[#1B6B54] dark:text-[#7AD7B6] transition-colors hover:bg-[#1B6B54]/14 dark:hover:bg-[#7AD7B6]/18"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    )}
                    {(isSelected || isEditing) && (
                      <InlineNodeEditor
                        key={ln.node.nodeId}
                        nodeId={ln.node.nodeId}
                        isEditing={isEditing}
                        standbyFocusable={standbyFocusable}
                        initialText={computedLayout.nodeMap.get(ln.node.nodeId)?.node.text ?? ln.node.text}
                        cursorMode={editCursorMode}
                        ariaLabel="トピックを編集"
                        className={`h-full w-full resize-none overflow-hidden bg-transparent text-center outline-none ${radialFontSize} text-[#17211D] dark:text-[#E6EEE9]`}
                        onStartOverwriteEditing={onStartOverwriteEditing}
                        onChangeText={onChangeNodeText}
                        onCommit={onCommitEditing}
                        onCommitAndAddChild={onCommitAndAddChild}
                        onCommitAndAddSibling={onCommitAndAddSibling}
                        onCommitAndNavigate={onCommitAndNavigate}
                        onDeleteEmptyNode={onDeleteEmptyNode}
                      />
                    )}
                  </div>
                </div>
              );
            }

            // Branch node (depth >= 1) in BALANCED mode: borderless label hugging closely right above its organic underline
            const metrics = getBranchBoxMetrics(ln.depth);
            const fontSize =
              ln.depth === 1
                ? 'text-[15px] font-bold leading-[21px]'
                : 'text-[14px] font-medium leading-[19px]';
            const boxTopPad = Math.max(0, metrics.labelTopOffset - 2);
            const innerTopPad = metrics.labelTopOffset - boxTopPad;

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
                  paddingTop: boxTopPad,
                  paddingBottom: metrics.labelBottomClearance,
                  opacity: isDragged ? 0.3 : 1,
                }}
                className="cursor-pointer transition-opacity duration-150"
              >
                <div
                  style={{
                    paddingTop: innerTopPad,
                    backgroundColor: isSelected || isEditing ? canvasBg : 'transparent',
                    boxShadow:
                      isSelected || isEditing ? `inset 0 0 0 1.5px ${branchColor}` : 'none',
                  }}
                  className="relative flex h-full w-full items-center rounded-[8px] px-2.5 text-[#17211D] dark:text-[#E6EEE9]"
                >
                  {!isEditing && (
                    <div className="flex w-full items-center gap-1">
                      <div
                        className={`min-w-0 flex-1 break-words whitespace-pre-wrap ${fontSize} ${
                          safeLinkUrl
                            ? 'text-[#145542] dark:text-[#8EE0C2] underline decoration-[#1B6B54]/40 dark:decoration-[#7AD7B6]/45 underline-offset-2'
                            : ''
                        }`}
                      >
                        <FormattedNodeText text={ln.node.text || DEFAULT_CHILD_TEXT} />
                      </div>
                      {safeLinkUrl && (
                        <a
                          href={safeLinkUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => e.stopPropagation()}
                          title={safeLinkUrl}
                          aria-label={`${stripInlineEmphasisMarkers(ln.node.text || DEFAULT_CHILD_TEXT)} のリンクを開く`}
                          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[#1B6B54] dark:text-[#7AD7B6] transition-colors hover:bg-[#1B6B54]/14 dark:hover:bg-[#7AD7B6]/18"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  )}
                  {(isSelected || isEditing) && (
                    <InlineNodeEditor
                      key={ln.node.nodeId}
                      nodeId={ln.node.nodeId}
                      isEditing={isEditing}
                      standbyFocusable={standbyFocusable}
                      initialText={computedLayout.nodeMap.get(ln.node.nodeId)?.node.text ?? ln.node.text}
                      cursorMode={editCursorMode}
                      ariaLabel="トピックを編集"
                      className={`h-full w-full resize-none overflow-hidden bg-transparent outline-none ${fontSize} text-[#17211D] dark:text-[#E6EEE9]`}
                      onStartOverwriteEditing={onStartOverwriteEditing}
                      onChangeText={onChangeNodeText}
                      onCommit={onCommitEditing}
                      onCommitAndAddChild={onCommitAndAddChild}
                      onCommitAndAddSibling={onCommitAndAddSibling}
                      onCommitAndNavigate={onCommitAndNavigate}
                      onDeleteEmptyNode={onDeleteEmptyNode}
                    />
                  )}
                </div>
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
              {stripInlineEmphasisMarkers(dragState.text)}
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
