'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNodesInitialized, useReactFlow, useStore, useStoreApi } from '@xyflow/react';
import type { Node, Viewport } from '@xyflow/react';
import { openGraphCamera } from '@/lib/graphCamera';

export function useGraphTabViewport({ graphTab, nodes, tabViewports, hasExplicitCamera }: {
  graphTab: string;
  nodes: Node[];
  tabViewports: Map<string, Viewport>;
  hasExplicitCamera: boolean;
}) {
  const { fitView, getViewport, setViewport, viewportInitialized } = useReactFlow();
  const store = useStoreApi();
  const nodesInitialized = useNodesInitialized();
  const canvasHasSize = useStore(({ width, height }) => width > 0 && height > 0);
  const appliedTab = useRef<string | null>(null);
  const [framedTab, setFramedTab] = useState<string | null>(null);
  const framing = framedTab !== graphTab && nodes.some((node) => !node.hidden);

  useLayoutEffect(() => () => {
    if (appliedTab.current === graphTab) {
      tabViewports.set(graphTab, getViewport());
      appliedTab.current = null;
    }
  }, [graphTab, getViewport, tabViewports]);

  useEffect(() => {
    if (appliedTab.current === graphTab || !viewportInitialized || !canvasHasSize) return;
    if (hasExplicitCamera) {
      appliedTab.current = graphTab;
      setFramedTab(graphTab);
      return;
    }
    const savedViewport = tabViewports.get(graphTab);
    if (!savedViewport && (!framing || !nodesInitialized)) return;

    let current = true;
    let frame: number;
    const applyViewport = async () => {
      // The graph-document sync and React Flow must both have committed the new nodes.
      const flowNodes = store.getState().nodes;
      if (!savedViewport && (flowNodes.length !== nodes.length || flowNodes.some((node, index) => node !== nodes[index]))) {
        frame = window.requestAnimationFrame(applyViewport);
        return;
      }
      const applied = savedViewport ? await setViewport(savedViewport) : await openGraphCamera(fitView);
      if (!applied || !current) return;
      appliedTab.current = graphTab;
      setFramedTab(graphTab);
    };
    frame = window.requestAnimationFrame(applyViewport);
    return () => {
      current = false;
      window.cancelAnimationFrame(frame);
    };
  }, [canvasHasSize, fitView, framing, graphTab, hasExplicitCamera, nodes, nodesInitialized, setViewport, store, tabViewports, viewportInitialized]);

  // Virtualized nodes outside the viewport need one measurement pass before fitView.
  return framing && !tabViewports.has(graphTab);
}
