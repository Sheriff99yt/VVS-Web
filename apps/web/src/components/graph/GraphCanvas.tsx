'use client';
import { createPythonNodeSuites, createNativeControlNodes, resolveNativeControlOwner } from '@vvs/graph-types';
import { connectionEndPoint } from '@/lib/connectionEndPoint';

import React, { useMemo, useState, useCallback, useEffect } from 'react';
import { ReactFlow, Background, Controls, MiniMap, BackgroundVariant, useReactFlow, Connection, Edge } from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import { useGraphEdit } from '@/contexts/GraphEditContext';
import { useEditorView } from '@/contexts/EditorViewContext';
import { useEditorNavigation } from '@/contexts/EditorNavigationContext';
import { VVSNode } from './VVSNode';
import { VVSEdge } from './VVSEdge';
import { VVSNode as VVSNodeType, VVSEdge as VVSEdgeType, PinType } from '@/types/graph';
import { NodeContextMenu } from './NodeContextMenu';
import { NodeActionsMenu } from './NodeActionsMenu';
import { CanvasDropMenu } from './CanvasDropMenu';
import {
  buildClassDropActions,
  buildContainerDropActions,
  buildEventDropActions,
  buildFunctionDropActions,
  buildVariableDropActions,
  toCanvasDropMenuItems,
} from '@/lib/canvasDropMenu';
import { LibraryNodeTemplate } from '@/types/ui';
import { useProject } from '@/contexts/ProjectContext';
import { VVSCommentNode } from './VVSCommentNode';
import { VVSRerouteNode } from './VVSRerouteNode';
import { GraphAction } from '@/lib/graphActions';
import {
  expandToFullChains,
  selectDownstreamFromSelection,
  selectExecRangeBetween,
} from '@/lib/graphExecChains';
import {
  layoutSelectedExecChains,
  applyLayoutPositionsToNodes,
  captureAbsolutePositions,
  lerpChainLayoutPositions,
  lerpChainLayoutPositionsStepped,
  orderLayoutStepsByColumn,
  easeOutCubic,
  stepAnimateTiming,
  CHAIN_LAYOUT_ANIM_MS,
  CHAIN_LAYOUT_SECOND_S_MS,
} from '@/lib/graphChainLayout';
import { useLatestRef } from '@/hooks/useLatestRef';
import { useGraphWorkspace } from '@/contexts/GraphWorkspaceContext';
import { dispatchNavigateToNode } from '@/lib/graphNavigation';
import { findGraphEntryNodeId, nestedGraphIdForNode } from '@/lib/linkedGraphNodes';
import { GraphNodeSearch } from './GraphNodeSearch';
import { GraphSelectionToolbar } from './GraphSelectionToolbar';
import { NodeHoverChrome } from './NodeHoverChrome';
import { GRAPH_ONLY_RENDER_VISIBLE } from '@/lib/graphVirtualization';
import { fitAllGraphNodes, focusGraphNodes, openGraphCamera, GRAPH_ZOOM } from '@/lib/graphCamera';
import { GraphFloatingDetails, SPAWN_EVENT_NODE_EVENT, SPAWN_EVENT_DECLARE_MEMBER_EVENT, SPAWN_FUNCTION_IMPLEMENT_EVENT, SPAWN_FUNCTION_CALL_EVENT } from '@/components/layout/GraphFloatingDetails';
import { GraphFloatingCompilerLog } from '@/components/layout/GraphFloatingCompilerLog';
import { HistoryDiscardDialog } from '@/components/layout/HistoryDiscardDialog';
import { logActivity, ACTIVITY_GROUP } from '@/lib/actionActivityLog';
import { flashPlacementHighlight } from '@/lib/codeHoverHighlightStore';
import {
  offsetNodesToTarget,
  reportGraphPointer,
  resolvePlacementFlowPosition,
} from '@/lib/graphPointerPlacement';
import { playAudioCue } from '@/lib/audioFeedback';
import { useEditorPanels } from '@/contexts/EditorPanelContext';
import {
  buildEventNodeData,
  applyEventDispatchBinding,
  createEventId,
  EVENT_DRAG_MIME,
  resolveEventForDrop,
  type EventDragPayload,
} from '@/lib/eventHelpers';
import {
  buildEnvironmentNodeData,
  SPAWN_ENV_NODE_EVENT,
  type EnvironmentSpawnAction,
} from '@/lib/environmentHelpers';
import { getLinkedEnvironmentManifest } from '@/lib/environmentContext';
import {
  applyFunctionCallBinding,
  applyFunctionReturnBinding,
  applyFunctionEntryBinding,
  FUNCTION_RENAMED_EVENT,
  FUNCTION_OVERLOAD_DRAG_MIME,
  resolveOverloadForCall,
  resolveFunctionForNode,
  type FunctionOverloadDragPayload,
} from '@/lib/functionHelpers';
import { syncNodeForFunction } from '@/lib/symbolLifecycle';
import { applyVariableRefBinding } from '@/lib/variableHelpers';
import { clearCanvasSelectionKeepTreeSymbol, isTreeSymbolSelection } from '@/lib/projectSelection';

import {
  applyWireConnection,
  connectionFromReactFlow,
  createUniqueEdgeId,
  findCompatiblePin,
  isValidWireConnection,
  pinTypeFromDragHandle,
  splitEdgeWithReroute,
  wireRejectionMessage,
} from '@/lib/graphWiring';
import { autoConnectTwoNodes } from '@/lib/graphAutoConnect';
import { dispatchEditorWarning } from '@/lib/editorMessages';
import {
  resolveCrossGraphTarget,
  wouldCrossGraphDependencyCycle,
} from '@/lib/graphRelations';
import { applyExtractSelectionToDocuments, extractSelectionToFunction } from '@/lib/extractToFunction';
import { resolve as resolveKind } from '@vvs/syntax-registry';
import { defaultPropertiesFromSchema } from '@vvs/syntax-registry';
import { normalizeNodeData } from '@/lib/nodeKind';
import {
  readSystemGraphClipboard,
  writeSystemGraphClipboard,
  type GraphClipboardPayload,
} from '@/lib/graphClipboard';
import { detachFromParent, normalizeParenting } from '@/lib/graphParenting';
import {
  getCommentMemberIds,
  isCommentLocked,
  lockCommentMembers,
  pruneCommentMembership,
  resizeCommentToFitMembers,
  unlockCommentMembers,
  withCommentProps,
  wrapSelectionAsComment,
} from '@/lib/graphCommentMembership';
import { useSyncProjectSelection } from '@/hooks/useSyncProjectSelection';
import { useEditorFocus } from '@/hooks/useEditorFocus';
import { useCoarsePointer } from '@/hooks/useIsMobile';
import { pinConnectionRadius } from '@/lib/mobileViewport';
import { useGraphKeyboardShortcuts } from '@/hooks/useGraphKeyboardShortcuts';
import { GraphShortcutsHelp } from './GraphShortcutsHelp';
import { OPEN_SHORTCUTS_HELP_EVENT, readUiPreference } from '@/lib/uiPreferences';
import { activeClass, classGraphTabId, classScopedSymbols, classVisibleSymbols, isOnClassHomeGraph } from '@/lib/classScope';
import { useSymbolLifecycle } from '@/hooks/useSymbolLifecycle';
import {
  hasDefineNodeForClass,
  hasDefineNodeForEvent,
  hasDefineNodeForFunction,
  hasDefineNodeForVariable,
  insertClassDefineNode,
  insertBoundDefineFromCatalogTemplate,
  insertDefineNodeForEvent,
  insertDefineNodeForFunction,
  insertDefineNodeForVariable,
  findMemberDeclareNodeForSymbol,
  findHandlerNodeForEvent,
  hasHandlerNodeForEvent,
  findImplementNodeForFunction,
  insertImplementNodeForFunction,
} from '@/lib/defineNodeSync';
import type { FunctionSymbol, GraphVariable, ClassSymbol, ProjectEventDefinition } from '@/types/graph';
import { CLASS_DRAG_MIME, parseClassDragPayload } from '@/lib/classHelpers';
import { TREE_DRAG_MIME, parseGraphContainerDragPayload } from '@/lib/treeDrag';
import {
  buildGraphRefNodeData,
  isGraphRefNode,
} from '@/lib/graphRefHelpers';

function wrapSelectionInComment(
  nodes: VVSNodeType[],
  setNodesWithHistory: React.Dispatch<React.SetStateAction<VVSNodeType[]>>
) {
  const selectedIds = nodes
    .filter((n) => n.selected && n.type !== 'vvs_comment_node')
    .map((n) => n.id);
  if (selectedIds.length === 0) return;
  setNodesWithHistory((nds) => wrapSelectionAsComment(nds, selectedIds));
}

function nodesMatchSimilarity(primary: VVSNodeType, candidate: VVSNodeType): boolean {
  if (primary.type === 'vvs_standard_node' && candidate.type === 'vvs_standard_node') {
    return primary.data.kindId === candidate.data.kindId;
  }
  return primary.type === candidate.type;
}

function ungroupSelectionInComment(
  nodes: VVSNodeType[],
  setNodesWithHistory: React.Dispatch<React.SetStateAction<VVSNodeType[]>>
) {
  const selectedIds = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
  if (selectedIds.size === 0) return;

  setNodesWithHistory((nds) => {
    // Soft membership: remove selected nodes from unlocked comments' member lists.
    let next = nds.map((n) => {
      if (n.type !== 'vvs_comment_node') return n;
      const members = getCommentMemberIds(n).filter((id) => !selectedIds.has(id));
      if (members.length === getCommentMemberIds(n).length) return n;
      return withCommentProps(n, { commentMemberIds: members });
    });

    const grouped = next.filter((n) => n.selected && n.parentId);
    const parentIdsToRemove = new Set(
      grouped.map((n) => n.parentId).filter((id): id is string => Boolean(id))
    );

    // If an unlocked comment is selected, drop it (members already peers).
    const selectedUnlockedComments = new Set(
      next
        .filter(
          (n) =>
            n.selected &&
            n.type === 'vvs_comment_node' &&
            !n.data.properties?.commentLocked
        )
        .map((n) => n.id)
    );

    next = next
      .map((n) => {
        if (!n.selected || !n.parentId) return n;
        const parent = next.find((p) => p.id === n.parentId);
        return {
          ...detachFromParent(n),
          position: {
            x: n.position.x + (parent?.position.x ?? 0),
            y: n.position.y + (parent?.position.y ?? 0),
          },
        };
      })
      .filter(
        (n) =>
          !(n.type === 'vvs_comment_node' && parentIdsToRemove.has(n.id) && n.selected) &&
          !selectedUnlockedComments.has(n.id)
      );

    // Unlock any locked comments that lost all children via ungroup.
    for (const id of parentIdsToRemove) {
      const still = next.find((n) => n.id === id);
      if (still?.type === 'vvs_comment_node' && still.data.properties?.commentLocked) {
        const hasKids = next.some((n) => n.parentId === id);
        if (!hasKids) next = unlockCommentMembers(next, id);
      }
    }

    return normalizeParenting(pruneCommentMembership(next));
  });
}

function toggleLockOnSelectedComments(
  nodes: VVSNodeType[],
  setNodesWithHistory: React.Dispatch<React.SetStateAction<VVSNodeType[]>>
) {
  const selectedComments = nodes.filter((n) => n.selected && n.type === 'vvs_comment_node');
  if (selectedComments.length === 0) return;
  setNodesWithHistory((nds) => {
    let next = nds;
    for (const comment of selectedComments) {
      const current = next.find((n) => n.id === comment.id);
      if (!current || current.type !== 'vvs_comment_node') continue;
      next = isCommentLocked(current)
        ? unlockCommentMembers(next, comment.id)
        : lockCommentMembers(next, comment.id);
    }
    return next;
  });
}

function snapSelectedCommentsToMembers(
  nodes: VVSNodeType[],
  setNodesWithHistory: React.Dispatch<React.SetStateAction<VVSNodeType[]>>
) {
  const selectedComments = nodes.filter((n) => n.selected && n.type === 'vvs_comment_node');
  if (selectedComments.length === 0) return;
  setNodesWithHistory((nds) => {
    let next = nds;
    for (const comment of selectedComments) {
      next = resizeCommentToFitMembers(next, comment.id);
    }
    return next;
  });
}

