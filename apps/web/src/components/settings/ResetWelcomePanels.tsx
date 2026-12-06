'use client';

import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { resetWelcomePanels } from '@/lib/uiPreferences';

export function ResetWelcomePanels({ onReset }: { onReset?: () => void }) {
  const [status, setStatus] = useState('');

  return (
    <div>
      <button
        type="button"
        className="inline-flex min-h-10 items-center gap-2 rounded-md px-2.5 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white focus-visible:outline-2 focus-visible:outline-indigo-400"
        onClick={() => {
          try {
            resetWelcomePanels();
          } catch {
            setStatus('This browser could not save the reset.');
            return;
          }
          onReset?.();
          setStatus('The Welcome panels will show the next time you open or refresh Start and the canvas.');
        }}
      >
        <RotateCcw size={14} aria-hidden="true" />
        Reset welcome panels
      </button>
      <p role="status" className="text-xs text-zinc-400">{status}</p>
    </div>
  );
}
