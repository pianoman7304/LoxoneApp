import { create } from 'zustand';

/**
 * Visualization password for secured controls (P0-4). Held in memory only: never in localStorage,
 * IndexedDB, logs or the persisted profile. It is keyed by Miniserver host + user, expires after `ttlMs`
 * (default 5 minutes) and is cleared on sign-out, on login/connect, when the page is hidden or leaves (pagehide),
 * and when the Miniserver says it is wrong.
 */
export class VisuPasswordCache {
  private pw: string | null = null;
  private scope: string | null = null;
  private expires = 0;
  constructor(private readonly ttlMs = 5 * 60_000, private readonly now: () => number = () => Date.now()) {}
  get(scope: string): string | null {
    if (this.pw !== null && (this.scope !== scope || this.now() >= this.expires)) this.clear();
    return this.pw;
  }
  set(scope: string, pw: string): void { this.pw = pw; this.scope = scope; this.expires = this.now() + this.ttlMs; }
  clear(): void { this.pw = null; this.scope = null; this.expires = 0; }
  get hasValue(): boolean { return this.pw !== null; }
}

export const visuCache = new VisuPasswordCache();

/** The cache scope of a Miniserver account: the password of one user on one host is never offered to another. */
export const visuScope = (host: string, user: string): string => `${host.toLowerCase()}|${user}`;

/**
 * Three wrong visualization passwords in a row, then a 30 s cooldown (per host + user): the Miniserver blocks a user
 * after too many failed attempts, so the app must not hammer it.
 */
export class VisuAttemptGuard {
  private fails = new Map<string, number>();
  private until = new Map<string, number>();
  constructor(readonly maxTries = 3, readonly cooldownMs = 30_000, private readonly now: () => number = () => Date.now()) {}
  /** seconds left of a cooldown, 0 when attempts are allowed */
  blockedForSec(scope: string): number {
    const u = this.until.get(scope) ?? 0;
    if (u <= this.now()) { if (u) { this.until.delete(scope); this.fails.delete(scope); } return 0; }
    return Math.ceil((u - this.now()) / 1000);
  }
  triesLeft(scope: string): number { return this.blockedForSec(scope) > 0 ? 0 : this.maxTries - (this.fails.get(scope) ?? 0); }
  fail(scope: string): void {
    const n = (this.fails.get(scope) ?? 0) + 1;
    this.fails.set(scope, n);
    if (n >= this.maxTries) this.until.set(scope, this.now() + this.cooldownMs);
  }
  reset(scope: string): void { this.fails.delete(scope); this.until.delete(scope); }
}

export const visuGuard = new VisuAttemptGuard();

/** thrown by `verify` while the cooldown is running */
export class VisuCooldownError extends Error {
  constructor(readonly seconds: number) { super(`Too many wrong passwords. Try again in ${seconds} s.`); this.name = 'VisuCooldownError'; }
}

export interface VisuPrompt {
  controlName: string;
  scope: string;
  /** checks the password against the Miniserver (checkuservisupwd) without triggering the control; throws VisuCooldownError while blocked */
  verify(pw: string): Promise<boolean>;
  resolve(pw: string | null): void;
}

export const useVisuPrompt = create<{ prompt: VisuPrompt | null; open(p: VisuPrompt): void; close(): void }>((set, get) => ({
  prompt: null,
  // a second prompt cancels the first (its caller gets null) instead of orphaning its promise
  open: (prompt) => { get().prompt?.resolve(null); set({ prompt }); },
  close: () => set({ prompt: null }),
}));

/** Asks the user for the visualization password; resolves with the verified password or null (cancelled). */
export function askVisuPassword(controlName: string, scope: string, verify: VisuPrompt['verify']): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const me: VisuPrompt = {
      controlName, scope, verify,
      resolve: (pw) => {
        if (done) return;
        done = true;
        if (useVisuPrompt.getState().prompt === me) useVisuPrompt.getState().close();
        resolve(pw);
      },
    };
    useVisuPrompt.getState().open(me);
  });
}

/** Register the lifecycle hooks that wipe the password (page hidden or gone). Returns an unregister function. */
export function clearVisuOnBackground(doc: Document = document, win: Window = window): () => void {
  const hidden = () => { if (doc.visibilityState === 'hidden') visuCache.clear(); };
  const gone = () => visuCache.clear();
  doc.addEventListener('visibilitychange', hidden);
  win.addEventListener('pagehide', gone);
  return () => { doc.removeEventListener('visibilitychange', hidden); win.removeEventListener('pagehide', gone); };
}
