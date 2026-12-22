import crypto from 'node:crypto';
import { parseLL } from '@bramasole/core/loxone/session';
import { describe, expect, it } from 'vitest';
import {
  buildAuthWithToken, buildGetJwt, computeLoginHmac, computePwHash, computeTokenHmac, generateClientUuid, parseKey2, validUntilToDate, LOX_EPOCH,
} from '@bramasole/core/loxone/auth';
import {
  aesCbcZeroDecrypt, aesCbcZeroEncrypt, buildKeyExchange, decryptResponse, encryptCommand, hexDecode, hexEncode, newSessionCipher, parseRsaPublicKey, rsaPkcs1Decrypt, rsaPkcs1Encrypt,
} from '@bramasole/core/loxone/crypto';

const nodeHash = (alg: string, s: string) => crypto.createHash(alg).update(s).digest('hex');
const nodeHmac = (alg: string, keyHex: string, s: string) => crypto.createHmac(alg, Buffer.from(keyHex, 'hex')).update(s).digest('hex');

describe('auth hashing (vectors computed with Node crypto)', () => {
  for (const [alg, node] of [['SHA1', 'sha1'], ['SHA256', 'sha256']] as const) {
    it(`${alg}: pwHash = UPPER(hash("pw:salt")) and hmac = HMAC(key, "user:pwHash")`, async () => {
      const k = parseKey2({ key: '41424344454647484950415243445a4546474849', salt: '0a1b2c3d4e5f', hashAlg: alg });
      const pwHash = await computePwHash('s3cret!', k);
      expect(pwHash).toBe(nodeHash(node, 's3cret!:0a1b2c3d4e5f').toUpperCase());
      expect(pwHash).toMatch(/^[0-9A-F]+$/);
      const hmac = await computeLoginHmac('oli', pwHash, k);
      expect(hmac).toBe(nodeHmac(node, k.key, `oli:${pwHash}`));
      expect(hmac).toBe(hmac.toLowerCase()); // "do not convert to upper or lower case"
    });
  }

  it('defaults to SHA1 when hashAlg is absent and accepts "SHA-256"', () => {
    expect(parseKey2({ key: 'aa', salt: 'bb' }).hashAlg).toBe('SHA1');
    expect(parseKey2('{"key":"aa","salt":"bb","hashAlg":"SHA-256"}').hashAlg).toBe('SHA256');
    expect(() => parseKey2({})).toThrow();
  });

  it('builds getjwt with permission 4, client uuid and url-encoded info', async () => {
    const k = parseKey2({ key: 'aabbccdd', salt: 'salt', hashAlg: 'SHA256' });
    const cmd = await buildGetJwt('oli w', 'pw', k, '098802e1-02b4-603c-ffffeee000d80cfd', "Oli's iPhone");
    const parts = cmd.split('/');
    expect(parts.slice(0, 3)).toEqual(['jdev', 'sys', 'getjwt']);
    expect(parts[4]).toBe('oli%20w');
    expect(parts[5]).toBe('4');
    expect(parts[6]).toBe('098802e1-02b4-603c-ffffeee000d80cfd');
    expect(decodeURIComponent(parts[7])).toBe("Oli's iPhone");
  });

  it('authwithtoken uses HMAC(key, token)', async () => {
    const cmd = await buildAuthWithToken('oli', 'tok.en.value', 'deadbeef', 'SHA256');
    expect(cmd).toBe(`authwithtoken/${nodeHmac('sha256', 'deadbeef', 'tok.en.value')}/oli`);
    expect(await computeTokenHmac('x', 'deadbeef', 'SHA1')).toBe(nodeHmac('sha1', 'deadbeef', 'x'));
  });

  it('converts validUntil (seconds since 2009-01-01)', () => {
    expect(LOX_EPOCH).toBe(Date.UTC(2009, 0, 1) / 1000);
    expect(validUntilToDate(0).toISOString()).toBe('2009-01-01T00:00:00.000Z');
    expect(validUntilToDate(86400).toISOString()).toBe('2009-01-02T00:00:00.000Z');
  });

  it('generates client uuids in the documented 8-4-4-16 form', () => {
    expect(generateClientUuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{16}$/);
  });
});

