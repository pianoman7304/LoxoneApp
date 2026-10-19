import { create } from 'zustand';
import type { ConnectionState } from '../lib/loxone/session';
import type { StoredAuth } from '../lib/loxone/session';
import { DEFAULT_MINISERVER_TZ } from '../lib/loxone/tz';
import type { FloorId } from '../lib/loxone/floors';
import type { StructureModel } from '../lib/loxone/structure';

export interface Profile { host: string; port: number; tls: boolean; user: string; serial?: string; auth: StoredAuth | null }
export interface Settings {
  readOnly: boolean;
  favourites: string[] | null; // null = use defaults
  pinnedRooms: string[] | null;
  floorOverrides: Record<string, FloorId>;
  theme: 'system' | 'light' | 'dark';
  /** IANA zone of the Miniserver's clock (V1 statistics, local-midnight boundaries, override timers) */
  miniserverTz: string;
}
export interface Toast { id: number; text: string; kind: 'info' | 'error' | 'success' }
export interface BridgeDefaults { host: string; port: number; tls: boolean; user: string; serial: string; readOnly: boolean; mock: boolean }

export const defaultSettings: Settings = { readOnly: false, favourites: null, pinnedRooms: null, floorOverrides: {}, theme: 'system', miniserverTz: DEFAULT_MINISERVER_TZ };

function load<T>(key: string, fallback: T): T {
  try { const s = localStorage.getItem(key); return s ? { ...fallback, ...JSON.parse(s) } : fallback; } catch { return fallback; }
}
export function persist(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

export interface AppState {
  booted: boolean;
  profile: Profile | null;
  model: StructureModel | null;
  conn: ConnectionState;
  /** true while showing cached structure/values that have not been confirmed by the Miniserver in this session */
  stale: boolean;
  snapshotAt: number | null;
  settings: Settings;
  bridge: BridgeDefaults | null;
  toasts: Toast[];
  loggingIn: boolean;
  loginError: string | null;
  setSettings(p: Partial<Settings>): void;
  toast(text: string, kind?: Toast['kind']): void;
  dismissToast(id: number): void;
}

let toastId = 1;
export const useApp = create<AppState>((set, get) => ({
  booted: false,
  profile: null,
  model: null,
  conn: { phase: 'idle' },
  stale: false,
  snapshotAt: null,
  settings: load<Settings>('lox.settings.v1', defaultSettings),
  bridge: null,
  toasts: [],
  loggingIn: false,
  loginError: null,
  setSettings: (p) => { const s = { ...get().settings, ...p }; persist('lox.settings.v1', s); set({ settings: s }); },
  toast: (text, kind = 'info') => {
    const id = toastId++;
    set((st) => ({ toasts: [...st.toasts.slice(-2), { id, text, kind }] }));
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 6000 : 2500);
  },
  dismissToast: (id) => set((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) })),
}));

export const loadProfile = (): Profile | null => {
  try { const s = localStorage.getItem('lox.profile.v1'); return s ? (JSON.parse(s) as Profile) : null; } catch { return null; }
};
export const saveProfile = (p: Profile | null): void => {
  try { if (p) localStorage.setItem('lox.profile.v1', JSON.stringify(p)); else localStorage.removeItem('lox.profile.v1'); } catch { /* ignore */ }
};
