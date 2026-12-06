'use client';

import { ArrowRight, CircleHelp, X } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { DOCS_HOME_PATH } from '@/lib/docsUrl';
import { ORIGINAL_VVS_REPOSITORY } from '@/lib/startCopy';
import { readUiPreference, writeUiPreferences } from '@/lib/uiPreferences';
import simpleExamplePreview from './assets/simple-example-preview.png';

export function StartWelcome({ onTrySimple }: { onTrySimple: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const helpRef = useRef<HTMLButtonElement>(null);
  const dismissAnimation = useRef<Animation | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open && !readUiPreference('startWelcomeDontShowAgain')) {
      dialog.showModal();
    }
  }, []);

  const rememberDismissal = () => {
    try {
      writeUiPreferences({ startWelcomeDontShowAgain: true });
    } catch {
      // Dismissal and navigation still work when browser storage is unavailable.
    }
  };

  const close = () => {
    dialogRef.current?.close();
    dismissAnimation.current?.cancel();
    dismissAnimation.current = null;
  };

  const dismiss = () => {
    rememberDismissal();
    close();
  };

  const dismissTowardHelp = () => {
    const dialog = dialogRef.current;
    const help = helpRef.current;
    if (!dialog || !help || dismissAnimation.current) return;
    rememberDismissal();

    const finish = () => {
      close();
      help.focus({ preventScroll: true });
    };
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !dialog.animate) {
      finish();
      return;
    }

    const from = dialog.getBoundingClientRect();
    const to = help.getBoundingClientRect();
    const x = to.left + to.width / 2 - (from.left + from.width / 2);
    const y = to.top + to.height / 2 - (from.top + from.height / 2);
    const scale = Math.min(to.width / from.width, to.height / from.height);
    const animation = dialog.animate([
      { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      { transform: `translate(${x}px, ${y}px) scale(${scale})`, opacity: 0.2 },
    ], { duration: 240, easing: 'cubic-bezier(0.4, 0, 0.6, 1)', fill: 'forwards' });
    dismissAnimation.current = animation;
    animation.onfinish = finish;
  };

  return (
    <>
      <button
        ref={helpRef}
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
        className="m-auto max-h-[calc(100dvh-0.75rem)] w-[calc(100%-0.75rem)] max-w-[90rem] overflow-y-auto rounded-lg border border-zinc-700 bg-zinc-950 p-0 text-zinc-200 backdrop:bg-black/65 sm:max-h-[calc(100dvh-2rem)] sm:w-[calc(100%-2rem)]"
        onCancel={(event) => {
          event.preventDefault();
          dismiss();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) dismiss();
        }}
      >
        <div className="flex min-h-[calc(100dvh-1rem)] flex-col sm:min-h-[calc(100dvh-2.25rem)]">
          <header className="flex items-center justify-between gap-3 border-b border-zinc-800 px-4 py-2 sm:px-8">
            <h2 id="start-welcome-title" className="text-sm font-semibold text-zinc-100 sm:text-base">Welcome to VVS Web</h2>
            <button
              type="button"
              onClick={dismissTowardHelp}
              className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md px-2 text-sm text-zinc-300 hover:bg-zinc-800 hover:text-white focus-visible:outline-2 focus-visible:outline-indigo-400"
            >
              Don’t show again
              <X size={16} aria-hidden="true" />
            </button>
          </header>

          <div className="mx-auto flex w-full max-w-[78rem] flex-1 flex-col justify-center gap-5 px-4 py-5 sm:gap-6 sm:px-8 sm:py-7">
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
              <div>
                <h3 className="text-xl font-semibold tracking-tight text-zinc-100 sm:text-2xl">
                  See how a graph becomes code
                </h3>
                <p id="start-welcome-description" className="mt-1 text-sm leading-relaxed text-zinc-300">
                  Connect nodes to build a program. VVS generates editable source code.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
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

          <footer className="border-t border-zinc-800 px-4 py-3 sm:px-8">
            <p className="max-w-prose text-xs leading-relaxed text-zinc-400">
              VVS began as a graduation project.{' '}
              <a href={ORIGINAL_VVS_REPOSITORY} className="rounded-sm text-zinc-200 underline decoration-zinc-500 underline-offset-4 hover:text-white focus-visible:outline-2 focus-visible:outline-indigo-400" onClick={dismiss}>
                Explore the original VVS repository
              </a>
              .
            </p>
          </footer>
        </div>
      </dialog>
    </>
  );
}