describe('command encryption (RSA PKCS#1 v1.5 + AES-256-CBC zero padding)', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spki = publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
  const jwk = privateKey.export({ format: 'jwk' }) as { n: string; d: string };
  const big = (s: string) => BigInt('0x' + Buffer.from(s, 'base64url').toString('hex'));

  it('parses an SPKI public key from PEM, bare DER and a CERTIFICATE-wrapped blob', () => {
    const b64 = spki.toString('base64');
    const a = parseRsaPublicKey(`-----BEGIN PUBLIC KEY-----\n${b64}\n-----END PUBLIC KEY-----`);
    const b = parseRsaPublicKey(new Uint8Array(spki));
    const c = parseRsaPublicKey(`-----BEGIN CERTIFICATE-----${b64}-----END CERTIFICATE-----`);
    for (const k of [a, b, c]) { expect(k.size).toBe(256); expect(k.e).toBe(65537n); expect(k.n).toBe(big(jwk.n)); }
  });

  it('rejects data without an RSA key', () => {
    expect(() => parseRsaPublicKey('AAAA')).toThrow();
  });

  it('RSA-encrypts so that an independent decryptor recovers the message', () => {
    const pub = parseRsaPublicKey(new Uint8Array(spki));
    const msg = new TextEncoder().encode('00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff:00112233445566778899aabbccddeeff');
    const ct = rsaPkcs1Encrypt(pub, msg);
    expect(ct.length).toBe(256);
    expect(rsaPkcs1Decrypt(big(jwk.n), big(jwk.d), 256, ct)).toEqual(msg);
    // ciphertext is randomised
    expect(hexEncode(rsaPkcs1Encrypt(pub, msg))).not.toBe(hexEncode(ct));
  });

  it('is compatible with Node publicEncrypt (PKCS1 padding) decrypting via our unpadder', () => {
    const msg = Buffer.from('k:iv');
    const ct = crypto.publicEncrypt({ key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING }, msg);
    expect(Buffer.from(rsaPkcs1Decrypt(big(jwk.n), big(jwk.d), 256, new Uint8Array(ct)))).toEqual(msg);
  });

  it('AES-256-CBC zero padding matches Node (autoPadding off) both ways', async () => {
    const key = crypto.randomBytes(32), iv = crypto.randomBytes(16);
    for (const text of ['salt/ab12/jdev/sys/getjwt/x', 'exactly16bytes!!', 'a', 'ünïcode ✓ text over one block long']) {
      const plain = new TextEncoder().encode(text);
      const ours = await aesCbcZeroEncrypt(new Uint8Array(key), new Uint8Array(iv), plain);
      const pad = Buffer.alloc(Math.ceil(plain.length / 16) * 16);
      Buffer.from(plain).copy(pad);
      const c = crypto.createCipheriv('aes-256-cbc', key, iv); c.setAutoPadding(false);
      const theirs = Buffer.concat([c.update(pad), c.final()]);
      expect(Buffer.from(ours)).toEqual(theirs);
      expect(new TextDecoder().decode(await aesCbcZeroDecrypt(new Uint8Array(key), new Uint8Array(iv), new Uint8Array(theirs)))).toBe(text);
    }
  });

  it('buildKeyExchange produces base64 RSA of "{keyHex}:{ivHex}"', () => {
    const pub = parseRsaPublicKey(new Uint8Array(spki));
    const c = newSessionCipher();
    const b64 = buildKeyExchange(pub, c);
    const plain = Buffer.from(rsaPkcs1Decrypt(big(jwk.n), big(jwk.d), 256, new Uint8Array(Buffer.from(b64, 'base64')))).toString();
    expect(plain).toBe(`${hexEncode(c.key)}:${hexEncode(c.iv)}`);
    expect(hexDecode(hexEncode(c.key))).toEqual(c.key);
  });

  it('encryptCommand wraps "salt/{salt}/{cmd}" as jdev/sys/enc/{urlencoded base64}', async () => {
    const c = newSessionCipher();
    const out = await encryptCommand(c, 'authwithtoken/abc/oli', 'beef');
    expect(out.startsWith('jdev/sys/enc/')).toBe(true);
    const b64 = decodeURIComponent(out.slice('jdev/sys/enc/'.length));
    expect(await decryptResponse(c, b64)).toBe('salt/beef/authwithtoken/abc/oli');
    expect((await encryptCommand(c, 'x', 'ab', true)).startsWith('jdev/sys/fenc/')).toBe(true);
  });
});

