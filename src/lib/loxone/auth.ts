import { type HashAlg, hashHex, hexDecode, hmacHex, normalizeAlg } from './crypto';

/** Seconds between the Unix epoch and the Loxone epoch (2009-01-01 00:00:00). */
export const LOX_EPOCH = 1230768000;

export interface Key2Response { key: string; salt: string; hashAlg: HashAlg }

export function parseKey2(value: any): Key2Response {
  const v = typeof value === 'string' ? JSON.parse(value) : value;
  if (!v?.key || !v?.salt) throw new Error('Malformed getkey2 response');
  return { key: String(v.key), salt: String(v.salt), hashAlg: normalizeAlg(v.hashAlg) };
}

/** pwHash = UPPER(hashAlg("{pw}:{salt}")) */
export async function computePwHash(password: string, k: Key2Response): Promise<string> {
  return (await hashHex(k.hashAlg, `${password}:${k.salt}`)).toUpperCase();
}

/** hmac = hashAlg-HMAC(hexDecode(key), "{user}:{pwHash}") (hex, lowercase, unchanged) */
export async function computeLoginHmac(user: string, pwHash: string, k: Key2Response): Promise<string> {
  return hmacHex(k.hashAlg, hexDecode(k.key), `${user}:${pwHash}`);
}

/** HMAC(key, token) for authwithtoken / refreshjwt / checktoken / killtoken. */
export async function computeTokenHmac(token: string, key: string, alg: HashAlg): Promise<string> {
  return hmacHex(alg, hexDecode(key), token);
}

export async function buildGetJwt(user: string, password: string, k: Key2Response, clientUuid: string, info: string, permission = 4): Promise<string> {
  const pwHash = await computePwHash(password, k);
  const hmac = await computeLoginHmac(user, pwHash, k);
  return `jdev/sys/getjwt/${hmac}/${encodeURIComponent(user)}/${permission}/${clientUuid}/${encodeURIComponent(info)}`;
}

export async function buildAuthWithToken(user: string, token: string, key: string, alg: HashAlg): Promise<string> {
  return `authwithtoken/${await computeTokenHmac(token, key, alg)}/${encodeURIComponent(user)}`;
}

export async function buildRefreshJwt(user: string, token: string, key: string, alg: HashAlg): Promise<string> {
  return `jdev/sys/refreshjwt/${await computeTokenHmac(token, key, alg)}/${encodeURIComponent(user)}`;
}

export async function buildKillToken(user: string, token: string, key: string, alg: HashAlg): Promise<string> {
  return `jdev/sys/killtoken/${await computeTokenHmac(token, key, alg)}/${encodeURIComponent(user)}`;
}

/**
 * Secured-command hash (Communicating with the Miniserver V17, "Secured Commands"):
 * visuPwHash = UPPER(hashAlg("{visuPw}:{salt}")); hash = HMAC_hashAlg(hexDecode(key), visuPwHash).
 * `k` is the getvisusalt response ({key, salt, hashAlg}); hashAlg comes from that response.
 */
export async function computeVisuHash(visuPw: string, k: Key2Response): Promise<string> {
  const visuPwHash = (await hashHex(k.hashAlg, `${visuPw}:${k.salt}`)).toUpperCase();
  return hmacHex(k.hashAlg, hexDecode(k.key), visuPwHash);
}

export interface TokenInfo { token: string; validUntil: number; key?: string; unsecurePass?: boolean }

/** validUntil is seconds since 2009-01-01. */
export function validUntilToDate(validUntil: number): Date {
  return new Date((validUntil + LOX_EPOCH) * 1000);
}

/** A stable client uuid in the format "098802e1-02b4-603c-ffffeee000d80cfd". */
export function generateClientUuid(rnd: (n: number) => Uint8Array = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))): string {
  const b = rnd(16);
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16)}`;
}
