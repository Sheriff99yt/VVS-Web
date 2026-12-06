'use client';

import { CircleHelp, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { ResetWelcomePanels } from '@/components/settings/ResetWelcomePanels';
import { DOCS_HOME_PATH } from '@/lib/docsUrl';
import { ORIGINAL_VVS_REPOSITORY } from '@/lib/startCopy';
import { readUiPreference, writeUiPreferences } from '@/lib/uiPreferences';

export function StartWelcome({ onTrySimple }: { onTrySimple: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const resetForNextVisit = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open && !readUiPreference('startWelcomeDontShowAgain')) {
      dialog.showModal();
    }
  }, []);

  const dismiss = () => {
    try {
      if (!resetForNextVisit.current) writeUiPreferences({ startWelcomeDontShowAgain: true });
    } catch {
      // Dismissal and navigation still work when browser storage is unavailable.
    }
    dialogRef.current?.close();
  };

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label="Help: Welcome to VVS Web"
        className="inline-flex min-h-10 min-w-10 items-center justify-center gap-2 rounded-md px-2.5 text-sm text-zinc-300 hover:bg-zinc-800 hover:text-white focus-visible:outline-2 focus-visible:outline-indigo-400"
        onClick={() => dialogRef.current?.showModal()}
      >
        <CircleHelp size={16} aria-hidden="true" />
        <span className="hidden sm:inline">Help</span>
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby="start-welcome-title"
        aria-describedby="start-welcome-description"
        className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-950 p-0 text-zinc-200 backdrop:bg-black/60"
        onCancel={(event) => {
          event.preventDefault();
          dismiss();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) dismiss();
        }}
      >
        <div className="p-5 sm:p-7">
          <div className="flex items-center justify-between gap-4">
            <h2 id="start-welcome-title" className="text-xl font-semibold text-zinc-100 sm:text-2xl">
              Welcome to VVS Web
            </h2>
            <button
              type="button"
              aria-label="Dismiss welcome"
              onClick={dismiss}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-white focus-visible:outline-2 focus-visible:outline-indigo-400"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          <p id="start-welcome-description" className="mt-3 text-sm leading-relaxed text-zinc-300">
            Build programs by connecting nodes, then generate editable source code. Try a sample graph to see how it works.
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                dismiss();
                onTrySimple();
              }}
              className="min-h-10 rounded-md border border-indigo-400/40 bg-indigo-500/15 px-3.5 py-2 text-sm font-medium text-indigo-100 hover:bg-indigo-500/25 focus-visible:outline-2 focus-visible:outline-indigo-400"
            >
              Try the Simple example
            </button>
            <Link href={DOCS_HOME_PATH} onClick={dismiss} className="rounded-sm py-2 text-sm text-zinc-200 underline decoration-zinc-500 underline-offset-4 hover:text-white focus-visible:outline-2 focus-visible:outline-indigo-400">
              Documentation
            </Link>
          </div>

          <p className="mt-5 border-t border-zinc-800 pt-4 text-sm leading-relaxed text-zinc-400">
            VVS Web grew out of Vision Visual Scripting, a graduation project.{' '}
            <a href={ORIGINAL_VVS_REPOSITORY} className="rounded-sm text-zinc-200 underline decoration-zinc-500 underline-offset-4 hover:text-white focus-visible:outline-2 focus-visible:outline-indigo-400" onClick={dismiss}>
              Explore the original VVS repository
            </a>
            .
          </p>
          <div className="mt-3">
            <ResetWelcomePanels onReset={() => { resetForNextVisit.current = true; }} />
          </div>
        </div>
      </dialog>
    </>
  );
}