describe('real Miniserver formats (firmware 17.1.7.27, observed read-only; values here are randomised)', () => {
  it('getPublicKey: a 4096-bit SPKI inside CERTIFICATE headers with no line breaks, wrapped in the LL envelope', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 4096 });
    const spki = publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
    const jwk = privateKey.export({ format: 'jwk' }) as { n: string; d: string };
    // the real reply: header, base64 and footer on one line, the whole thing a JSON string value
    const body = JSON.stringify({ LL: { control: 'dev/sys/getPublicKey', value: `-----BEGIN CERTIFICATE-----${spki.toString('base64')}-----END CERTIFICATE-----`, Code: '200' } });
    const ll = parseLL(body)!;
    const pub = parseRsaPublicKey(String(ll.value));
    expect(pub.size).toBe(512);
    expect(pub.e).toBe(65537n);
    expect(pub.n).toBe(BigInt('0x' + Buffer.from(jwk.n, 'base64url').toString('hex')));
    // 32-byte key + ":" + 16-byte iv in hex is 97 bytes: fits easily and round-trips through our encryptor
    const c = newSessionCipher();
    const kx = buildKeyExchange(pub, c);
    const plain = Buffer.from(rsaPkcs1Decrypt(pub.n, BigInt('0x' + Buffer.from(jwk.d, 'base64url').toString('hex')), 512, new Uint8Array(Buffer.from(kx, 'base64')))).toString();
    expect(plain).toBe(`${hexEncode(c.key)}:${hexEncode(c.iv)}`);
  }, 60_000);

  it('cfg/api: the value is a python-style dict (single quotes), so it is a string and is never JSON.parsed', () => {
    const body = `{"LL": { "control": "dev/cfg/api", "value": "{'snr': '50:4F:94:00:00:00', 'version':'17.1.7.27', 'hasEventSlots':true, 'isInTrust':false, 'local':true,'certTLD':'com'}", "Code": "200"}}`;
    const ll = parseLL(body)!;
    expect(ll.code).toBe(200);
    expect(typeof ll.value).toBe('string');
    expect(() => JSON.parse(ll.value)).toThrow();
  });

  it('getkey2: key AND salt are hex strings. The key is hex-decoded for the HMAC, the salt is used verbatim in "pw:salt"', async () => {
    const key = crypto.randomBytes(40).toString('hex'); // the real key is 40 bytes (80 hex chars)
    const salt = crypto.randomBytes(35).toString('hex'); // and the real salt 35 bytes (70 hex chars): not a multiple of any hash block
    const reply = JSON.stringify({ LL: { control: 'dev/sys/getkey2/admin', value: { key, salt, hashAlg: 'SHA1' }, Code: '200' } });
    const k2 = parseKey2(parseLL(reply)!.value);
    expect(k2).toEqual({ key, salt, hashAlg: 'SHA1' });
    const pwHash = await computePwHash('pässword', k2);
    expect(pwHash).toBe(crypto.createHash('sha1').update(`pässword:${salt}`).digest('hex').toUpperCase()); // salt as the literal hex text
    expect(await computeLoginHmac('admin', pwHash, k2)).toBe(crypto.createHmac('sha1', Buffer.from(key, 'hex')).update(`admin:${pwHash}`).digest('hex')); // key as bytes
    // a getkey2 whose value arrives as a JSON string (older firmware) parses the same way
    expect(parseKey2(JSON.stringify({ key, salt, hashAlg: 'SHA1' }))).toEqual(k2);
  });
});
