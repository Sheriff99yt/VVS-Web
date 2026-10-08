'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Search } from 'lucide-react';
import { spawnItemMatchesQuery } from '@vvs/syntax-registry';
import { buildCoreCategories, spawnMenuItemKey } from '@/lib/nodeCatalog';
import { LibraryNodeTemplate } from '@/types/ui';
import type { FunctionSymbol, GraphTab, TargetLanguage, ProjectEventDefinition, VariableSymbol } from '@/types/graph';
import type { ProjectEnvironmentManifest } from '@vvs/environment-templates';
import { useUiPreference } from '@/hooks/useUiPreference';

/**
 * Spawn / search catalog for adding nodes.
 * Pane right-click / keyboard / dangling wire / Node Actions → Add node….
 * Edit ops (S, A, disconnect, …) are NodeActionsMenu + Quick Actions.
 */

interface NodeContextMenuProps {
  x: number;
  y: number;
  onClose: () => void;
  onSelect: (template: LibraryNodeTemplate) => void;
  filter?: { pinType: string; lookingFor: 'input' | 'output' };
  currentGraphId: string;
  functions: FunctionSymbol[];
  events?: ProjectEventDefinition[];
  variables?: VariableSymbol[];
  functionsMissingDeclare?: FunctionSymbol[];
  eventsMissingDeclare?: ProjectEventDefinition[];
  openTabs: GraphTab[];
  environmentId?: string;
  environmentManifest?: ProjectEnvironmentManifest;
  targetLanguage?: TargetLanguage;
  nativeControlLanguage?: TargetLanguage;
  canCreateEvent?: boolean;
  /** Same create path as Symbols panel — receives trimmed event name (no leading `on`). */
  onNewEventHere?: (name: string) => void;
}

