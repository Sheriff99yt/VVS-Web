'use client';

import React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { StandaloneTopBar } from '@/components/layout/StandaloneTopBar';
import { StartActivityRail } from '@/components/start/StartActivityRail';
import { useNavigationSidebar } from '@/hooks/useNavigationSidebar';
import { writeUiPreferences } from '@/lib/uiPreferences';
import { DOCS_BROWSE_PATH, LIBRARY_BROWSE_PATH, ROADMAP_BROWSE_PATH } from '@/lib/startExplore';
import type { StartActivityId } from '@/lib/startActivity';

const BrowseSidebarContext = React.createContext(true);
export const BrowseSidebarProvider = BrowseSidebarContext.Provider;

export function useBrowseSidebarOpen() {
  return React.useContext(BrowseSidebarContext);
}

function activityFromPath(pathname: string): StartActivityId {
  if (pathname === LIBRARY_BROWSE_PATH || pathname.startsWith(`${LIBRARY_BROWSE_PATH}/`)) return 'library';
  if (pathname === ROADMAP_BROWSE_PATH || pathname.startsWith(`${ROADMAP_BROWSE_PATH}/`)) return 'roadmap';
  if (pathname === DOCS_BROWSE_PATH || pathname.startsWith(`${DOCS_BROWSE_PATH}/`)) return 'docs';
  return 'start';
}

export function BrowseShell({
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const active = activityFromPath(pathname);
  const { open: sidebarOpen, toggle: toggleSidebar } = useNavigationSidebar();

  return (
    <div className="h-screen bg-zinc-950 text-zinc-300 flex flex-col">
      <StandaloneTopBar />
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <StartActivityRail
          active={active}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={toggleSidebar}
          onLocalActivity={(id) => {
            writeUiPreferences({ startActivity: id, startSidebarOpen: true });
            router.push('/');
          }}
        />
        <div className="relative flex-1 min-h-0 min-w-0 overflow-hidden">
          <BrowseSidebarProvider value={sidebarOpen}>{children}</BrowseSidebarProvider>
        </div>
      </div>
    </div>
  );
}
