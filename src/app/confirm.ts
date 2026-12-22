import { create } from 'zustand';
import type { ConfirmSpec } from '@bramasole/core/loxone/controls';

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

/** a confirmation nobody answers closes itself (R4-16): "Open" must not send against a state the user no longer sees */
export const CONFIRM_TIMEOUT_MS = 30_000;

export function askConfirm(spec: ConfirmSpec, timeoutMs: number = CONFIRM_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const me: ConfirmPrompt = {
      ...spec,
      resolve: (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (useConfirmPrompt.getState().prompt === me) useConfirmPrompt.getState().close();
        resolve(ok);
      },
    };
    useConfirmPrompt.getState().open(me);
    const timer = setTimeout(() => me.resolve(false), timeoutMs);
  });
}