export function NodeContextMenu({
  x,
  y,
  onClose,
  onSelect,
  filter,
  currentGraphId,
  functions,
  events,
  variables,
  functionsMissingDeclare,
  eventsMissingDeclare,
  openTabs,
  environmentId,
  environmentManifest,
  targetLanguage,
  nativeControlLanguage,
  canCreateEvent,
  onNewEventHere,
}: NodeContextMenuProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [creatingEvent, setCreatingEvent] = useState(false);
  const [newEventName, setNewEventName] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const eventNameRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [namingConvention] = useUiPreference('namingConvention');

  const allCategories = useMemo(
    () =>
      buildCoreCategories(
        currentGraphId,
        functions,
        filter?.pinType
          ? {
              id: 'filter',
              label: '',
              type: filter.pinType as import('@/types/graph').PinType,
            }
          : undefined,
        {
          events,
          variables,
          functionsMissingDeclare,
          eventsMissingDeclare,
          environmentId,
          environmentManifest,
          targetLanguage,
          nativeControlLanguage,
          namingConvention,
        }
      ),
    [
      functions,
      events,
      variables,
      functionsMissingDeclare,
      eventsMissingDeclare,
      currentGraphId,
      filter?.pinType,
      environmentId,
      environmentManifest,
      targetLanguage,
      nativeControlLanguage,
      namingConvention,
    ]
  );

  // Focus search input on mount (unless creating an event).
  useEffect(() => {
    if (creatingEvent) {
      eventNameRef.current?.focus();
      return;
    }
    inputRef.current?.focus();
  }, [creatingEvent]);

  const submitNewEvent = () => {
    if (!onNewEventHere) return;
    const name = newEventName.trim().replace(/^on\s+/i, '');
    if (!name) return;
    onNewEventHere(name);
    onClose();
  };

  // Filter categories based on search and pin filter
  const filteredCategories = allCategories
    .map((category) => ({
      ...category,
      items: category.items.filter((item) => {
        const matchesSearch = spawnItemMatchesQuery(item, searchQuery, category.name);

        let matchesFilter = true;
        if (filter) {
          if (filter.lookingFor === 'input') {
            matchesFilter = (item.inputs || []).some(
              (pin) =>
                pin.type === filter.pinType ||
                pin.type === 'data_any' ||
                filter.pinType === 'data_any'
            );
          } else {
            matchesFilter = (item.outputs || []).some(
              (pin) =>
                pin.type === filter.pinType ||
                pin.type === 'data_any' ||
                filter.pinType === 'data_any'
            );
          }
        }

        return matchesSearch && matchesFilter;
      }),
    }))
    .filter((category) => category.items.length > 0);

  // Helper to map category to CSS variable for the mini-node color
  const getCategoryColor = (category: string) => {
    switch (category) {
      case 'Events':
        return 'var(--vvs-cat-events)';
      case 'Flow Control':
        return 'var(--vvs-cat-flow)';
      case 'Math':
        return 'var(--vvs-cat-math)';
      case 'Action':
        return 'var(--vvs-cat-action)';
      case 'Project':
        return 'var(--vvs-cat-project, #818cf8)';
      case 'Imports':
        return 'var(--vvs-cat-imports, #14b8a6)';
      default:
        return '#3f3f46';
    }
  };

  return (
    <div 
      ref={menuRef}
      className="fixed z-[1100] w-64 bg-zinc-950 border border-zinc-800 rounded shadow-2xl flex flex-col overflow-hidden"
      style={{ 
        left: x, 
        top: y,
        // Prevent clicking inside the menu from propagating to the canvas (which would close it)
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="p-2 border-b border-zinc-800 relative bg-zinc-900">
        <Search size={14} className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500" />
        <input 
          ref={inputRef}
          type="text" 
          placeholder="Search nodes..." 
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full bg-zinc-950 border border-zinc-800 text-zinc-300 text-xs pl-8 pr-3 py-1.5 rounded focus:outline-none focus:border-zinc-600 transition-colors"
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
          }}
        />
      </div>
      
      <div className="flex-1 overflow-y-auto max-h-64 p-2 space-y-4">
        {canCreateEvent && onNewEventHere ? (
          <div className="space-y-1.5">
            {creatingEvent ? (
              <div className="rounded border border-indigo-500/25 bg-indigo-500/5 p-2 space-y-1.5">
                <p className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wide">
                  New event
                </p>
                <input
                  ref={eventNameRef}
                  type="text"
                  placeholder="Event name"
                  value={newEventName}
                  onChange={(e) => setNewEventName(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 text-zinc-200 text-[11px] px-2 py-1 rounded focus:outline-none focus:border-zinc-600"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submitNewEvent();
                    if (e.key === 'Escape') {
                      setCreatingEvent(false);
                      setNewEventName('');
                    }
                  }}
                />
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={submitNewEvent}
                    className="flex-1 bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-200 text-[11px] px-2 py-1 rounded border border-indigo-500/30"
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingEvent(false);
                      setNewEventName('');
                    }}
                    className="px-2 py-1 rounded text-[10px] text-zinc-500 border border-zinc-800 hover:text-zinc-300"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setCreatingEvent(true)}
                className="w-full text-left text-xs text-indigo-200 hover:bg-indigo-500/10 rounded px-2 py-1.5 transition-colors border border-indigo-500/20"
              >
                New event here…
              </button>
            )}
          </div>
        ) : null}
        {filteredCategories.map(category => (
          <div key={category.name}>
            <h3 className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider mb-1.5 px-2">{category.name}</h3>
            <div className="space-y-1">
              {category.items.map((item, index) => (
                <button
                  key={spawnMenuItemKey(item, index)}
                  onClick={() => {
                    onSelect(item);
                    onClose();
                  }}
                  className="w-full text-left text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white rounded px-2 py-1.5 transition-colors flex items-center gap-2 group"
                >
                  <div 
                    className="w-2 h-2 rounded-full opacity-80 group-hover:opacity-100 transition-opacity" 
                    style={{ backgroundColor: getCategoryColor(item.category) }} 
                  />
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        ))}
        {filteredCategories.length === 0 && (
          <div className="text-zinc-500 text-xs text-center py-4">No nodes found.</div>
        )}
      </div>
    </div>
  );
}
