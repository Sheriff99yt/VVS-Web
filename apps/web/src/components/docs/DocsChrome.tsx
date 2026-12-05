import type { ReactNode } from 'react';
import Link from 'next/link';
import { FEATURE_DOCS } from '@/lib/docsFeatures';
import { DOCS_HOME_PATH } from '@/lib/docsUrl';
import { listNodeDocsByCategory } from '@/lib/nodeDocCatalog';
import { BrowseShell } from '@/components/start/BrowseShell';
import type { DocsActive } from './docsActive';
import { DocsSidebar } from './DocsSidebar';

export type { DocsActive } from './docsActive';

export function DocsChrome({
  active,
  children,
}: {
  title?: string;
  active?: DocsActive;
  children: ReactNode;
}) {
  const groups = listNodeDocsByCategory();

  return (
    <BrowseShell title="Docs">
      <div className="h-full flex min-h-0">
        <DocsSidebar groups={groups} features={FEATURE_DOCS} active={active} />
        <main className="min-w-0 flex-1 overflow-auto px-5 py-10 sm:px-8">
          <div className="mx-auto max-w-3xl">
            {active && active.type !== 'home' ? (
              <nav aria-label="Documentation" className="mb-5 md:hidden">
                <Link href={DOCS_HOME_PATH} className="text-sm text-indigo-300 underline underline-offset-4 hover:text-indigo-200">
                  Back to documentation
                </Link>
              </nav>
            ) : null}
            {children}
          </div>
        </main>
      </div>
    </BrowseShell>
  );
}
