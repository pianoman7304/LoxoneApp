/** JSON.parse that returns `{}` for anything that is not an object (Loxone text states are often empty or malformed). */
export function parseJsonObject<T extends object = Record<string, unknown>>(s: string | undefined): T {
  if (!s) return {} as T;
  try { const v = JSON.parse(s); return v && typeof v === 'object' && !Array.isArray(v) ? (v as T) : ({} as T); } catch { return {} as T; }
}
