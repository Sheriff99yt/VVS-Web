'use client';

import { useCallback, useEffect, useState } from 'react';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useUiPreference } from '@/hooks/useUiPreference';

export function useNavigationSidebar(shortcutEnabled = true) {
  const narrow = useIsMobile();
  const [desktopOpen, setDesktopOpen] = useUiPreference('startSidebarOpen');
  const [mobileOpen, setMobileOpen] = useState(false);
  const open = narrow ? mobileOpen : desktopOpen;
  const setOpen = narrow ? setMobileOpen : setDesktopOpen;
  const toggle = useCallback(() => setOpen(!open), [open, setOpen]);
  useSidebarShortcut(toggle, shortcutEnabled);
  return { open, setOpen, toggle };
}

export function useSidebarShortcut(toggle: () => void, shortcutEnabled: boolean) {
  useEffect(() => {
    if (!shortcutEnabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.defaultPrevented && !event.repeat && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shortcutEnabled, toggle]);

}
