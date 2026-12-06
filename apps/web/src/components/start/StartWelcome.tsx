'use client';

import { ArrowRight, CircleHelp, X } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { ResetWelcomePanels } from '@/components/settings/ResetWelcomePanels';
import { DOCS_HOME_PATH } from '@/lib/docsUrl';
import { ORIGINAL_VVS_REPOSITORY } from '@/lib/startCopy';
import { readUiPreference, writeUiPreferences } from '@/lib/uiPreferences';
import simpleExamplePreview from './assets/simple-example-preview.png';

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
        className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-5xl overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-950 p-0 text-zinc-200 backdrop:bg-black/65"
        onCancel={(event) => {
          event.preventDefault();
          dismiss();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) dismiss();
        }}
      >
        <div>
          <header className="flex items-center justify-between gap-4 border-b border-zinc-800 px-5 py-2 sm:px-7">
            <h2 id="start-welcome-title" className="text-sm font-medium text-zinc-200">Welcome to VVS Web</h2>
            <button
              type="button"
              aria-label="Dismiss welcome"
              onClick={dismiss}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-white focus-visible:outline-2 focus-visible:outline-indigo-400"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>

          <div className="grid items-center gap-6 px-5 py-6 sm:px-7 sm:py-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-8">
            <div>
              <h3 className="max-w-[16ch] text-3xl font-semibold leading-tight tracking-tight text-zinc-100 sm:text-4xl">
                Build visually. Generate real code.
              </h3>
              <p id="start-welcome-description" className="mt-4 max-w-prose text-sm leading-relaxed text-zinc-300 sm:text-base">
                Connect nodes to describe what your program should do. Try the Simple example to see how a graph turns into editable source code in the Code panel.
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2">
                <button
                  type="button"
                  onClick={() => {
                    dismiss();
                    onTrySimple();
                  }}
                  className="inline-flex min-h-11 items-center gap-2 rounded-md bg-indigo-300 px-3.5 py-2 text-sm font-semibold text-zinc-950 hover:bg-indigo-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300"
                >
                  Try the Simple example
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
                <Link href={DOCS_HOME_PATH} onClick={dismiss} className="rounded-sm py-2 text-sm text-zinc-300 underline decoration-zinc-500 underline-offset-4 hover:text-white focus-visible:outline-2 focus-visible:outline-indigo-400">
                  Documentation
                </Link>
              </div>
            </div>

            <figure className="min-w-0 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900">
              <Image
                src={simpleExamplePreview}
                unoptimized
                className="block h-auto w-full"
                alt="The VVS editor showing the Simple example graph and its generated source code side by side"
              />
              <figcaption className="border-t border-zinc-800 px-3 py-2 text-xs text-zinc-400">
                The Simple example in the VVS editor
              </figcaption>
            </figure>
          </div>

          <footer className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-zinc-800 px-5 py-3 sm:px-7">
            <p className="max-w-prose text-xs leading-relaxed text-zinc-400">
              VVS Web grew out of Vision Visual Scripting, a graduation project.{' '}
              <a href={ORIGINAL_VVS_REPOSITORY} className="rounded-sm text-zinc-200 underline decoration-zinc-500 underline-offset-4 hover:text-white focus-visible:outline-2 focus-visible:outline-indigo-400" onClick={dismiss}>
                Explore the original VVS repository
              </a>
              .
            </p>
            <ResetWelcomePanels onReset={() => { resetForNextVisit.current = true; }} />
          </footer>
        </div>
      </dialog>
    </>
  );
}
