'use client';

import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Tooltip } from '@/components/ui/Tooltip';

export function SidebarToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const label = open ? 'Hide sidebar' : 'Show sidebar';
  const Icon = open ? PanelLeftClose : PanelLeftOpen;

  return (
    <Tooltip content={`${label} (Ctrl+B or ⌘B)`} placement="right">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={onToggle}
        className="mt-auto mb-1 w-full h-11 flex items-center justify-center text-zinc-400 hover:text-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-400"
      >
        <Icon size={16} aria-hidden="true" />
      </button>
    </Tooltip>
  );
}