function GraphCanvasInner() {
  const { isCanvasActive } = useEditorView();
  const {
    setSelection,
    setSelectedNodeIds,
    setSelectedTreeSymbols,
    selectedTreeSymbols,
    selection,
    activeGraphTab,
    openTabs,
    functions,
    events,
    variables,
    classes,
    activeClassId,
    setActiveClassId,
    graphContainers,
    setFunctions,
    setOpenTabs,
    setCompileState,
    markTabDirty,
    environmentId,
    targetLanguage,
    targetFileExtensions,
    triggerUndo,
    triggerRedo,
    canUndo,
    canRedo,
    undoTrigger,
    redoTrigger,
  } = useProject();

  const { pendingCanvasFocus, clearPendingCanvasFocus, pendingCanvasViewport, clearPendingCanvasViewport, recordCameraDwell } =
    useEditorNavigation();
  const { focusGraphRef, focusFunction, focusClass } = useEditorFocus();
  const { graphChromeMode } = useEditorPanels();
  const coarsePointer = useCoarsePointer();

  const {
    nodes,
    edges,
    onNodesChange,
    onEdgesChange,
    setNodes,
    setEdges,
    setNodesWithHistory,
    setEdgesWithHistory,
    setGraphWithHistory,
  } = useGraphEdit();

  const { getDocuments, patchAllDocuments, pushHistory } = useGraphWorkspace();
  const { addEventWithDefine } = useSymbolLifecycle();

  const classEvents = useMemo(
    () => classScopedSymbols(activeClassId, { variables: [], functions, events }).events,
    [activeClassId, functions, events]
  );
  const spawnVariables = useMemo(
    () =>
      classVisibleSymbols(activeClassId, classes, { variables, functions, events }).variables,
    [activeClassId, classes, variables, functions, events]
  );

  const { screenToFlowPosition, getNode, fitView, getViewport, setViewport } = useReactFlow();

  const getViewportCenterFlow = useCallback(() => {
    const pane =
      typeof document !== 'undefined'
        ? (document.querySelector('.react-flow__renderer') as HTMLElement | null) ??
          (document.querySelector('.react-flow') as HTMLElement | null)
        : null;
    if (!pane) return { x: 0, y: 0 };
    const r = pane.getBoundingClientRect();
    return screenToFlowPosition({
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
    });
  }, [screenToFlowPosition]);

  const getPlacementFlowPosition = useCallback(
    () => resolvePlacementFlowPosition(getViewportCenterFlow()),
    [getViewportCenterFlow]
  );

  const onGraphPointerMove = useCallback(
    (event: React.PointerEvent) => {
      const flow = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      reportGraphPointer(flow, true);
    },
    [screenToFlowPosition]
  );

  const onGraphPointerLeave = useCallback(() => {
    reportGraphPointer(null, false);
  }, []);

  useSyncProjectSelection({
    isCanvasActive,
    setSelection,
    setSelectedNodeIds,
    setSelectedTreeSymbols,
  });

  React.useEffect(() => {
    setSelectedNodeIds([]);
    setSelection((prev) => clearCanvasSelectionKeepTreeSymbol(prev));
  }, [activeGraphTab, setSelection, setSelectedNodeIds]);

  React.useEffect(() => {
    if (!isTreeSymbolSelection(selection.type)) return;
    setNodes((nds) => {
      if (!nds.some((n) => n.selected)) return nds;
      return nds.map((n) => (n.selected ? { ...n, selected: false } : n));
    });
    setSelectedNodeIds([]);
  }, [selection.type, selection.id, setNodes, setSelectedNodeIds]);

  React.useEffect(() => {
    if (selection.type !== 'node') return;
    setSelectedTreeSymbols([]);
  }, [selection.type, selection.id, setSelectedTreeSymbols]);

  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false);

  useEffect(() => {
    const onOpenHelp = () => setShortcutsHelpOpen(true);
    window.addEventListener(OPEN_SHORTCUTS_HELP_EVENT, onOpenHelp);
    return () => window.removeEventListener(OPEN_SHORTCUTS_HELP_EVENT, onOpenHelp);
  }, []);

  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    flowPosition: { x: number; y: number };
    filter?: { pinType: string; lookingFor: 'input' | 'output' };
    pendingConnection?: { nodeId: string; handleId: string; handleType: 'source' | 'target' };
  } | null>(null);

  /** Node edit actions (right-click). Spawn catalog stays in `menu` / NodeContextMenu. */
  const [actionsMenu, setActionsMenu] = useState<{
    x: number;
    y: number;
    flowPosition: { x: number; y: number };
  } | null>(null);

  const [variableMenu, setVariableMenu] = useState<{
    x: number;
    y: number;
    flowPosition: { x: number; y: number };
    variable: GraphVariable;
  } | null>(null);

  const [isDragOverActive, setIsDragOverActive] = useState(false);

  const [functionMenu, setFunctionMenu] = useState<{
    x: number;
    y: number;
    flowPosition: { x: number; y: number };
    func: FunctionSymbol;
    overloadId: string;
  } | null>(null);

  const [eventMenu, setEventMenu] = useState<{
    x: number;
    y: number;
    flowPosition: { x: number; y: number };
    event: ProjectEventDefinition;
  } | null>(null);

  const [classMenu, setClassMenu] = useState<{
    x: number;
    y: number;
    flowPosition: { x: number; y: number };
    cls: ClassSymbol;
  } | null>(null);

  const [containerMenu, setContainerMenu] = useState<{
    x: number;
    y: number;
    flowPosition: { x: number; y: number };
    containerId: string;
    containerName: string;
  } | null>(null);

  const currentClass = useMemo(
    () => activeClass(classes, activeClassId),
    [classes, activeClassId]
  );
  const onActiveClassGraph = isOnClassHomeGraph(activeGraphTab, currentClass);

  const documentsSnapshot = getDocuments() ?? {};
  const functionsMissingDeclare = useMemo(() => {
    if (!onActiveClassGraph || !currentClass) return [];
    return functions.filter(
      (fn) => !hasDefineNodeForFunction(documentsSnapshot, currentClass, fn.id)
    );
  }, [onActiveClassGraph, currentClass, functions, documentsSnapshot]);
  const eventsMissingDeclare = useMemo(() => {
    if (!onActiveClassGraph || !currentClass) return [];
    return classEvents.filter(
      (event) => !hasDefineNodeForEvent(documentsSnapshot, currentClass, event.id)
    );
  }, [onActiveClassGraph, currentClass, classEvents, documentsSnapshot]);
  const variableDeclareExists =
    variableMenu && currentClass
      ? hasDefineNodeForVariable(documentsSnapshot, currentClass, variableMenu.variable.id)
      : false;
  const functionDeclareExists =
    functionMenu && currentClass
      ? hasDefineNodeForFunction(documentsSnapshot, currentClass, functionMenu.func.id)
      : false;
  const eventDeclareExists =
    eventMenu && currentClass
      ? hasDefineNodeForEvent(documentsSnapshot, currentClass, eventMenu.event.id)
      : false;
  const eventHandlerExists =
    eventMenu != null
      ? hasHandlerNodeForEvent(documentsSnapshot, eventMenu.event.id)
      : false;
  const classDeclareExists =
    classMenu != null
      ? hasDefineNodeForClass(documentsSnapshot, classMenu.cls)
      : false;

  const [clipboard, setClipboard] = useState<GraphClipboardPayload | null>(null);

  const [edgeMenu, setEdgeMenu] = useState<{
    x: number;
    y: number;
    edgeId: string;
    flowPosition: { x: number; y: number };
  } | null>(null);

  const focusGraphNode = useCallback(
    (nodeId: string, nodeIds?: string[]) => {
      const ids = nodeIds && nodeIds.length > 0 ? nodeIds : [nodeId];
      const idSet = new Set(ids);
      setNodes((nds) =>
        nds.map((n) => ({
          ...n,
          selected: idSet.has(n.id),
        }))
      );
      setSelection({ type: 'node', id: nodeId });
      setSelectedNodeIds(ids);
      // Defer one frame so selection/layout settle before the camera moves (reduces stutter).
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          focusGraphNodes(fitView, ids);
        });
      });
    },
    [setNodes, setSelection, setSelectedNodeIds, fitView]
  );

  const processedFocusRequestRef = React.useRef<number | null>(null);
  const reactFlowWrapperRef = React.useRef<HTMLDivElement>(null);
  
  React.useEffect(() => {
    // Automatically focus the canvas wrapper when opened
    // so keyboard shortcuts work without clicking the canvas first.
    reactFlowWrapperRef.current?.focus({ preventScroll: true });
  }, [activeGraphTab]);

  const suppressPaneClickRef = React.useRef(false);
  const chainLayoutAnimGenRef = React.useRef(0);
  const chainLayoutAnimRafRef = React.useRef<number | null>(null);
  /** Timestamp of last S that armed layout; 0 = not armed. */
  const chainSArmAtRef = React.useRef(0);
  /** Skip one selection-change clear after S expands the selection. */
  const chainSIgnoreSelectionClearRef = React.useRef(false);
  /** Bumped when layout starts so a pending first-S setNodes expand is dropped. */
  const chainSGenRef = React.useRef(0);
  const selectedNodeIdsKey = nodes
    .filter((n) => n.selected)
    .map((n) => n.id)
    .sort()
    .join('\0');
  const prevSelectedNodeIdsKeyRef = React.useRef(selectedNodeIdsKey);

  const cancelChainLayoutAnimation = useCallback(() => {
    chainLayoutAnimGenRef.current += 1;
    if (chainLayoutAnimRafRef.current != null) {
      cancelAnimationFrame(chainLayoutAnimRafRef.current);
      chainLayoutAnimRafRef.current = null;
    }
  }, []);

  useEffect(() => () => cancelChainLayoutAnimation(), [cancelChainLayoutAnimation]);

  // Stop in-flight layout animation when undo/redo is requested from any UI (menu or shortcuts).
  useEffect(() => {
    if (undoTrigger > 0 || redoTrigger > 0) cancelChainLayoutAnimation();
  }, [undoTrigger, redoTrigger, cancelChainLayoutAnimation]);

  // Clear S→layout arm when the user changes selection some other way (click, A, marquee, …).
  useEffect(() => {
    if (prevSelectedNodeIdsKeyRef.current === selectedNodeIdsKey) return;
    prevSelectedNodeIdsKeyRef.current = selectedNodeIdsKey;
    if (chainSIgnoreSelectionClearRef.current) {
      chainSIgnoreSelectionClearRef.current = false;
      return;
    }
    chainSArmAtRef.current = 0;
  }, [selectedNodeIdsKey]);
  const suppressPaneClickTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Swallow only the immediate post-drop pane click — never the user's next click-away. */
  const suppressNextPaneClick = React.useCallback(() => {
    suppressPaneClickRef.current = true;
    if (suppressPaneClickTimerRef.current) clearTimeout(suppressPaneClickTimerRef.current);
    suppressPaneClickTimerRef.current = setTimeout(() => {
      suppressPaneClickRef.current = false;
      suppressPaneClickTimerRef.current = null;
    }, 100);
  }, []);

  React.useEffect(() => {
    return () => {
      if (suppressPaneClickTimerRef.current) clearTimeout(suppressPaneClickTimerRef.current);
    };
  }, []);

  React.useEffect(() => {
    if (!pendingCanvasFocus || pendingCanvasFocus.graphTab !== activeGraphTab) {
      return;
    }
    if (processedFocusRequestRef.current === pendingCanvasFocus.requestId) return;

    const focusIds =
      pendingCanvasFocus.nodeIds?.length > 0
        ? pendingCanvasFocus.nodeIds
        : [pendingCanvasFocus.nodeId];

    const resolvedFocusIds = focusIds.flatMap((id) => {
      const exactNode = nodes.find((n) => n.id === id);
      if (exactNode) return [id];
      
      const symbolNodes = nodes.filter(
        (n) =>
          n.data.graphBinding?.symbolId === id ||
          n.data.properties?.symbolId === id ||
          n.data.properties?.functionId === id ||
          n.data.properties?.eventId === id ||
          n.data.properties?.variableId === id
      );
      
      const entryNode = symbolNodes.find(
        (n) => n.data.kindId === 'function_entry' || n.data.kindId === 'function_implement'
      );
      if (entryNode) return [entryNode.id];
      
      return symbolNodes.map((n) => n.id);
    });

    if (resolvedFocusIds.length === 0) return;

    processedFocusRequestRef.current = pendingCanvasFocus.requestId;
    focusGraphNode(resolvedFocusIds[0], resolvedFocusIds);
    clearPendingCanvasFocus();
  }, [pendingCanvasFocus, activeGraphTab, nodes, focusGraphNode, clearPendingCanvasFocus]);

  // Convert tree symbol selection into a concrete node focus once the node exists
  const processedTreeSymbolFocusRef = React.useRef<{ type: string; id: string } | null>(null);

  React.useEffect(() => {
    if (!isTreeSymbolSelection(selection.type) || !selection.id) {
      processedTreeSymbolFocusRef.current = null;
      return;
    }

    if (
      processedTreeSymbolFocusRef.current?.type === selection.type &&
      processedTreeSymbolFocusRef.current?.id === selection.id
    ) {
      return;
    }

    let targetNodeId: string | null = null;
    if (selection.type === 'function') {
      const entryNode = nodes.find(
        (n) =>
          (n.data.kindId === 'function_entry' || n.data.kindId === 'function_implement') &&
          (n.data.graphBinding?.symbolId === selection.id ||
            n.data.properties?.symbolId === selection.id ||
            n.data.properties?.functionId === selection.id)
      );
      if (entryNode) targetNodeId = entryNode.id;
    } else if (selection.type === 'event') {
      const entryNode = nodes.find(
        (n) =>
          n.data.kindId === 'event_member_define' &&
          (n.data.graphBinding?.symbolId === selection.id ||
            n.data.properties?.symbolId === selection.id ||
            n.data.properties?.eventId === selection.id)
      );
      if (entryNode) targetNodeId = entryNode.id;
    } else if (selection.type === 'variable') {
      const entryNode = nodes.find(
        (n) =>
          n.data.kindId === 'variable_member_define' &&
          (n.data.graphBinding?.symbolId === selection.id ||
            n.data.properties?.symbolId === selection.id ||
            n.data.properties?.variableId === selection.id)
      );
      if (entryNode) targetNodeId = entryNode.id;
    }

    if (targetNodeId) {
      processedTreeSymbolFocusRef.current = { type: selection.type, id: selection.id };
      dispatchNavigateToNode(activeGraphTab, targetNodeId);
    }
  }, [selection.type, selection.id, nodes, activeGraphTab]);

  const processedViewportRequestRef = React.useRef<number | null>(null);
  const cameraDwellTimerRef = React.useRef<number | null>(null);
  const userCameraGestureRef = React.useRef(false);
  const CAMERA_DWELL_MS = 2000;

  React.useEffect(() => {
    if (!pendingCanvasViewport || pendingCanvasViewport.graphTab !== activeGraphTab) {
      return;
    }
    if (processedViewportRequestRef.current === pendingCanvasViewport.requestId) return;
    processedViewportRequestRef.current = pendingCanvasViewport.requestId;
    const { x, y, zoom } = pendingCanvasViewport.viewport;
    void setViewport({ x, y, zoom }, { duration: 280 });
    clearPendingCanvasViewport();
  }, [
    pendingCanvasViewport,
    activeGraphTab,
    setViewport,
    clearPendingCanvasViewport,
  ]);

  const scheduleCameraDwell = useCallback(() => {
    if (cameraDwellTimerRef.current != null) {
      window.clearTimeout(cameraDwellTimerRef.current);
    }
    cameraDwellTimerRef.current = window.setTimeout(() => {
      cameraDwellTimerRef.current = null;
      const vp = getViewport();
      recordCameraDwell({ x: vp.x, y: vp.y, zoom: vp.zoom });
    }, CAMERA_DWELL_MS);
  }, [getViewport, recordCameraDwell]);

  React.useEffect(() => {
    return () => {
      if (cameraDwellTimerRef.current != null) {
        window.clearTimeout(cameraDwellTimerRef.current);
      }
    };
  }, []);

  const nodeTypes = useMemo(
    () => ({
      vvs_standard_node: VVSNode,
      vvs_comment_node: VVSCommentNode,
      vvs_reroute_node: VVSRerouteNode,
    }),
    []
  );
  const edgeTypes = useMemo(() => ({ vvs_standard_edge: VVSEdge }), []);

  const onConnect = useCallback(
    (params: Connection | Edge) => {
      const attempt = connectionFromReactFlow(params as Connection);
      const result = applyWireConnection(attempt, nodes, edges);
      if ('error' in result) {
        dispatchEditorWarning(wireRejectionMessage(result.error));
        return;
      }
      if (result.chainBreak) {
        dispatchEditorWarning(
          'Flow rewired — previous upstream disconnected. Use a Call node for shared logic.',
          'Flow'
        );
      }
      setEdgesWithHistory(result.edges);
      playAudioCue('wire');
      logActivity('other', 'Connected wire', { group: ACTIVITY_GROUP.wire });
    },
    [nodes, edges, setEdgesWithHistory]
  );

  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, connectionState: unknown) => {
      const state = connectionState as import('@xyflow/react').ConnectionState;
      if (!state.isValid && state.fromNode) {
        const point = connectionEndPoint(event);
        if (!point) return;
        const { x: clientX, y: clientY } = point;
        const flowPosition = screenToFlowPosition({ x: clientX, y: clientY });

        const sourceNode = state.fromNode as unknown as VVSNodeType;
        const pinType = pinTypeFromDragHandle(
          sourceNode,
          state.fromHandle?.id,
          state.fromHandle?.type === 'source' ? 'source' : 'target'
        );

        setMenu({
          x: clientX,
          y: clientY,
          flowPosition,
          filter: {
            pinType,
            lookingFor: state.fromHandle?.type === 'source' ? 'input' : 'output',
          },
          pendingConnection: {
            nodeId: state.fromNode.id,
            handleId: state.fromHandle?.id || '',
            handleType: state.fromHandle?.type === 'source' ? 'source' : 'target',
          },
        });
      }
    },
    [screenToFlowPosition]
  );

  const isValidConnection = useCallback(
    (connection: Connection | Edge) => {
      const attempt = connectionFromReactFlow(connection as Connection);
      return isValidWireConnection(attempt, nodes, edges);
    },
    [nodes, edges]
  );

  /**
   * Right-button pan (U107) still fires contextmenu on mouseup — skip spawn menu only after a
   * real pan. `onMoveStart` alone is too eager (fires on tiny jitter / press), which blocked
   * right-click → nodes menu.
   */
  const suppressPaneContextMenuRef = React.useRef(false);
  const rightPanStartRef = React.useRef<{ x: number; y: number } | null>(null);
  const RIGHT_PAN_SLOP_PX = 6;
  /** Anchor for Shift+click exec-chain range select. */
  const selectionAnchorRef = React.useRef<string | null>(null);

  const openSpawnMenuAt = useCallback(
    (event: React.MouseEvent | MouseEvent) => {
      event.preventDefault();
      const start = rightPanStartRef.current;
      rightPanStartRef.current = null;
      if (suppressPaneContextMenuRef.current) {
        suppressPaneContextMenuRef.current = false;
        return;
      }
      if (start) {
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        if (dx * dx + dy * dy >= RIGHT_PAN_SLOP_PX * RIGHT_PAN_SLOP_PX) {
          return;
        }
      }
      const flowPosition = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      setMenu({ x: event.clientX, y: event.clientY, flowPosition });
    },
    [screenToFlowPosition]
  );

  const onPaneContextMenu = useCallback(
    (event: React.MouseEvent | MouseEvent) => {
      setActionsMenu(null);
      openSpawnMenuAt(event);
    },
    [openSpawnMenuAt]
  );

  /**
   * Node right-click — Node Actions (S / A / wires / clipboard…).
   * Ensures the clicked node is selected; spawn stays on pane / Add node….
   */
  const onNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: VVSNodeType) => {
      event.preventDefault();
      const start = rightPanStartRef.current;
      rightPanStartRef.current = null;
      if (suppressPaneContextMenuRef.current) {
        suppressPaneContextMenuRef.current = false;
        return;
      }
      if (start) {
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        if (dx * dx + dy * dy >= RIGHT_PAN_SLOP_PX * RIGHT_PAN_SLOP_PX) {
          return;
        }
      }
      setMenu(null);
      setEdgeMenu(null);
      setVariableMenu(null);
      setFunctionMenu(null);
      setEventMenu(null);
      setClassMenu(null);
      setContainerMenu(null);
      if (!node.selected) {
        setNodes((nds) => nds.map((n) => ({ ...n, selected: n.id === node.id })));
        setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
        setSelectedNodeIds([node.id]);
        setSelection({ type: 'node', id: node.id });
      }
      const flowPosition = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      setActionsMenu({ x: event.clientX, y: event.clientY, flowPosition });
    },
    [screenToFlowPosition, setNodes, setEdges, setSelectedNodeIds, setSelection]
  );

  const openSpawnAtScreen = useCallback(
    (screen: { x: number; y: number }) => {
      const flowPosition = screenToFlowPosition(screen);
      setActionsMenu(null);
      setEdgeMenu(null);
      setMenu({ x: screen.x, y: screen.y, flowPosition });
    },
    [screenToFlowPosition]
  );

  const openActionsAtScreen = useCallback((screen: { x: number; y: number }) => {
    setMenu(null);
    setEdgeMenu(null);
    setVariableMenu(null);
    setFunctionMenu(null);
    setEventMenu(null);
    setClassMenu(null);
    setContainerMenu(null);
    setActionsMenu({
      x: screen.x,
      y: screen.y,
      flowPosition: screenToFlowPosition(screen),
    });
  }, [screenToFlowPosition]);

  const clearTreeSymbolFocus = useCallback(() => {
    if (!isTreeSymbolSelection(selection.type)) return;
    setSelectedTreeSymbols([]);
    setSelection({ type: 'graph', id: null });
  }, [selection.type, setSelectedTreeSymbols, setSelection]);

  const onPaneClick = useCallback(() => {
    if (suppressPaneClickRef.current) {
      suppressPaneClickRef.current = false;
      return;
    }
    selectionAnchorRef.current = null;
    if (menu) setMenu(null);
    if (actionsMenu) setActionsMenu(null);
    if (variableMenu) setVariableMenu(null);
    if (functionMenu) setFunctionMenu(null);
    if (eventMenu) setEventMenu(null);
    if (classMenu) setClassMenu(null);
    if (containerMenu) setContainerMenu(null);
    if (edgeMenu) setEdgeMenu(null);
    // Clicking empty canvas leaves tree-symbol focus so F frames the graph again.
    clearTreeSymbolFocus();
  }, [
    menu,
    actionsMenu,
    variableMenu,
    functionMenu,
    eventMenu,
    classMenu,
    containerMenu,
    edgeMenu,
    clearTreeSymbolFocus,
  ]);

  /** Pan / zoom drag or node drag — drop Project-tree symbol focus. */
  const onGraphInteractionDragStart = useCallback(() => {
    clearTreeSymbolFocus();
  }, [clearTreeSymbolFocus]);

  /**
   * Plain click: exclusive select + set Shift-range anchor.
   * Shift+click: select all exec-chain nodes between anchor and target (U75-adjacent).
   * Ctrl/Cmd+click: leave to React Flow multi-select.
   */
  const onNodeClick = useCallback(
    (event: React.MouseEvent, node: { id: string }) => {
      if (event.ctrlKey || event.metaKey) return;

      if (event.shiftKey) {
        const anchor =
          selectionAnchorRef.current ??
          nodes.find((n) => n.selected)?.id ??
          null;
        if (anchor && anchor !== node.id) {
          const { nodeIds } = selectExecRangeBetween(anchor, node.id, nodes, edges);
          if (nodeIds.size > 0) {
            setNodes((nds) =>
              nds.map((n) => ({
                ...n,
                selected: nodeIds.has(n.id),
              }))
            );
            setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
            setSelectedNodeIds([...nodeIds]);
            setSelection({ type: 'node', id: node.id });
            return;
          }
        }
        // Not on the same chain — exclusive select the clicked node.
        selectionAnchorRef.current = node.id;
        setSelection({ type: 'node', id: node.id });
        setSelectedNodeIds([node.id]);
        setNodes((nds) =>
          nds.map((n) => ({
            ...n,
            selected: n.id === node.id,
          }))
        );
        return;
      }

      selectionAnchorRef.current = node.id;
      setSelection({ type: 'node', id: node.id });
      setSelectedNodeIds([node.id]);
    },
    [nodes, edges, setNodes, setEdges, setSelection, setSelectedNodeIds]
  );

  const deleteEdgeById = useCallback(
    (edgeId: string) => {
      setEdgesWithHistory((eds) => eds.filter((e) => e.id !== edgeId));
      setEdgeMenu(null);
    },
    [setEdgesWithHistory]
  );

  const insertRerouteOnEdge = useCallback(
    (edgeId: string, position: { x: number; y: number }) => {
      const edge = edges.find((e) => e.id === edgeId);
      if (!edge) {
        setEdgeMenu(null);
        return;
      }
      const { node: rerouteNode, edges: splitEdges } = splitEdgeWithReroute(
        edge as VVSEdgeType,
        position
      );
      setNodesWithHistory((nds) => nds.concat(rerouteNode));
      setEdgesWithHistory((eds) => [
        ...eds.filter((e) => e.id !== edgeId),
        ...splitEdges,
      ]);
      setEdgeMenu(null);
    },
    [edges, setNodesWithHistory, setEdgesWithHistory]
  );

  const onEdgeClick = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      if (event.altKey) {
        deleteEdgeById(edge.id);
        return;
      }
      setEdgeMenu(null);
    },
    [deleteEdgeById]
  );

  const onEdgeContextMenu = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      event.preventDefault();
      const flowPosition = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      setActionsMenu(null);
      setEdgeMenu({
        x: event.clientX,
        y: event.clientY,
        edgeId: edge.id,
        flowPosition,
      });
      setMenu(null);
      setVariableMenu(null);
      setFunctionMenu(null);
      setEventMenu(null);
      setClassMenu(null);
      setContainerMenu(null);
    },
    [screenToFlowPosition]
  );

  const onEdgeDoubleClick = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      event.stopPropagation();
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const wireEdge = edge as VVSEdgeType;
      const { node: rerouteNode, edges: splitEdges } = splitEdgeWithReroute(wireEdge, position);

      setNodesWithHistory((nds) => nds.concat(rerouteNode));
      setEdgesWithHistory((eds) => [
        ...eds.filter((e) => e.id !== edge.id),
        ...splitEdges,
      ]);
    },
    [screenToFlowPosition, setNodesWithHistory, setEdgesWithHistory]
  );

  const handleAddNode = useCallback(
    (template: LibraryNodeTemplate) => {
      if (!menu) return;

      // Bound missing-declare catalog rows: insert Declare via helpers, never call-bind.
      if (currentClass) {
        const documents = getDocuments() ?? {};
        const bound = insertBoundDefineFromCatalogTemplate(documents, template, {
          cls: currentClass,
          functions,
          events: classEvents,
          variables: spawnVariables,
          activeGraphTab,
        });
        if (bound) {
          patchAllDocuments(() => bound);
          const targetNode =
            findMemberDeclareNodeForSymbol(
              bound,
              currentClass,
              template.type === 'event_member_define' ? 'event' : template.type === 'var_define' ? 'variable' : 'function',
              template.graphBinding?.symbolId ??
                template.linkedGraphId ??
                (typeof template.properties?.symbolId === 'string' ? template.properties.symbolId : undefined) ??
                ''
            );
          const targetTabId = targetNode?.tabId ?? activeGraphTab ?? classGraphTabId(currentClass);
          markTabDirty(targetTabId);
          setCompileState('dirty');
          setMenu(null);
          return;
        }
      }

      const defaultInlineValues: Record<string, string | number | boolean> = {};
      if (template.inputs && template.type !== 'native_void_conversion') {
        template.inputs.forEach((input) => {
          if (input.type === 'data_string' || input.type === 'data_any') defaultInlineValues[input.id] = '';
          if (input.type === 'data_number') defaultInlineValues[input.id] = 0;
          if (input.type === 'data_boolean') defaultInlineValues[input.id] = false;
        });
      }

      const kindDef = resolveKind(template.type, template.kindVersion);
      const inputs = template.inputs || kindDef?.inputs || [];
      const outputs = template.outputs || kindDef?.outputs || [];
      const defaultProps = Array.isArray(kindDef?.propertySchema)
        ? defaultPropertiesFromSchema(kindDef.propertySchema)
        : {};

      const baseData = normalizeNodeData({
        label: template.label,
        category: template.category,
        inputs,
        outputs,
        inlineValues: defaultInlineValues,
        kindId: template.type,
        kindVersion: template.kindVersion ?? kindDef?.kindVersion,
        properties: { ...defaultProps, ...(template.properties ?? {}) },
      });

      const newNode: VVSNodeType = {
        id: `node-${Date.now()}`,
        type: 'vvs_standard_node',
        position: menu.flowPosition,
        data: {
          ...baseData,
          resolvedPorts: { inputs: baseData.inputs, outputs: baseData.outputs },
          ...(template.linkedGraphId ? { linkedGraphId: template.linkedGraphId } : {}),
          ...(template.linkKind ? { linkKind: template.linkKind } : {}),
          ...(template.graphBinding ? { graphBinding: template.graphBinding } : {}),
        },
      };

      if (template.linkKind === 'call_function' && template.linkedGraphId) {
        const func = functions.find((f) => f.id === template.linkedGraphId);
        if (func) {
          newNode.data = applyFunctionCallBinding(newNode.data, func);
        }
      }

      if (template.graphBinding?.kind === 'dispatch_event') {
        const event = classEvents.find((e) => e.id === template.graphBinding?.symbolId);
        if (event) {
          newNode.data = applyEventDispatchBinding(newNode.data, event);
        }
      }

      if (template.graphBinding?.kind === 'variable_ref') {
        const variable =
          spawnVariables.find((item) => item.id === template.graphBinding?.symbolId) ??
          variables.find((item) => item.id === template.graphBinding?.symbolId);
        if (variable) {
          const role = template.type === 'variable_set' ? 'set' : 'get';
          newNode.data = applyVariableRefBinding(newNode.data, variable, role);
          newNode.data = {
            ...newNode.data,
            resolvedPorts: { inputs: newNode.data.inputs, outputs: newNode.data.outputs },
          };
        }
      }

      // Auto-bind Return / Entry nodes to the owning function when inside a function graph.
      if (template.type === 'flow_return' || template.type === 'action_return' || template.type === 'function_entry') {
        const parts = activeGraphTab.split('::');
        const funcId = parts[0];
        const overloadIdFromTab = parts[1];
        const func = functions.find((f) => f.id === funcId || f.overloads.some((o) => o.graphTabId === activeGraphTab));
        if (func) {
          const overload = overloadIdFromTab
            ? func.overloads.find((o) => o.id === overloadIdFromTab)
            : func.overloads.find((o) => o.graphTabId === activeGraphTab) ?? func.overloads[0];
          const oid = overload?.id;
          if (template.type === 'flow_return' || template.type === 'action_return') {
            newNode.data = applyFunctionReturnBinding(newNode.data, func, oid);
          } else {
            newNode.data = applyFunctionEntryBinding(newNode.data, func, oid);
          }
          newNode.data = { ...newNode.data, resolvedPorts: { inputs: newNode.data.inputs, outputs: newNode.data.outputs } };
        }
      }

      const crossTarget = resolveCrossGraphTarget(
        activeGraphTab,
        {
          label: template.label,
          linkedGraphId: template.linkedGraphId,
          linkKind: template.linkKind,
        },
        functions,
        []
      );
      if (
        crossTarget &&
        wouldCrossGraphDependencyCycle(
          getDocuments() ?? {},
          functions,
          [],
          activeGraphTab,
          crossTarget.targetGraphId
        )
      ) {
        dispatchEditorWarning('Circular cross-graph reference is not allowed.');
        setMenu(null);
        return;
      }

      let nextEdges = edges;

      if (menu.pendingConnection) {
        const { nodeId, handleId, handleType } = menu.pendingConnection;
        let sourceNodeId = '';
        let targetNodeId = '';
        let sourceHandleId = '';
        let targetHandleId = '';

        if (handleType === 'source') {
          sourceNodeId = nodeId;
          sourceHandleId = handleId;
          targetNodeId = newNode.id;
          const targetPin = findCompatiblePin(
            newNode.data.inputs,
            (menu.filter?.pinType as PinType) || 'data_any',
            'input'
          );
          if (targetPin) targetHandleId = targetPin.id;
        } else {
          targetNodeId = nodeId;
          targetHandleId = handleId;
          sourceNodeId = newNode.id;
          const sourcePin = findCompatiblePin(
            newNode.data.outputs,
            (menu.filter?.pinType as PinType) || 'data_any',
            'output'
          );
          if (sourcePin) sourceHandleId = sourcePin.id;
        }

        if (sourceNodeId && targetNodeId && sourceHandleId && targetHandleId) {
          const attempt = {
            source: sourceNodeId,
            target: targetNodeId,
            sourceHandle: sourceHandleId,
            targetHandle: targetHandleId,
          };
          const result = applyWireConnection(attempt, [...nodes, newNode], edges);
          if ('error' in result) {
            dispatchEditorWarning(wireRejectionMessage(result.error));
          } else {
            nextEdges = result.edges;
          }
        }
      }

      const language = getDocuments()?.[activeGraphTab]?.metadata?.targetLanguage ?? targetLanguage;
      try {
        const native = createNativeControlNodes({ doc: { nodes: [...nodes, newNode], edges: nextEdges }, createdNodeIds: [newNode.id], currentTabId: activeGraphTab, language, functions, documents: getDocuments() ?? {} });
        const created = createPythonNodeSuites(native, [newNode.id], language);
        setGraphWithHistory(`Add ${template.label}`, created.nodes, created.edges);
      } catch (error) {
        dispatchEditorWarning(error instanceof Error ? error.message : String(error));
        return;
      }

      setMenu(null);
    },
    [
      menu,
      setGraphWithHistory,
      targetLanguage,
      nodes,
      edges,
      activeGraphTab,
      functions,
      classEvents,
      spawnVariables,
      variables,
      openTabs,
      getDocuments,
      currentClass,
      patchAllDocuments,
      markTabDirty,
      setCompileState,
    ]
  );

  const spawnDispatchNode = useCallback(
    (
      event: import('@/types/graph').ProjectEventDefinition,
      flowPosition: { x: number; y: number },
      pendingConnection?: {
        nodeId: string;
        handleId: string;
        handleType: 'source' | 'target';
      },
      filterPinType?: PinType
    ) => {
      const boundData = applyEventDispatchBinding(
        {
          label: '',
          category: 'Events',
          inputs: [],
          outputs: [],
          inlineValues: {},
        },
        event
      );

      const newNode: VVSNodeType = {
        id: `node-${Date.now()}`,
        type: 'vvs_standard_node',
        position: flowPosition,
        data: boundData,
      };

      setNodesWithHistory((nds) => [...nds, newNode]);
      setSelection({ type: 'node', id: newNode.id });
      setSelectedNodeIds([newNode.id]);

      if (pendingConnection) {
        const { nodeId, handleId, handleType } = pendingConnection;
        let sourceNodeId = '';
        let targetNodeId = '';
        let sourceHandleId = '';
        let targetHandleId = '';

        if (handleType === 'source') {
          sourceNodeId = nodeId;
          sourceHandleId = handleId;
          targetNodeId = newNode.id;
          const targetPin = findCompatiblePin(
            newNode.data.inputs,
            filterPinType || 'execution',
            'input'
          );
          if (targetPin) targetHandleId = targetPin.id;
        } else {
          targetNodeId = nodeId;
          targetHandleId = handleId;
          sourceNodeId = newNode.id;
          const sourcePin = findCompatiblePin(
            newNode.data.outputs,
            filterPinType || 'execution',
            'output'
          );
          if (sourcePin) sourceHandleId = sourcePin.id;
        }

        if (sourceNodeId && targetNodeId && sourceHandleId && targetHandleId) {
          const attempt = {
            source: sourceNodeId,
            target: targetNodeId,
            sourceHandle: sourceHandleId,
            targetHandle: targetHandleId,
          };
          const result = applyWireConnection(attempt, [...nodes, newNode], edges);
          if ('error' in result) {
            dispatchEditorWarning(wireRejectionMessage(result.error));
          } else {
            setEdgesWithHistory(result.edges);
          }
        }
      }
    },
    [nodes, edges, setNodesWithHistory, setEdgesWithHistory, setSelection, setSelectedNodeIds]
  );

  const handleNewEventHere = useCallback(
    (name: string) => {
      if (!menu || !onActiveClassGraph) return;
      const event = {
        id: createEventId(),
        name,
        parameters: [],
        classId: activeClassId,
      };
      addEventWithDefine(event);
      setSelection({ type: 'event', id: event.id });
      spawnDispatchNode(
        event,
        menu.flowPosition,
        menu.pendingConnection,
        (menu.filter?.pinType as PinType) || 'execution'
      );
      setMenu(null);
    },
    [
      menu,
      onActiveClassGraph,
      activeClassId,
      addEventWithDefine,
      spawnDispatchNode,
      setSelection,
    ]
  );

  const onDragOver = useCallback((event: React.DragEvent) => {
    if (event.dataTransfer.types.includes(TREE_DRAG_MIME.classFolder)) {
      return;
    }
    event.preventDefault();
    if (
      event.dataTransfer.types.includes(FUNCTION_OVERLOAD_DRAG_MIME) ||
      event.dataTransfer.types.includes(EVENT_DRAG_MIME) ||
      event.dataTransfer.types.includes(CLASS_DRAG_MIME) ||
      event.dataTransfer.types.includes(TREE_DRAG_MIME.graphContainer) ||
      event.dataTransfer.types.includes(TREE_DRAG_MIME.variable)
    ) {
      event.dataTransfer.dropEffect = 'copy';
      setIsDragOverActive(true);
      return;
    }
    event.dataTransfer.dropEffect = 'move';
  }, []);

  const onDragLeave = useCallback((event: React.DragEvent) => {
    setIsDragOverActive(false);
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      setIsDragOverActive(false);

      if (
        event.dataTransfer.types.includes(TREE_DRAG_MIME.classFolder) &&
        !event.dataTransfer.types.includes(CLASS_DRAG_MIME)
      ) {
        return;
      }

      const overloadDataStr = event.dataTransfer.getData(FUNCTION_OVERLOAD_DRAG_MIME);
      if (overloadDataStr) {
        try {
          const { functionId, overloadId } = JSON.parse(
            overloadDataStr
          ) as FunctionOverloadDragPayload;
          const func = functions.find((f) => f.id === functionId);
          if (!func) return;

          const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
          suppressNextPaneClick();
          setFunctionMenu({
            x: event.clientX,
            y: event.clientY,
            flowPosition: position,
            func,
            overloadId,
          });
        } catch (e) {
          console.error('Failed to parse dropped function overload', e);
        }
        return;
      }

      const eventDataStr = event.dataTransfer.getData(EVENT_DRAG_MIME);
      if (eventDataStr) {
        try {
          const payload = JSON.parse(eventDataStr) as EventDragPayload;
          const projectEvent = resolveEventForDrop(payload, events);
          if (!projectEvent) return;

          const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
          suppressNextPaneClick();
          setEventMenu({ x: event.clientX, y: event.clientY, flowPosition: position, event: projectEvent });
        } catch (e) {
          console.error('Failed to parse dropped event', e);
        }
        return;
      }

      const variableDataStr = event.dataTransfer.getData(TREE_DRAG_MIME.variable);
      if (variableDataStr) {
        try {
          const variable = JSON.parse(variableDataStr);
          const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
          suppressNextPaneClick();
          setVariableMenu({ x: event.clientX, y: event.clientY, flowPosition: position, variable });
        } catch (e) {
          console.error('Failed to parse dropped variable', e);
        }
        return;
      }

      const containerDataStr = event.dataTransfer.getData(TREE_DRAG_MIME.graphContainer);
      if (containerDataStr) {
        const payload = parseGraphContainerDragPayload(containerDataStr);
        if (!payload) return;
        const container = graphContainers.find((c) => c.id === payload.containerId);
        if (!container) return;
        const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
        setContainerMenu({
          x: event.clientX,
          y: event.clientY,
          flowPosition: position,
          containerId: container.id,
          containerName: container.name,
        });
        return;
      }

      const classDataStr = event.dataTransfer.getData(CLASS_DRAG_MIME);
      if (classDataStr) {
        const payload = parseClassDragPayload(classDataStr);
        if (!payload) return;
        const cls = classes.find((c) => c.id === payload.classId);
        if (!cls) return;
        const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
        suppressNextPaneClick();
        setClassMenu({ x: event.clientX, y: event.clientY, flowPosition: position, cls });
      }
    },
    [classes, events, functions, graphContainers, screenToFlowPosition, suppressNextPaneClick]
  );

  const handleSpawnGraphRef = useCallback(
    (
      options: {
        label: string;
        classId?: string;
        containerId?: string;
        graphTabId?: string;
      },
      flowPosition: { x: number; y: number }
    ) => {
      const newNode: VVSNodeType = {
        id: `node-${Date.now()}`,
        type: 'vvs_standard_node',
        position: flowPosition,
        data: normalizeNodeData(buildGraphRefNodeData(options)),
      };
      setNodesWithHistory((nds) => [...nds, newNode]);
      setClassMenu(null);
      setContainerMenu(null);
    },
    [setNodesWithHistory]
  );

  const handleSpawnEventCall = useCallback(
    (event: ProjectEventDefinition, flowPosition: { x: number; y: number }) => {
      spawnDispatchNode(event, flowPosition);
      setEventMenu(null);
    },
    [spawnDispatchNode]
  );

  const handleDeclareEvent = useCallback(
    (event: ProjectEventDefinition, focusAfter = false) => {
      const cls = activeClass(classes, activeClassId);
      if (!cls) return;
      const documents = getDocuments() ?? {};
      if (hasDefineNodeForEvent(documents, cls, event.id)) {
        if (focusAfter) {
          const target = findMemberDeclareNodeForSymbol(documents, cls, 'event', event.id);
          if (target) dispatchNavigateToNode(target.tabId, target.nodeId);
        }
        setEventMenu(null);
        return;
      }
      const next = insertDefineNodeForEvent(documents, cls, event, activeGraphTab);
      patchAllDocuments(() => next);
      
      const targetNode = findMemberDeclareNodeForSymbol(next, cls, 'event', event.id);
      const targetTabId = targetNode?.tabId ?? activeGraphTab ?? classGraphTabId(cls);
      
      markTabDirty(targetTabId);
      setCompileState('dirty');
      if (focusAfter) {
        if (targetNode) dispatchNavigateToNode(targetNode.tabId, targetNode.nodeId);
      }
      setEventMenu(null);
    },
    [
      classes,
      activeClassId,
      getDocuments,
      patchAllDocuments,
      markTabDirty,
      setCompileState,
      activeGraphTab,
    ]
  );

  const handleSpawnFunctionCall = useCallback(
    (func: FunctionSymbol, overloadId: string, flowPosition: { x: number; y: number }) => {
      const boundData = applyFunctionCallBinding(
        {
          label: '',
          category: 'Project',
          inputs: [],
          outputs: [],
          inlineValues: {},
        },
        func,
        overloadId
      );

      const crossTarget = resolveCrossGraphTarget(
        activeGraphTab,
        {
          label: boundData.label,
          linkedGraphId: func.id,
          linkKind: 'call_function',
        },
        functions,
        []
      );
      if (
        crossTarget &&
        wouldCrossGraphDependencyCycle(
          getDocuments() ?? {},
          functions,
          [],
          activeGraphTab,
          crossTarget.targetGraphId
        )
      ) {
        dispatchEditorWarning('Circular cross-graph reference is not allowed.');
        setFunctionMenu(null);
        return;
      }

      const newNode: VVSNodeType = {
        id: `node-${Date.now()}`,
        type: 'vvs_standard_node',
        position: flowPosition,
        data: boundData,
      };
      setNodesWithHistory((nds) => [...nds, newNode]);
      setFunctionMenu(null);
    },
    [activeGraphTab, functions, getDocuments, setNodesWithHistory]
  );

  const handleDeclareVariable = useCallback(
    (variable: GraphVariable) => {
      const cls = activeClass(classes, activeClassId);
      if (!cls) return;
      const documents = getDocuments() ?? {};
      if (hasDefineNodeForVariable(documents, cls, variable.id)) {
        setVariableMenu(null);
        return;
      }
      const next = insertDefineNodeForVariable(documents, cls, variable, activeGraphTab);
      patchAllDocuments(() => next);
      
      const targetNode = findMemberDeclareNodeForSymbol(next, cls, 'variable', variable.id);
      const targetTabId = targetNode?.tabId ?? activeGraphTab ?? classGraphTabId(cls);
      
      markTabDirty(targetTabId);
      setCompileState('dirty');
      setVariableMenu(null);
    },
    [
      classes,
      activeClassId,
      getDocuments,
      patchAllDocuments,
      markTabDirty,
      setCompileState,
      activeGraphTab,
    ]
  );

  const handleDeclareFunction = useCallback(
    (func: FunctionSymbol) => {
      const cls = activeClass(classes, activeClassId);
      if (!cls) return;
      const documents = getDocuments() ?? {};
      if (hasDefineNodeForFunction(documents, cls, func.id)) {
        setFunctionMenu(null);
        return;
      }
      const next = insertDefineNodeForFunction(documents, cls, func, activeGraphTab);
      patchAllDocuments(() => next);
      
      const targetNode = findMemberDeclareNodeForSymbol(next, cls, 'function', func.id);
      const targetTabId = targetNode?.tabId ?? activeGraphTab ?? classGraphTabId(cls);
      
      markTabDirty(targetTabId);
      setCompileState('dirty');
      setFunctionMenu(null);
    },
    [
      classes,
      activeClassId,
      getDocuments,
      patchAllDocuments,
      markTabDirty,
      setCompileState,
      activeGraphTab,
    ]
  );

  const handleDefineFunction = useCallback(
    (func: FunctionSymbol, overloadId: string, flowPosition?: { x: number; y: number }) => {
      const overload = resolveOverloadForCall(func, overloadId);
      const tabId = overload.graphTabId ?? func.id;
      const documents = getDocuments() ?? {};
      const cls = func.classId ? classes.find(cls => cls.id === func.classId) : activeClass(classes, activeClassId);
      const existing = findImplementNodeForFunction(documents, func.id);

      if (existing) {
        focusFunction(func, tabId);
        dispatchNavigateToNode(existing.tabId, existing.nodeId);
        setFunctionMenu(null);
        return;
      }

      if (cls) {
        // Always place Define on the member chain (1:1 placement order) — drop position is visual only.
        let next: Record<string, import('@/lib/graphDefaults').GraphDocument>;
        try { next = insertImplementNodeForFunction(documents, cls, func, activeGraphTab, { targetLanguage, targetFileExtensions }, flowPosition); }
        catch (error) { dispatchEditorWarning(error instanceof Error ? error.message : 'Function Define could not be created.'); return; }
        pushHistory(`Define ${func.name}`);
        patchAllDocuments(() => next, { preserveHistory: true });
        const placed = findImplementNodeForFunction(next, func.id);
        if (placed) {
          markTabDirty(placed.tabId);
          setCompileState('dirty');
          setSelection({ type: 'node', id: placed.nodeId });
          setSelectedNodeIds([placed.nodeId]);
        }
      } else {
        dispatchEditorWarning('Function Define requires its actual indexed owner.');
        return;
      }

      focusFunction(func, tabId);
      const entryId = findGraphEntryNodeId(getDocuments() ?? {}, tabId);
      if (entryId) dispatchNavigateToNode(tabId, entryId);
      setFunctionMenu(null);
    },
    [
      focusFunction,
      getDocuments,
      patchAllDocuments,
      pushHistory,
      targetLanguage,
      targetFileExtensions,
      setSelection,
      setSelectedNodeIds,
      markTabDirty,
      setCompileState,
      activeGraphTab,
      classes,
      activeClassId,
    ]
  );

  const handleDefineEvent = useCallback(
    (event: ProjectEventDefinition, flowPosition: { x: number; y: number }) => {
      const documents = getDocuments() ?? {};
      const existing = findHandlerNodeForEvent(documents, event.id);
      if (existing) {
        dispatchNavigateToNode(existing.tabId, existing.nodeId);
        setEventMenu(null);
        return;
      }

      const nodeId = `node-${Date.now()}`;
      const newNode: VVSNodeType = {
        id: nodeId,
        type: 'vvs_standard_node',
        position: flowPosition,
        data: normalizeNodeData(buildEventNodeData(event, 'define')),
      };
      const language = getDocuments()?.[activeGraphTab]?.metadata?.targetLanguage ?? targetLanguage;
      const native = createNativeControlNodes({ doc: { nodes: [...nodes, newNode], edges }, createdNodeIds: [nodeId], currentTabId: activeGraphTab, language, functions, documents: getDocuments() ?? {} });
      const created = createPythonNodeSuites(native, [nodeId], language);
      setGraphWithHistory(`Define ${event.name}`, created.nodes, created.edges);
      setSelection({ type: 'node', id: nodeId });
      setSelectedNodeIds([nodeId]);
      setEventMenu(null);
    },
    [getDocuments, activeGraphTab, targetLanguage, functions, nodes, edges, setGraphWithHistory, setSelection, setSelectedNodeIds]
  );

  const handleDeclareClass = useCallback(
    (cls: ClassSymbol) => {
      const documents = getDocuments() ?? {};
      if (hasDefineNodeForClass(documents, cls)) {
        setClassMenu(null);
        return;
      }
      const next = insertClassDefineNode(documents, cls, activeGraphTab, targetLanguage);
      patchAllDocuments(() => next);
      
      const targetTabId = activeGraphTab ?? classGraphTabId(cls);
      markTabDirty(targetTabId);
      setCompileState('dirty');
      setActiveClassId(cls.id);
      setSelection({ type: 'class', id: cls.id });
      setClassMenu(null);
    },
    [
      getDocuments,
      patchAllDocuments,
      markTabDirty,
      setCompileState,
      setActiveClassId,
      activeGraphTab,
      targetLanguage,
      setSelection,
    ]
  );

  const handleOpenClassGraph = useCallback(
    (cls: ClassSymbol) => {
      focusClass(cls);
      setClassMenu(null);
    },
    [focusClass]
  );

  const handleSpawnVariableNode = useCallback(
    (
      type: 'Get' | 'Set',
      variable: GraphVariable,
      flowPosition: { x: number; y: number }
    ) => {
      if (type === 'Set' && variable.flags?.readonly) {
        dispatchEditorWarning(`Variable "${variable.name}" is read-only — use Get only.`);
        setVariableMenu(null);
        return;
      }

      const role = type === 'Get' ? 'get' : 'set';
      const empty = {
        label: '',
        category: 'Variables',
        inputs: [],
        outputs: [],
        inlineValues: {},
      };
      const data = applyVariableRefBinding(empty, variable, role);
      if (type === 'Set') {
        data.inlineValues = {
          val:
            typeof variable.defaultValue === 'string' ||
            typeof variable.defaultValue === 'number' ||
            typeof variable.defaultValue === 'boolean'
              ? variable.defaultValue
              : 0,
        };
      }

      const newNode: VVSNodeType = {
        id: `node-${Date.now()}`,
        type: 'vvs_standard_node',
        position: flowPosition,
        data,
      };
      setNodesWithHistory((nds) => nds.concat(newNode));
      setVariableMenu(null);
    },
    [setNodesWithHistory]
  );

  const pastePayload = useCallback(
    (payload: GraphClipboardPayload) => {
      const target = getPlacementFlowPosition();
      const placed = offsetNodesToTarget(payload.nodes, target);
      const newNodes = placed.map((n) => ({
        ...n,
        id: `${n.type}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        selected: true,
        parentId: undefined,
        expandParent: undefined,
      }));
      const idMap = new Map(payload.nodes.map((n, i) => [n.id, newNodes[i]!.id]));
      const newEdges = payload.edges.map((e, i) => ({
        ...e,
        id: createUniqueEdgeId(
          idMap.get(e.source) || e.source,
          idMap.get(e.target) || e.target,
          { index: i }
        ),
        source: idMap.get(e.source) || e.source,
        target: idMap.get(e.target) || e.target,
        selected: true,
      }));
      setNodesWithHistory((nds) => [...nds.map((n) => ({ ...n, selected: false })), ...newNodes]);
      setEdgesWithHistory((eds) => [...eds.map((e) => ({ ...e, selected: false })), ...newEdges]);
      flashPlacementHighlight(
        newNodes.map((n) => n.id),
        activeGraphTab
      );
    },
    [setNodesWithHistory, setEdgesWithHistory, getPlacementFlowPosition, activeGraphTab]
  );

  const handleCopy = useCallback((options?: { log?: boolean }) => {
    const selectedNodes = nodes.filter((n) => n.selected);
    const selectedEdges = edges.filter(
      (e) =>
        selectedNodes.some((n) => n.id === e.source) &&
        selectedNodes.some((n) => n.id === e.target)
    );
    if (selectedNodes.length === 0) return;
    const payload: GraphClipboardPayload = { version: 1, nodes: selectedNodes, edges: selectedEdges };
    setClipboard(payload);
    void writeSystemGraphClipboard(selectedNodes, selectedEdges);
    if (options?.log !== false) {
      logActivity('other', `Copied ${selectedNodes.length} node(s)`, {
        group: ACTIVITY_GROUP.clipboard,
      });
    }
  }, [nodes, edges]);

  const handlePaste = useCallback(async () => {
    const systemPayload = await readSystemGraphClipboard();
    if (systemPayload) {
      setClipboard(systemPayload);
      pastePayload(systemPayload);
      logActivity('other', `Pasted ${systemPayload.nodes.length} node(s)`, {
        group: ACTIVITY_GROUP.clipboard,
      });
      return;
    }
    if (clipboard) {
      pastePayload(clipboard);
      logActivity('other', `Pasted ${clipboard.nodes.length} node(s)`, {
        group: ACTIVITY_GROUP.clipboard,
      });
    }
  }, [clipboard, pastePayload]);

  const handleDuplicate = useCallback(() => {
    const selectedNodes = nodes.filter((n) => n.selected);
    if (selectedNodes.length === 0) return;
    const selectedEdges = edges.filter(
      (e) =>
        selectedNodes.some((n) => n.id === e.source) &&
        selectedNodes.some((n) => n.id === e.target)
    );
    const target = getPlacementFlowPosition();
    const placed = offsetNodesToTarget(selectedNodes, target);
    const newNodes = placed.map((n) => ({
      ...n,
      id: `${n.type}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      selected: true,
      parentId: undefined,
      expandParent: undefined,
    }));
    const idMap = new Map(selectedNodes.map((n, i) => [n.id, newNodes[i]!.id]));
    const newEdges = selectedEdges.map((e, i) => ({
      ...e,
      id: createUniqueEdgeId(idMap.get(e.source)!, idMap.get(e.target)!, { index: i }),
      source: idMap.get(e.source)!,
      target: idMap.get(e.target)!,
      selected: true,
    }));
    setNodesWithHistory((nds) => [...nds.map((n) => ({ ...n, selected: false })), ...newNodes]);
    setEdgesWithHistory((eds) => [...eds, ...newEdges]);
    flashPlacementHighlight(
      newNodes.map((n) => n.id),
      activeGraphTab
    );
    logActivity('other', `Duplicated ${selectedNodes.length} node(s)`, {
      group: ACTIVITY_GROUP.clipboard,
    });
  }, [
    nodes,
    edges,
    setNodesWithHistory,
    setEdgesWithHistory,
    getPlacementFlowPosition,
    activeGraphTab,
  ]);

  const handleCut = useCallback(() => {
    const cutCount = nodes.filter((n) => n.selected).length;
    handleCopy({ log: false });
    setNodesWithHistory((nds) =>
      normalizeParenting(pruneCommentMembership(nds.filter((n) => !n.selected)))
    );
    setEdgesWithHistory((eds) =>
      eds.filter((edge) => !nodes.find((n) => n.selected && (n.id === edge.source || n.id === edge.target)))
    );
    if (cutCount > 0) {
      logActivity('other', `Cut ${cutCount} node(s)`, { group: ACTIVITY_GROUP.clipboard });
    }
  }, [handleCopy, nodes, setNodesWithHistory, setEdgesWithHistory]);

  React.useEffect(() => {
    const handleFunctionRenamed = (event: Event) => {
      const { func } = (event as CustomEvent<{ func: import('@/types/graph').FunctionSymbol }>).detail;
      setNodesWithHistory((nds) => nds.map((n) => {
        const matched = resolveFunctionForNode(n.data, [func]);
        if (!matched || matched.id !== func.id) return n;
        return syncNodeForFunction(n, func, activeGraphTab);
      }) as VVSNodeType[]);
    };
    window.addEventListener(FUNCTION_RENAMED_EVENT, handleFunctionRenamed);
    return () => window.removeEventListener(FUNCTION_RENAMED_EVENT, handleFunctionRenamed);
  }, [setNodesWithHistory]);

  const handleDeleteSelection = useCallback(() => {
    const selectedEdgeIds = new Set(edges.filter((edge) => edge.selected).map((edge) => edge.id));
    const selectedNodeIds = new Set(nodes.filter((node) => node.selected).map((node) => node.id));
    if (selectedEdgeIds.size === 0 && selectedNodeIds.size === 0) return;

    const nextEdges = edges.filter(
      (edge) => !selectedEdgeIds.has(edge.id) && !selectedNodeIds.has(edge.source) && !selectedNodeIds.has(edge.target)
    );
    const nextNodes = normalizeParenting(pruneCommentMembership(nodes.filter((node) => !node.selected)));
    setGraphWithHistory('Delete selection', nextNodes, nextEdges);
    playAudioCue('delete');
    const parts: string[] = [];
    if (selectedNodeIds.size) parts.push(`${selectedNodeIds.size} node${selectedNodeIds.size === 1 ? '' : 's'}`);
    if (selectedEdgeIds.size) parts.push(`${selectedEdgeIds.size} wire${selectedEdgeIds.size === 1 ? '' : 's'}`);
    logActivity('other', `Deleted ${parts.join(' · ')}`, { group: ACTIVITY_GROUP.clipboard });
  }, [nodes, edges, setGraphWithHistory]);

  const handleDisconnectSelection = useCallback(() => {
    const selectedEdgeIds = new Set(edges.filter((edge) => edge.selected).map((edge) => edge.id));
    const selectedNodeIds = new Set(nodes.filter((node) => node.selected).map((node) => node.id));
    if (selectedEdgeIds.size === 0 && selectedNodeIds.size === 0) return;

    setEdgesWithHistory((eds) =>
      eds.filter((edge) => {
        if (selectedEdgeIds.has(edge.id)) return false;
        if (selectedNodeIds.has(edge.source) || selectedNodeIds.has(edge.target)) return false;
        return true;
      })
    );
  }, [nodes, edges, setEdgesWithHistory]);

  const handleAutoConnectSelection = useCallback(() => {
    const selected = nodes.filter((node) => node.selected);
    const result = autoConnectTwoNodes(selected, nodes, edges);
    if (!result.ok) {
      if (result.reason === 'need_two_nodes') {
        dispatchEditorWarning('Select exactly two nodes to auto-connect.', 'Wire');
      } else if (result.reason === 'no_compatible_pins') {
        dispatchEditorWarning('No compatible pins between the selected nodes.', 'Wire');
      }
      return;
    }
    setEdgesWithHistory(result.edges);
  }, [nodes, edges, setEdgesWithHistory]);

  const handleFocusSelection = useCallback(() => {
    const selectedNodes = nodes.filter((node) => node.selected);
    if (selectedNodes.length === 0) {
      if (nodes.length === 0) return;
      // F with nothing selected — gentle fit-all (clamped zoom), not a hard snap.
      fitAllGraphNodes(fitView);
      return;
    }
    focusGraphNodes(
      fitView,
      selectedNodes.map((node) => node.id)
    );
  }, [nodes, fitView]);

  const openSettledTabRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    // One settle per tab visit. Pending node focus owns the camera — do not open-fit after it.
    if (pendingCanvasFocus?.graphTab === activeGraphTab) {
      openSettledTabRef.current = activeGraphTab;
      return;
    }
    if (openSettledTabRef.current === activeGraphTab) return;
    if (nodes.length === 0) return;
    openSettledTabRef.current = activeGraphTab;
    const id = window.requestAnimationFrame(() => {
      openGraphCamera(fitView);
    });
    return () => window.cancelAnimationFrame(id);
  }, [activeGraphTab, nodes.length, pendingCanvasFocus, fitView]);

  const handleSelectAll = useCallback(() => {
    setNodes((nds) => nds.map((n) => ({ ...n, selected: true })));
    setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
  }, [setNodes, setEdges]);

  const handleSelectSimilar = useCallback(() => {
    const primary = nodes.find((n) => n.selected);
    if (!primary) return;

    setNodes((nds) =>
      nds.map((n) => ({
        ...n,
        selected: nodesMatchSimilarity(primary, n),
      }))
    );
    setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
  }, [nodes, setNodes, setEdges]);

  /**
   * U75 S S — resolve downstream from selection (S), then lane-topo layout; leave selected.
   * Undoable via setNodesWithHistory. Optionally animates when animateChainLayout is on.
   */
  const handleLayoutSelectedChains = useCallback(() => {
    chainSArmAtRef.current = 0;
    chainSGenRef.current += 1;
    const seedIds = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
    if (seedIds.size === 0) return;
    const { nodeIds } = selectDownstreamFromSelection(seedIds, nodes, edges);
    if (nodeIds.size === 0) return;
    const positions = layoutSelectedExecChains({
      nodes,
      edges,
      selectedIds: nodeIds,
      attributeDirection: readUiPreference('chainAttributeDirection'),
    });
    setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));

    cancelChainLayoutAnimation();

    if (!readUiPreference('animateChainLayout') || positions.size === 0) {
      setNodesWithHistory((nds) => applyLayoutPositionsToNodes(nds, positions, nodeIds));
      return;
    }

    const from = captureAbsolutePositions(nodes, positions.keys());
    const step = readUiPreference('stepAnimateChainLayout');
    const steps = step ? orderLayoutStepsByColumn(positions) : null;
    const { stepDurationMs, staggerMs } = stepAnimateTiming(
      readUiPreference('stepAnimateChainLayoutSpeed')
    );
    // Checkpoint pre-layout for undo, then animate with setNodes.
    setNodesWithHistory((nds) => nds);
    const gen = chainLayoutAnimGenRef.current;
    const startedAt = performance.now();

    const tick = (now: number) => {
      if (gen !== chainLayoutAnimGenRef.current) return;
      const elapsed = now - startedAt;

      if (steps && steps.length > 0) {
        const { positions: frame, done } = lerpChainLayoutPositionsStepped(
          from,
          positions,
          steps,
          elapsed,
          stepDurationMs,
          staggerMs
        );
        setNodes((nds) => applyLayoutPositionsToNodes(nds, frame, nodeIds));
        if (!done) {
          chainLayoutAnimRafRef.current = requestAnimationFrame(tick);
        } else {
          chainLayoutAnimRafRef.current = null;
        }
        return;
      }

      const u = Math.min(1, elapsed / CHAIN_LAYOUT_ANIM_MS);
      const eased = easeOutCubic(u);
      const frame = u >= 1 ? positions : lerpChainLayoutPositions(from, positions, eased);
      setNodes((nds) => applyLayoutPositionsToNodes(nds, frame, nodeIds));
      if (u < 1) {
        chainLayoutAnimRafRef.current = requestAnimationFrame(tick);
      } else {
        chainLayoutAnimRafRef.current = null;
      }
    };
    chainLayoutAnimRafRef.current = requestAnimationFrame(tick);
  }, [nodes, edges, setNodesWithHistory, setNodes, setEdges, cancelChainLayoutAnimation]);

  const handleLayoutSelectedChainsRef = useLatestRef(handleLayoutSelectedChains);

  /**
   * U75 S — select selection + forward exec reachability (not upstream).
   * Second S within CHAIN_LAYOUT_SECOND_S_MS (while armed) runs layout instead.
   * Menus pass allowLayoutArm: false so they only expand selection.
   */
  const handleSelectChainDownstream = useCallback(
    (opts?: { allowLayoutArm?: boolean }) => {
      const allowLayoutArm = opts?.allowLayoutArm !== false;
      const now = performance.now();
      const armed =
        allowLayoutArm &&
        chainSArmAtRef.current > 0 &&
        now - chainSArmAtRef.current <= CHAIN_LAYOUT_SECOND_S_MS;
      if (armed) {
        handleLayoutSelectedChainsRef.current();
        return;
      }

      const selectedIds = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
      if (selectedIds.size === 0) return;
      const { nodeIds } = selectDownstreamFromSelection(selectedIds, nodes, edges);
      if (nodeIds.size === 0) return;
      chainSArmAtRef.current = allowLayoutArm ? now : 0;
      const selectionChanges =
        selectedIds.size !== nodeIds.size || [...selectedIds].some((id) => !nodeIds.has(id));
      if (selectionChanges) chainSIgnoreSelectionClearRef.current = true;
      const gen = chainSGenRef.current;
      setNodes((nds) => {
        if (gen !== chainSGenRef.current) return nds;
        return nds.map((n) => ({ ...n, selected: nodeIds.has(n.id) }));
      });
      setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
    },
    [nodes, edges, setNodes, setEdges, handleLayoutSelectedChainsRef]
  );

  /** U75 A — expand to full undirected exec chains. */
  const handleSelectChainFull = useCallback(() => {
    chainSArmAtRef.current = 0;
    const selectedIds = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
    if (selectedIds.size === 0) return;
    const { nodeIds } = expandToFullChains(selectedIds, nodes, edges);
    if (nodeIds.size === 0) return;
    setNodes((nds) => nds.map((n) => ({ ...n, selected: nodeIds.has(n.id) })));
    setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
  }, [nodes, edges, setNodes, setEdges]);

  const openSpawnMenu = useCallback(() => {
    const x = window.innerWidth / 2;
    const y = window.innerHeight / 2;
    const flowPosition = screenToFlowPosition({ x, y });
    setMenu({ x, y, flowPosition });
  }, [screenToFlowPosition]);

  const handleExtractToFunction = useCallback(() => {
    const result = extractSelectionToFunction(nodes, edges, {
      classId: currentClass?.id,
    });
    if ('error' in result) {
      dispatchEditorWarning(result.error, 'Extract');
      return;
    }
    pushHistory(`Extract to function ${result.func.name}`);
    setFunctions((prev) => [...prev, result.func]);
    setOpenTabs((prev) => (prev.some((t) => t.id === result.tab.id) ? prev : [...prev, result.tab]));
    const documents = getDocuments() ?? {};
    const next = applyExtractSelectionToDocuments(documents, result, activeGraphTab, {
      cls: currentClass ?? undefined,
    });
    patchAllDocuments(() => next, { preserveHistory: true });
    markTabDirty(activeGraphTab);
    markTabDirty(result.tab.id);
    setCompileState('dirty');
    dispatchEditorWarning(`Extracted "${result.func.name}" — call node inserted.`, 'Extract');
  }, [
    nodes,
    edges,
    currentClass,
    setFunctions,
    setOpenTabs,
    getDocuments,
    patchAllDocuments,
    pushHistory,
    markTabDirty,
    activeGraphTab,
    setCompileState,
  ]);

  const graphActionHandlersRef = useLatestRef({
    nodes,
    handleCopy,
    handlePaste,
    handleCut,
    handleDuplicate,
    handleDeleteSelection,
    handleDisconnectSelection,
    handleAutoConnectSelection,
    handleFocusSelection,
    handleSelectAll,
    handleSelectSimilar,
    handleSelectChainDownstream,
    handleSelectChainFull,
    handleLayoutSelectedChains,
    fitView,
    setNodesWithHistory,
    handleExtractToFunction,
  });

  // Stable listener — avoid unsubscribing between rapid S S while `nodes` churns.
  React.useEffect(() => {
    const handleGraphAction = (event: Event) => {
      const detail = (event as CustomEvent<{ action: GraphAction; allowLayoutArm?: boolean }>)
        .detail;
      const action = detail?.action;
      const h = graphActionHandlersRef.current;
      if (action === 'copy') h.handleCopy();
      if (action === 'paste') void h.handlePaste();
      if (action === 'cut') h.handleCut();
      if (action === 'duplicate') h.handleDuplicate();
      if (action === 'delete-selection') h.handleDeleteSelection();
      if (action === 'disconnect-selection') h.handleDisconnectSelection();
      if (action === 'auto-connect-selection') h.handleAutoConnectSelection();
      if (action === 'focus-selection') h.handleFocusSelection();
      if (action === 'zoom-fit') fitAllGraphNodes(h.fitView);
      if (action === 'group-comment') wrapSelectionInComment(h.nodes, h.setNodesWithHistory);
      if (action === 'ungroup-comment') ungroupSelectionInComment(h.nodes, h.setNodesWithHistory);
      if (action === 'toggle-comment-lock') toggleLockOnSelectedComments(h.nodes, h.setNodesWithHistory);
      if (action === 'snap-comment-members') snapSelectedCommentsToMembers(h.nodes, h.setNodesWithHistory);
      if (action === 'extract-function') h.handleExtractToFunction();
      if (action === 'select-all') h.handleSelectAll();
      if (action === 'select-similar') h.handleSelectSimilar();
      if (action === 'select-chain-downstream') {
        h.handleSelectChainDownstream({ allowLayoutArm: detail?.allowLayoutArm });
      }
      if (action === 'select-chain-full') h.handleSelectChainFull();
      if (action === 'layout-selected-chains') h.handleLayoutSelectedChains();
    };
    window.addEventListener('vvs:graph-action', handleGraphAction);
    return () => window.removeEventListener('vvs:graph-action', handleGraphAction);
  }, [graphActionHandlersRef]);

  useGraphKeyboardShortcuts({
    onUndo: triggerUndo,
    onRedo: triggerRedo,
    canUndo,
    canRedo,
    onSpawnMenu: openSpawnMenu,
    onToggleHelp: () => setShortcutsHelpOpen((open) => !open),
    isHelpOpen: shortcutsHelpOpen,
    nodeSearchQueryFromSelection: () => {
      // Project tree multi-select → match any symbol name.
      if (selectedTreeSymbols.length > 0) {
        const names: string[] = [];
        for (const key of selectedTreeSymbols) {
          if (key.kind === 'function') {
            const n = functions.find((f) => f.id === key.id)?.name;
            if (n) names.push(n);
          } else if (key.kind === 'event') {
            const n = events.find((e) => e.id === key.id)?.name;
            if (n) names.push(n);
          } else if (key.kind === 'variable') {
            const n = variables.find((v) => v.id === key.id)?.name;
            if (n) names.push(n);
          } else if (key.kind === 'class') {
            const n = classes.find((c) => c.id === key.id)?.name;
            if (n) names.push(n);
          } else if (key.kind === 'graph') {
            const n = graphContainers.find((c) => c.id === key.id)?.name;
            if (n) names.push(n);
          }
        }
        if (names.length === 1) return names[0];
        if (names.length > 1) return names;
      }

      if (isTreeSymbolSelection(selection.type) && selection.id) {
        if (selection.type === 'function') {
          return functions.find((f) => f.id === selection.id)?.name;
        }
        if (selection.type === 'event') {
          return events.find((e) => e.id === selection.id)?.name;
        }
        if (selection.type === 'variable') {
          return variables.find((v) => v.id === selection.id)?.name;
        }
        if (selection.type === 'class') {
          return classes.find((c) => c.id === selection.id)?.name;
        }
      }

      // Canvas multi-select → match any selected node label.
      const selected = nodes.filter(
        (n) =>
          n.selected &&
          (n.type === 'vvs_standard_node' || n.type === 'vvs_comment_node')
      );
      if (selected.length === 0) return undefined;
      const labels = [
        ...new Set(
          selected
            .map((n) => (n.data.label || '').trim())
            .filter(Boolean)
        ),
      ];
      if (labels.length === 0) return undefined;
      if (labels.length === 1) return labels[0];
      return labels;
    },
  });

  const onNodeDoubleClick = useCallback(
    (_: React.MouseEvent, node: VVSNodeType) => {
      if (isGraphRefNode(node.data)) {
        focusGraphRef(node.data);
        return;
      }
      const nestedId = nestedGraphIdForNode(node.data);
      if (!nestedId) return;
      const entryId = findGraphEntryNodeId(getDocuments() ?? {}, nestedId);
      if (!entryId) return;
      dispatchNavigateToNode(nestedId, entryId);
    },
    [focusGraphRef, getDocuments]
  );

  React.useEffect(() => {
    const onSpawnEventNode = (event: Event) => {
      const detail = (event as CustomEvent<{ eventId: string; role: 'define' | 'dispatch' }>).detail;
      const projectEvent = events.find((e) => e.id === detail.eventId);
      if (!projectEvent || (detail.role !== 'define' && detail.role !== 'dispatch')) return;

      const pane = document.querySelector('.react-flow');
      const bounds = pane?.getBoundingClientRect();
      const x = bounds ? bounds.left + bounds.width / 2 : window.innerWidth / 2;
      const y = bounds ? bounds.top + bounds.height / 2 : window.innerHeight / 2;
      const flowPosition = screenToFlowPosition({ x, y });
      const nodeId = `node-${Date.now()}`;
      const newNode: VVSNodeType = {
        id: nodeId,
        type: 'vvs_standard_node',
        position: flowPosition,
        data: buildEventNodeData(projectEvent, detail.role),
      };
      const language = getDocuments()?.[activeGraphTab]?.metadata?.targetLanguage ?? targetLanguage;
      const native = createNativeControlNodes({ doc: { nodes: [...nodes, newNode], edges }, createdNodeIds: [nodeId], currentTabId: activeGraphTab, language, functions, documents: getDocuments() ?? {} });
      const created = createPythonNodeSuites(native, [nodeId], language);
      setGraphWithHistory(`Add ${newNode.data.label}`, created.nodes, created.edges);
      setSelection({ type: 'node', id: nodeId });
      setSelectedNodeIds([nodeId]);
    };

    window.addEventListener(SPAWN_EVENT_NODE_EVENT, onSpawnEventNode);
    return () => window.removeEventListener(SPAWN_EVENT_NODE_EVENT, onSpawnEventNode);
  }, [events, functions, screenToFlowPosition, getDocuments, activeGraphTab, targetLanguage, nodes, edges, setGraphWithHistory, setSelection, setSelectedNodeIds]);

  React.useEffect(() => {
    const onSpawnFunctionCall = (event: Event) => {
      const detail = (event as CustomEvent<{ functionId: string; overloadId?: string }>).detail;
      const func = functions.find((f) => f.id === detail.functionId);
      if (!func) return;
      const overloadId = detail.overloadId ?? func.overloads[0]?.id;
      if (!overloadId) return;

      const pane = document.querySelector('.react-flow');
      const bounds = pane?.getBoundingClientRect();
      const x = bounds ? bounds.left + bounds.width / 2 : window.innerWidth / 2;
      const y = bounds ? bounds.top + bounds.height / 2 : window.innerHeight / 2;
      handleSpawnFunctionCall(func, overloadId, screenToFlowPosition({ x, y }));
    };

    window.addEventListener(SPAWN_FUNCTION_CALL_EVENT, onSpawnFunctionCall);
    return () => window.removeEventListener(SPAWN_FUNCTION_CALL_EVENT, onSpawnFunctionCall);
  }, [functions, screenToFlowPosition, handleSpawnFunctionCall]);

  React.useEffect(() => {
    const onSpawnDeclareMember = (event: Event) => {
      const detail = (event as CustomEvent<{ eventId: string }>).detail;
      const projectEvent = events.find((e) => e.id === detail.eventId);
      if (!projectEvent) return;
      handleDeclareEvent(projectEvent, true);
    };

    window.addEventListener(SPAWN_EVENT_DECLARE_MEMBER_EVENT, onSpawnDeclareMember);
    return () => window.removeEventListener(SPAWN_EVENT_DECLARE_MEMBER_EVENT, onSpawnDeclareMember);
  }, [events, handleDeclareEvent]);

  React.useEffect(() => {
    const onSpawnFunctionImplement = (event: Event) => {
      const detail = (event as CustomEvent<{ functionId: string }>).detail;
      const func = functions.find((f) => f.id === detail.functionId);
      if (!func) return;
      const overload = resolveOverloadForCall(func);
      handleDefineFunction(func, overload.id);
    };

    window.addEventListener(SPAWN_FUNCTION_IMPLEMENT_EVENT, onSpawnFunctionImplement);
    return () => window.removeEventListener(SPAWN_FUNCTION_IMPLEMENT_EVENT, onSpawnFunctionImplement);
  }, [functions, handleDefineFunction]);

  React.useEffect(() => {
    const onSpawnEnvNode = (event: Event) => {
      const detail = (event as CustomEvent<{ action: EnvironmentSpawnAction; symbolId: string }>)
        .detail;
      const manifest = getLinkedEnvironmentManifest(environmentId);
      if (!manifest) return;

      const pane = document.querySelector('.react-flow');
      const bounds = pane?.getBoundingClientRect();
      const x = bounds ? bounds.left + bounds.width / 2 : window.innerWidth / 2;
      const y = bounds ? bounds.top + bounds.height / 2 : window.innerHeight / 2;
      const flowPosition = screenToFlowPosition({ x, y });
      const nodeData = buildEnvironmentNodeData(
        manifest,
        targetLanguage,
        detail.action,
        detail.symbolId
      );
      if (!nodeData) return;
      const nodeId = `node-${Date.now()}`;
      const newNode: VVSNodeType = {
        id: nodeId,
        type: 'vvs_standard_node',
        position: flowPosition,
        data: nodeData,
      };
      setNodesWithHistory((nds) => nds.concat(newNode));
      setSelection({ type: 'node', id: nodeId });
      setSelectedNodeIds([nodeId]);
    };

    window.addEventListener(SPAWN_ENV_NODE_EVENT, onSpawnEnvNode);
    return () => window.removeEventListener(SPAWN_ENV_NODE_EVENT, onSpawnEnvNode);
  }, [environmentId, targetLanguage, screenToFlowPosition, setNodesWithHistory, setSelection, setSelectedNodeIds]);

  const environmentManifest = useMemo(
    () => getLinkedEnvironmentManifest(environmentId),
    [environmentId]
  );

  return (
    <div
      className="relative w-full h-full"
      style={{ background: '#09090b' }}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragLeave={onDragLeave}
      onDragOverCapture={onDragOver}
      onDropCapture={onDrop}
    >
      {isDragOverActive && (
        <div className="absolute inset-4 border-2 border-dashed border-zinc-600/50 bg-zinc-950/40 rounded-lg pointer-events-none z-50 flex items-center justify-center transition-all duration-200">
          <div className="bg-zinc-950 border border-zinc-800 px-4 py-2 rounded-md text-sm font-medium text-zinc-200 shadow-xl flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-pulse" />
            Drag here to spawn or declare on canvas
          </div>
        </div>
      )}
      <GraphShortcutsHelp
        open={shortcutsHelpOpen}
        onOpenChange={setShortcutsHelpOpen}
      />
      {!shortcutsHelpOpen ? (
        <div className="absolute top-3 left-20 z-20 pointer-events-none">
          <GraphNodeSearch />
        </div>
      ) : null}
      <GraphFloatingDetails />
      <GraphFloatingCompilerLog />
      <HistoryDiscardDialog />
      <ReactFlow
        ref={reactFlowWrapperRef}
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        isValidConnection={isValidConnection}
        connectionRadius={pinConnectionRadius(coarsePointer)}
        onPointerMove={onGraphPointerMove}
        onPointerLeave={onGraphPointerLeave}
        onPaneContextMenu={onPaneContextMenu}
        onNodeContextMenu={onNodeContextMenu}
        onPaneClick={onPaneClick}
        onNodeClick={onNodeClick}
        onNodeDoubleClick={onNodeDoubleClick}
        onNodeDragStart={onGraphInteractionDragStart}
        onMoveStart={(event) => {
          // User pan/zoom gesture (null = programmatic camera).
          if (event != null) {
            userCameraGestureRef.current = true;
            onGraphInteractionDragStart();
            if (
              typeof event === 'object' &&
              'button' in event &&
              (event as MouseEvent).button === 2
            ) {
              const e = event as MouseEvent;
              rightPanStartRef.current = { x: e.clientX, y: e.clientY };
              suppressPaneContextMenuRef.current = false;
            }
          } else {
            userCameraGestureRef.current = false;
          }
        }}
        onMove={(event) => {
          const start = rightPanStartRef.current;
          if (!start || suppressPaneContextMenuRef.current) return;
          if (typeof event !== 'object' || event == null || !('clientX' in event)) return;
          const e = event as MouseEvent;
          const dx = e.clientX - start.x;
          const dy = e.clientY - start.y;
          if (dx * dx + dy * dy >= RIGHT_PAN_SLOP_PX * RIGHT_PAN_SLOP_PX) {
            suppressPaneContextMenuRef.current = true;
          }
        }}
        onMoveEnd={() => {
          if (!userCameraGestureRef.current) return;
          userCameraGestureRef.current = false;
          scheduleCameraDwell();
        }}
        onEdgeClick={onEdgeClick}
        onEdgeDoubleClick={onEdgeDoubleClick}
        onEdgeContextMenu={onEdgeContextMenu}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        colorMode="dark"
        elevateNodesOnSelect
        minZoom={GRAPH_ZOOM.min}
        maxZoom={GRAPH_ZOOM.max}
        onlyRenderVisibleElements={GRAPH_ONLY_RENDER_VISIBLE}
        /** U107: right/middle-drag pans; left-click selects one; Ctrl/Cmd+click multi-selects; left-drag box-selects. */
        panOnDrag={[1, 2]}
        selectNodesOnDrag
        selectionOnDrag
        selectionKeyCode={null}
        multiSelectionKeyCode={['Control', 'Meta']}
        autoPanOnNodeDrag={false}
        nodeClickDistance={4}
        noWheelClassName="nowheel"
        noPanClassName="nopan"
        noDragClassName="nodrag"
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#27272a" />
        {graphChromeMode !== 'hidden' ? (
          <MiniMap
            position="bottom-left"
            pannable
            zoomable
            nodeColor={(n) => {
              if (n.data?.category === 'Events') return 'var(--vvs-cat-events)';
              if (n.data?.category === 'Action') return 'var(--vvs-cat-action)';
              if (n.data?.category === 'Math') return 'var(--vvs-cat-math)';
              if (n.data?.category === 'Variables') return 'var(--vvs-cat-variables, #4f46e5)';
              if (n.data?.category === 'Project') return 'var(--vvs-cat-project, #818cf8)';
              if (n.data?.category === 'Imports') return 'var(--vvs-cat-imports, #14b8a6)';
              return '#3f3f46';
            }}
            maskColor="rgba(9, 9, 11, 0.72)"
            className="nowheel nopan"
            style={{ backgroundColor: '#09090b' }}
          />
        ) : null}
        {graphChromeMode === 'map-controls' ? <Controls position="bottom-right" /> : null}
        <GraphSelectionToolbar onOpenMoreActions={openActionsAtScreen} />
        <NodeHoverChrome />
        {menu && (
          <NodeContextMenu
            x={menu.x}
            y={menu.y}
            onClose={() => setMenu(null)}
            onSelect={handleAddNode}
            filter={menu.filter}
            currentGraphId={activeGraphTab}
            functions={functions}
            events={classEvents}
            variables={spawnVariables}
            functionsMissingDeclare={functionsMissingDeclare}
            eventsMissingDeclare={eventsMissingDeclare}
            openTabs={openTabs}
            environmentId={environmentId}
            environmentManifest={environmentManifest}
            targetLanguage={getDocuments()?.[activeGraphTab]?.metadata?.targetLanguage ?? targetLanguage}
            nativeControlLanguage={(() => {
              try {
                const language = getDocuments()?.[activeGraphTab]?.metadata?.targetLanguage ?? targetLanguage;
                return resolveNativeControlOwner({ doc: { nodes, edges }, currentTabId: activeGraphTab, language, functions, documents: getDocuments() ?? {} })?.language;
              } catch { return undefined; }
            })()}
            canCreateEvent={onActiveClassGraph}
            onNewEventHere={handleNewEventHere}
          />
        )}
      </ReactFlow>
      {actionsMenu && (
        <NodeActionsMenu
          x={actionsMenu.x}
          y={actionsMenu.y}
          onClose={() => setActionsMenu(null)}
          onAddNode={() => openSpawnAtScreen(actionsMenu)}
        />
      )}
      {variableMenu && (() => {
        const { items, dividersBefore } = toCanvasDropMenuItems(
          buildVariableDropActions({
            name: variableMenu.variable.name,
            onActiveClassGraph,
            declareExists: Boolean(variableDeclareExists),
            onGet: () =>
              handleSpawnVariableNode('Get', variableMenu.variable, variableMenu.flowPosition),
            onSet: () =>
              handleSpawnVariableNode('Set', variableMenu.variable, variableMenu.flowPosition),
            onDeclare: () => handleDeclareVariable(variableMenu.variable),
          })
        );
        return (
          <CanvasDropMenu
            x={variableMenu.x}
            y={variableMenu.y}
            onClose={() => setVariableMenu(null)}
            dividersBefore={dividersBefore}
            items={items}
            header={`Variable: ${variableMenu.variable.name}`}
          />
        );
      })()}
      {functionMenu && (() => {
        const { items, dividersBefore } = toCanvasDropMenuItems(
          buildFunctionDropActions({
            name: functionMenu.func.name,
            onActiveClassGraph,
            declareExists: Boolean(functionDeclareExists),
            onCall: () =>
              handleSpawnFunctionCall(
                functionMenu.func,
                functionMenu.overloadId,
                functionMenu.flowPosition
              ),
            onDeclare: () => handleDeclareFunction(functionMenu.func),
            onDefine: () =>
              handleDefineFunction(
                functionMenu.func,
                functionMenu.overloadId,
                functionMenu.flowPosition
              ),
          })
        );
        return (
          <CanvasDropMenu
            x={functionMenu.x}
            y={functionMenu.y}
            onClose={() => setFunctionMenu(null)}
            dividersBefore={dividersBefore}
            items={items}
            header={`Function: ${functionMenu.func.name}`}
          />
        );
      })()}
      {eventMenu && (() => {
        const eventName = eventMenu.event.name.trim() || 'event';
        const { items, dividersBefore } = toCanvasDropMenuItems(
          buildEventDropActions({
            name: eventName,
            onActiveClassGraph,
            declareExists: Boolean(eventDeclareExists),
            defineExists: Boolean(eventHandlerExists),
            onCall: () => handleSpawnEventCall(eventMenu.event, eventMenu.flowPosition),
            onDeclare: () => handleDeclareEvent(eventMenu.event),
            onDefine: () => handleDefineEvent(eventMenu.event, eventMenu.flowPosition),
          })
        );
        return (
          <CanvasDropMenu
            x={eventMenu.x}
            y={eventMenu.y}
            onClose={() => setEventMenu(null)}
            dividersBefore={dividersBefore}
            items={items}
            header={`Event: ${eventName}`}
          />
        );
      })()}
      {classMenu && (() => {
        const { items, dividersBefore } = toCanvasDropMenuItems(
          buildClassDropActions({
            name: classMenu.cls.name,
            declareExists: Boolean(classDeclareExists),
            onOpenRef: () =>
              handleSpawnGraphRef(
                { label: classMenu.cls.name, classId: classMenu.cls.id },
                classMenu.flowPosition
              ),
            onDeclare: () => handleDeclareClass(classMenu.cls),
            onOpenGraph: () => handleOpenClassGraph(classMenu.cls),
          })
        );
        return (
          <CanvasDropMenu
            x={classMenu.x}
            y={classMenu.y}
            onClose={() => setClassMenu(null)}
            dividersBefore={dividersBefore}
            items={items}
            header={`Class: ${classMenu.cls.name}`}
          />
        );
      })()}
      {containerMenu && (() => {
        const { items, dividersBefore } = toCanvasDropMenuItems(
          buildContainerDropActions({
            name: containerMenu.containerName,
            onOpenRef: () =>
              handleSpawnGraphRef(
                {
                  label: containerMenu.containerName,
                  containerId: containerMenu.containerId,
                },
                containerMenu.flowPosition
              ),
          })
        );
        return (
          <CanvasDropMenu
            x={containerMenu.x}
            y={containerMenu.y}
            onClose={() => setContainerMenu(null)}
            dividersBefore={dividersBefore}
            items={items}
            header={`Folder: ${containerMenu.containerName}`}
          />
        );
      })()}
      {edgeMenu && (
        <div
          className="fixed z-[60] bg-zinc-900 border border-zinc-700 rounded shadow-xl overflow-hidden text-xs text-white min-w-[156px]"
          style={{ top: edgeMenu.y, left: edgeMenu.x }}
          role="menu"
        >
          <button
            type="button"
            role="menuitem"
            className="w-full text-left px-3 py-2 hover:bg-zinc-800 text-zinc-200 transition-colors"
            onClick={() => insertRerouteOnEdge(edgeMenu.edgeId, edgeMenu.flowPosition)}
          >
            Insert reroute
          </button>
          <div className="h-px bg-zinc-800" />
          <button
            type="button"
            role="menuitem"
            className="w-full text-left px-3 py-2 hover:bg-zinc-800 text-red-300 transition-colors"
            onClick={() => deleteEdgeById(edgeMenu.edgeId)}
          >
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}

export default GraphCanvasInner;
