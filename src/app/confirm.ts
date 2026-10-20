import { create } from 'zustand';
import type { ConfirmSpec } from '../lib/loxone/controls';

/**
 * Promise-based confirmation sheet for commands that open a way in or disarm the alarm (P0-3). The host is mounted once in the Shell;
 * a second request cancels the first (its caller gets `false`) instead of orphaning a promise.
 */
export interface ConfirmPrompt extends ConfirmSpec { resolve(ok: boolean): void }

export const useConfirmPrompt = create<{ prompt: ConfirmPrompt | null; open(p: ConfirmPrompt): void; close(): void }>((set, get) => ({
  prompt: null,
  open: (prompt) => { get().prompt?.resolve(false); set({ prompt }); },
  close: () => set({ prompt: null }),
}));

export function askConfirm(spec: ConfirmSpec): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const me: ConfirmPrompt = {
      ...spec,
      resolve: (ok) => {
        if (done) return;
        done = true;
        if (useConfirmPrompt.getState().prompt === me) useConfirmPrompt.getState().close();
        resolve(ok);
      },
    };
    useConfirmPrompt.getState().open(me);
  });
}
