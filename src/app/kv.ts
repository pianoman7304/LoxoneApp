/** Tiny async key-value store: IndexedDB when available, in-memory otherwise (tests, private windows). */
export interface KV {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  /** keys starting with prefix, sorted */
  keys(prefix: string): Promise<string[]>;
}

export class MemoryKV implements KV {
  readonly m = new Map<string, unknown>();
  async get<T>(key: string) { return this.m.get(key) as T | undefined; }
  async set(key: string, value: unknown) { this.m.set(key, value); }
  async del(key: string) { this.m.delete(key); }
  async keys(prefix: string) { return [...this.m.keys()].filter((k) => k.startsWith(prefix)).sort(); }
}

export class IdbKV implements KV {
  private db: Promise<IDBDatabase>;
  constructor(name: string) {
    this.db = new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  private async tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.db;
    return new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction('kv', mode).objectStore('kv'));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  get<T>(key: string) { return this.tx<T | undefined>('readonly', (s) => s.get(key) as IDBRequest<T | undefined>); }
  async set(key: string, value: unknown) { await this.tx('readwrite', (s) => s.put(value, key)); }
  async del(key: string) { await this.tx('readwrite', (s) => s.delete(key)); }
  async keys(prefix: string) {
    const all = await this.tx<IDBValidKey[]>('readonly', (s) => s.getAllKeys(IDBKeyRange.bound(prefix, prefix + '￿')));
    return all.map(String).sort();
  }
}

export function createKV(name: string): KV {
  try {
    if (typeof indexedDB !== 'undefined') return new IdbKV(name);
  } catch { /* fall through */ }
  return new MemoryKV();
}
