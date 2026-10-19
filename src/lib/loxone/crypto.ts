/**
 * Crypto helpers built on Web Crypto (available in browsers, Tauri webviews and Node >= 19).
 * - SHA1/SHA256 hashes and HMACs for the token handshake
 * - RSA PKCS#1 v1.5 encryption of the AES session key (Web Crypto has no RSAES-PKCS1-v1_5,
 *   so it is implemented here with BigInt; the Miniserver requires exactly this padding)
 * - AES-256-CBC with zero-byte padding (Web Crypto only offers PKCS#7; see aesCbcZero*)
 */
export type HashAlg = 'SHA1' | 'SHA256';

const subtle = (): SubtleCrypto => globalThis.crypto.subtle;
const enc = new TextEncoder();

export function normalizeAlg(alg: string | undefined): HashAlg {
  const a = (alg ?? 'SHA1').toUpperCase().replace('-', '');
  return a === 'SHA256' ? 'SHA256' : 'SHA1';
}

export function hexEncode(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

export function hexDecode(h: string): Uint8Array {
  if (h.length % 2 !== 0 || /[^0-9a-f]/i.test(h)) throw new Error('Invalid hex string');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function base64Encode(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function base64Decode(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}

const algName = (a: HashAlg) => (a === 'SHA256' ? 'SHA-256' : 'SHA-1');

export async function hashHex(alg: HashAlg, text: string): Promise<string> {
  const d = await subtle().digest(algName(alg), enc.encode(text));
  return hexEncode(new Uint8Array(d));
}

export async function hmacHex(alg: HashAlg, key: Uint8Array, text: string): Promise<string> {
  const k = await subtle().importKey('raw', key as BufferSource, { name: 'HMAC', hash: algName(alg) }, false, ['sign']);
  const sig = await subtle().sign('HMAC', k, enc.encode(text));
  return hexEncode(new Uint8Array(sig));
}

// ------------------------------------------------------------------ AES-CBC zero padding

const BLOCK = 16;

async function aesKey(key: Uint8Array, usage: KeyUsage): Promise<CryptoKey> {
  return subtle().importKey('raw', key as BufferSource, { name: 'AES-CBC' }, false, [usage]);
}

/** AES-256-CBC, zero-byte padding (the Miniserver's scheme). */
export async function aesCbcZeroEncrypt(key: Uint8Array, iv: Uint8Array, plain: Uint8Array): Promise<Uint8Array> {
  const padded = new Uint8Array(Math.ceil(Math.max(plain.length, 1) / BLOCK) * BLOCK);
  padded.set(plain);
  // Web Crypto appends one PKCS#7 block; CBC is a prefix code, so just drop that block.
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: iv as BufferSource }, await aesKey(key, 'encrypt'), padded as BufferSource));
  return ct.subarray(0, padded.length);
}

export async function aesCbcZeroDecrypt(key: Uint8Array, iv: Uint8Array, cipher: Uint8Array): Promise<Uint8Array> {
  if (cipher.length % BLOCK !== 0 || cipher.length === 0) throw new Error('Bad ciphertext length');
  // Craft a trailing block that decrypts to a valid PKCS#7 block (16 x 0x10) so Web Crypto accepts it.
  const last = cipher.subarray(cipher.length - BLOCK);
  const tail = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: last as BufferSource }, await aesKey(key, 'encrypt'), new Uint8Array(0)));
  const full = new Uint8Array(cipher.length + BLOCK);
  full.set(cipher);
  full.set(tail.subarray(0, BLOCK), cipher.length);
  const plain = new Uint8Array(await subtle().decrypt({ name: 'AES-CBC', iv: iv as BufferSource }, await aesKey(key, 'decrypt'), full as BufferSource));
  let end = plain.length;
  while (end > 0 && plain[end - 1] === 0) end--;
  return plain.subarray(0, end);
}

// ------------------------------------------------------------------ RSA PKCS#1 v1.5

export interface RsaPublicKey { n: bigint; e: bigint; size: number }

function readLen(d: Uint8Array, o: number): { len: number; next: number } {
  const b = d[o];
  if (b < 0x80) return { len: b, next: o + 1 };
  const n = b & 0x7f;
  let len = 0;
  for (let i = 0; i < n; i++) len = len * 256 + d[o + 1 + i];
  return { len, next: o + 1 + n };
}

function bytesToBig(b: Uint8Array): bigint {
  let r = 0n;
  for (const x of b) r = (r << 8n) | BigInt(x);
  return r;
}

function bigToBytes(v: bigint, size: number): Uint8Array {
  const out = new Uint8Array(size);
  for (let i = size - 1; i >= 0; i--) { out[i] = Number(v & 0xffn); v >>= 8n; }
  return out;
}

const RSA_OID = [0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01];

