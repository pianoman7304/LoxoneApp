import { create } from 'zustand';
import { createSecretStore, type SecretStore } from '../lib/secrets';
import type { ConnectionState } from '@bramasole/core/loxone/session';
import type { StoredAuth } from '@bramasole/core/loxone/session';
import { DEFAULT_MINISERVER_TZ } from '@bramasole/core/loxone/tz';
import type { PersistedMap } from '@bramasole/core/house/mapping';
import type { HouseMode } from '@bramasole/core/house/overlay';
import type { FloorId } from '@bramasole/core/loxone/floors';
import type { StructureModel } from '@bramasole/core/loxone/structure';

export interface Profile { host: string; port: number; tls: boolean; user: string; serial?: string; auth: StoredAuth | null }
export interface Settings {
  readOnly: boolean;
  favourites: string[] | null; // null = use defaults
  pinnedRooms: string[] | null;
  floorOverrides: Record<string, FloorId>;
  theme: 'system' | 'light' | 'dark';
  /** IANA zone of the Miniserver's clock (V1 statistics, local-midnight boundaries, override timers) */
  miniserverTz: string;
  /** the user closed the first-run "Assign floors" sheet */
  floorsPromptDismissed: boolean;
  house: HouseSettings;
  /** P0-2: per host, whether the user approved ('approved') or declined an unencrypted token exchange when fenc fails. Absent = ask. */
  fencFallback: Record<string, 'approved' | 'declined'>;
  /** P1-1e: show raw STATES and control type names on device pages */
  expertDetails: boolean;
  /** P0-5: per control (uuidAction), "ask" confirms every command, "never" none; absent = the rules by control type and name (Expert details) */
  confirmOverride: Record<string, 'ask' | 'never'>;
}

export interface HouseSettings {
  renderer: 'auto' | '3d' | '2d';
  mode: HouseMode;
  level: 'all' | 'UG' | 'EG' | 'OG';
  /** modelRoomId -> Loxone room (uuid + name), null = explicitly "not a Loxone room". Only manual choices live here. */
  map: PersistedMap;
  /** the performance probe switched to 2D; remembered until the user picks 3D again */
  perfFallback: boolean;
  /** load the far surroundings (terrain, neighbours, mountains) in the 3D view; desktop only */
  surroundings: boolean;
  /** 3D render style: a neutral architectural model (default) or the realistic garden scene */
  style: 'model' | 'realistic';
}
export interface Toast { id: number; text: string; kind: 'info' | 'error' | 'success' }
export interface BridgeDefaults { host: string; port: number; tls: boolean; user: string; serial: string; readOnly: boolean; mock: boolean }

export const defaultSettings: Settings = { readOnly: false, favourites: null, pinnedRooms: null, floorOverrides: {}, theme: 'system', miniserverTz: DEFAULT_MINISERVER_TZ, floorsPromptDismissed: false, fencFallback: {}, expertDetails: false, confirmOverride: {}, house: { renderer: 'auto', mode: 'lights', level: 'all', map: {}, perfFallback: false, surroundings: false, style: 'model' } };

function load<T>(key: string, fallback: T): T {
  try {
    const s = localStorage.getItem(key);
    if (!s) return fallback;
    const parsed = JSON.parse(s);
    const merged = { ...fallback, ...parsed } as Record<string, unknown>;
    // nested defaults (settings saved before a field existed)
    if (parsed && typeof parsed.house === 'object' && (fallback as Record<string, unknown>).house) merged.house = { ...(fallback as Record<string, any>).house, ...parsed.house };
    return merged as T;
  } catch { return fallback; }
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
  /** state values are known (a cached snapshot or the first live frame): before that nothing may show a default as a fact (P0-6) */
  statesReady: boolean;
  /** control uuid -> Unix ms of the last pulse this app sent (pushbutton hero: "Last pushed 19:42"); not persisted */
  lastPulse: Record<string, number>;
  snapshotAt: number | null;
  settings: Settings;
  bridge: BridgeDefaults | null;
  toasts: Toast[];
  loggingIn: boolean;
  loginError: string | null;
  /** P0-2: the Miniserver did not do fenc; the login screen asks the user whether to continue with an unencrypted token exchange */
  fencPrompt: { host: string; reason: 'refused' | 'timeout' | 'unreadable' | undefined; declined: boolean } | null;
  setSettings(p: Partial<Settings>): void;
  setHouse(p: Partial<HouseSettings>): void;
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
  statesReady: false,
  lastPulse: {},
  snapshotAt: null,
  settings: load<Settings>('lox.settings.v1', defaultSettings),
  bridge: null,
  toasts: [],
  loggingIn: false,
  loginError: null,
  fencPrompt: null,
  setSettings: (p) => { const s = { ...get().settings, ...p }; persist('lox.settings.v1', s); set({ settings: s }); },
  setHouse: (p) => { const s = { ...get().settings, house: { ...get().settings.house, ...p } }; persist('lox.settings.v1', s); set({ settings: s }); },
  toast: (text, kind = 'info') => {
    const id = toastId++;
    set((st) => ({ toasts: [...st.toasts.slice(-2), { id, text, kind }] }));
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 6000 : 2500);
  },
  dismissToast: (id) => set((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) })),
}));

/** Key of the sign-in token in the secret store. */
export const AUTH_SECRET_KEY = 'auth.v1';

type StoredProfile = Omit<Profile, 'auth'> & { auth?: StoredAuth | null };

let secrets: SecretStore = createSecretStore();
/** test hook */
export function setSecretStore(s: SecretStore): void { secrets = s; }
export function getSecretStore(): SecretStore { return secrets; }

/**
 * The profile (host, user, ...) is not secret and lives in localStorage; the token (`auth`) lives in the
 * secret store (Keychain). A profile saved by an older build with the token inline is migrated: the token
 * moves to the secret store and is removed from localStorage.
 */
export const loadProfile = async (): Promise<Profile | null> => {
  let raw: StoredProfile | null;
  try { const s = localStorage.getItem('lox.profile.v1'); raw = s ? (JSON.parse(s) as StoredProfile) : null; } catch { raw = null; }
  if (!raw) return null;
  let auth: StoredAuth | null = null;
  try {
    if (raw.auth) {
      auth = raw.auth;
      await secrets.set(AUTH_SECRET_KEY, JSON.stringify(auth));
      const { auth: _drop, ...rest } = raw;
      try { localStorage.setItem('lox.profile.v1', JSON.stringify(rest)); } catch { /* ignore */ }
    } else {
      const v = await secrets.get(AUTH_SECRET_KEY);
      auth = v ? (JSON.parse(v) as StoredAuth) : null;
    }
  } catch (e) {
    useApp.getState().toast(`Secure storage unavailable (${(e as Error).message}). Please sign in again.`, 'error');
  }
  return { ...raw, auth };
};

export const saveProfile = async (p: Profile | null): Promise<void> => {
  try {
    if (p) { const { auth: _auth, ...rest } = p; localStorage.setItem('lox.profile.v1', JSON.stringify(rest)); } else localStorage.removeItem('lox.profile.v1');
  } catch { /* ignore */ }
  try {
    if (p?.auth) await secrets.set(AUTH_SECRET_KEY, JSON.stringify(p.auth)); else await secrets.delete(AUTH_SECRET_KEY);
  } catch (e) {
    useApp.getState().toast(`Could not store the sign-in securely (${(e as Error).message}). You will need to sign in again next time.`, 'error');
  }
};
