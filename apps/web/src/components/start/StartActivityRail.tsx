'use client';

import { useRouter } from 'next/navigation';
import { BookOpen, House, Layers, Library, Map } from 'lucide-react';
import { SidebarToggle } from '@/components/layout/SidebarToggle';
import { Tooltip } from '@/components/ui/Tooltip';
import { openExploreView } from '@/lib/startExplore';
import type { StartActivityId } from '@/lib/startActivity';

const RAIL_ITEMS: { id: StartActivityId; label: string; Icon: typeof House }[] = [
  { id: 'start', label: 'Start', Icon: House },
  { id: 'examples', label: 'Examples', Icon: Layers },
  { id: 'library', label: 'Library', Icon: Library },
  { id: 'roadmap', label: 'Roadmap', Icon: Map },
  { id: 'docs', label: 'Docs', Icon: BookOpen },
];

export function StartActivityRail({
  active,
  sidebarOpen,
  onToggleSidebar,
  onLocalActivity,
}: {
  active: StartActivityId;
  sidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  onLocalActivity?: (id: 'start' | 'examples') => void;
}) {
  const router = useRouter();

  return (
    <nav
      className="w-12 shrink-0 border-r border-zinc-800 bg-zinc-950 flex flex-col items-stretch py-1"
      aria-label="Start"
    >
      {RAIL_ITEMS.map(({ id, label, Icon }) => {
        const selected = active === id;
        return (
          <Tooltip key={id} content={label} placement="right">
            <button
              type="button"
              aria-label={label}
              aria-current={selected ? 'page' : undefined}
              onClick={() => {
                if (selected && onToggleSidebar) {
                  onToggleSidebar();
                  return;
                }
                if (id === 'library' || id === 'roadmap' || id === 'docs') {
                  openExploreView(router, id, id === 'library' ? 'templates' : undefined);
                  return;
                }
                onLocalActivity?.(id);
              }}
              className={`relative w-full h-11 flex items-center justify-center transition-colors ${
                selected ? 'text-zinc-100' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              {selected ? (
                <span className="absolute left-0 top-2 bottom-2 w-0.5 bg-zinc-100 rounded-r-full" />
              ) : null}
              <Icon size={18} strokeWidth={1.75} />
            </button>
          </Tooltip>
        );
      })}
      {onToggleSidebar ? (
        <SidebarToggle open={Boolean(sidebarOpen)} onToggle={onToggleSidebar} />
      ) : null}
    </nav>
  );
}