/**
 * Extract the RSA public key from PEM or DER. Accepts X.509 SubjectPublicKeyInfo as well as a
 * full certificate (the Miniserver has returned both over the years): the rsaEncryption OID is
 * located, followed by BIT STRING { SEQUENCE { INTEGER n, INTEGER e } }.
 */
export function parseRsaPublicKey(input: string | Uint8Array): RsaPublicKey {
  let der: Uint8Array;
  if (typeof input === 'string') {
    const b64 = input.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
    der = base64Decode(b64);
  } else der = input;
  let idx = -1;
  outer: for (let i = 0; i + RSA_OID.length < der.length; i++) {
    for (let j = 0; j < RSA_OID.length; j++) if (der[i + j] !== RSA_OID[j]) continue outer;
    idx = i + RSA_OID.length;
    break;
  }
  if (idx < 0) throw new Error('No RSA public key found');
  let o = idx;
  if (der[o] === 0x05) o += 2; // NULL parameters
  if (der[o] !== 0x03) throw new Error('Expected BIT STRING');
  o = readLen(der, o + 1).next + 1; // skip unused-bits byte
  if (der[o] !== 0x30) throw new Error('Expected SEQUENCE');
  o = readLen(der, o + 1).next;
  if (der[o] !== 0x02) throw new Error('Expected INTEGER (n)');
  const ln = readLen(der, o + 1);
  let nb = der.subarray(ln.next, ln.next + ln.len);
  o = ln.next + ln.len;
  if (der[o] !== 0x02) throw new Error('Expected INTEGER (e)');
  const le = readLen(der, o + 1);
  const eb = der.subarray(le.next, le.next + le.len);
  while (nb.length > 1 && nb[0] === 0) nb = nb.subarray(1);
  return { n: bytesToBig(nb), e: bytesToBig(eb), size: nb.length };
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let r = 1n;
  base %= mod;
  while (exp > 0n) {
    if (exp & 1n) r = (r * base) % mod;
    base = (base * base) % mod;
    exp >>= 1n;
  }
  return r;
}

/** RSAES-PKCS1-v1_5 encrypt (block type 02, random non-zero padding). */
export function rsaPkcs1Encrypt(key: RsaPublicKey, message: Uint8Array, rnd: (n: number) => Uint8Array = randomBytes): Uint8Array {
  const k = key.size;
  if (message.length > k - 11) throw new Error('Message too long for RSA key');
  const em = new Uint8Array(k);
  em[1] = 0x02;
  const psLen = k - message.length - 3;
  const ps = rnd(psLen);
  for (let i = 0; i < psLen; i++) {
    while (ps[i] === 0) ps[i] = rnd(1)[0];
  }
  em.set(ps, 2);
  em[2 + psLen] = 0;
  em.set(message, 3 + psLen);
  return bigToBytes(modPow(bytesToBig(em), key.e, key.n), k);
}

/** Inverse of rsaPkcs1Encrypt; used by the mock Miniserver and the tests. */
export function rsaPkcs1Decrypt(n: bigint, d: bigint, size: number, cipher: Uint8Array): Uint8Array {
  const em = bigToBytes(modPow(bytesToBig(cipher), d, n), size);
  if (em[0] !== 0 || em[1] !== 2) throw new Error('Bad PKCS#1 padding');
  let i = 2;
  while (i < em.length && em[i] !== 0) i++;
  return em.subarray(i + 1);
}

/** Session cipher negotiated through jdev/sys/keyexchange. */
export interface SessionCipher { key: Uint8Array; iv: Uint8Array }

export function newSessionCipher(): SessionCipher {
  return { key: randomBytes(32), iv: randomBytes(16) };
}

/** Value for jdev/sys/keyexchange/{...}: base64(RSA("{keyHex}:{ivHex}")). */
export function buildKeyExchange(pub: RsaPublicKey, c: SessionCipher): string {
  const payload = enc.encode(`${hexEncode(c.key)}:${hexEncode(c.iv)}`);
  return base64Encode(rsaPkcs1Encrypt(pub, payload));
}

/** Encrypts "salt/{salt}/{cmd}" and returns the full "jdev/sys/enc/{urlencoded base64}" command. */
export async function encryptCommand(c: SessionCipher, cmd: string, salt: string, fenc = false): Promise<string> {
  const ct = await aesCbcZeroEncrypt(c.key, c.iv, enc.encode(`salt/${salt}/${cmd}`));
  return `jdev/sys/${fenc ? 'fenc' : 'enc'}/${encodeURIComponent(base64Encode(ct))}`;
}

export async function decryptResponse(c: SessionCipher, b64: string): Promise<string> {
  return new TextDecoder().decode(await aesCbcZeroDecrypt(c.key, c.iv, base64Decode(b64)));
}

export function randomSalt(bytes = 2): string {
  return hexEncode(randomBytes(bytes));
}
