import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './transports/tauri';

/**
 * Secret storage (F16). In the native app the token lives in the macOS/iOS Keychain (Rust commands in
 * src-tauri/src/secrets.rs). The localStorage fallback exists ONLY for the browser dev build
 * (`npm run dev` against the mock); in the native app a Keychain failure is surfaced and the secret
 * stays in memory for that session, it is never silently written to localStorage.
 */
export interface SecretStore {
  readonly name: string;
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export class KeychainStore implements SecretStore {
  readonly name = 'keychain';
  get(key: string) { return invoke<string | null>('secret_get', { key }); }
  async set(key: string, value: string) { await invoke('secret_set', { key, value }); }
  async delete(key: string) { await invoke('secret_delete', { key }); }
}

export class BrowserDevStore implements SecretStore {
  readonly name = 'localStorage (browser dev only)';
  private k = (key: string) => `lox.secret.${key}`;
  async get(key: string) { try { return localStorage.getItem(this.k(key)); } catch { return null; } }
  async set(key: string, value: string) { try { localStorage.setItem(this.k(key), value); } catch { /* unavailable */ } }
  async delete(key: string) { try { localStorage.removeItem(this.k(key)); } catch { /* unavailable */ } }
}

export class MemorySecretStore implements SecretStore {
  readonly name = 'memory';
  readonly m = new Map<string, string>();
  async get(key: string) { return this.m.get(key) ?? null; }
  async set(key: string, value: string) { this.m.set(key, value); }
  async delete(key: string) { this.m.delete(key); }
}

export const createSecretStore = (): SecretStore => (isTauri() ? new KeychainStore() : new BrowserDevStore());
