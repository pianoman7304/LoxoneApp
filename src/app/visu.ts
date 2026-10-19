import { create } from 'zustand';

/**
 * Visualization password for secured controls (P0-4). Held in memory only: never in localStorage,
 * IndexedDB, logs or the persisted profile. It expires after `ttlMs` (default 5 minutes) and is cleared
 * on sign-out, when the page is hidden for good, and when the Miniserver says it is wrong.
 */
export class VisuPasswordCache {
  private pw: string | null = null;
  private expires = 0;
  constructor(private readonly ttlMs = 5 * 60_000, private readonly now: () => number = () => Date.now()) {}
  get(): string | null {
    if (this.pw !== null && this.now() >= this.expires) this.clear();
    return this.pw;
  }
  set(pw: string): void { this.pw = pw; this.expires = this.now() + this.ttlMs; }
  clear(): void { this.pw = null; this.expires = 0; }
}

export const visuCache = new VisuPasswordCache();

export interface VisuPrompt {
  controlName: string;
  /** checks the password against the Miniserver (checkuservisupwd) without triggering the control */
  verify(pw: string): Promise<boolean>;
  resolve(pw: string | null): void;
}

export const useVisuPrompt = create<{ prompt: VisuPrompt | null; open(p: VisuPrompt): void; close(): void }>((set) => ({
  prompt: null,
  open: (prompt) => set({ prompt }),
  close: () => set({ prompt: null }),
}));

/** Asks the user for the visualization password; resolves with the verified password or null (cancelled). */
export function askVisuPassword(controlName: string, verify: VisuPrompt['verify']): Promise<string | null> {
  return new Promise((resolve) => {
    useVisuPrompt.getState().open({
      controlName, verify,
      resolve: (pw) => { useVisuPrompt.getState().close(); resolve(pw); },
    });
  });
}
