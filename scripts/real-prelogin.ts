/**
 * Pre-login checks against the REAL Miniserver in .env.local (LOX_HOST, LOX_USER). Read-only, no password needed:
 *   cfg/api, getPublicKey (parsed), WebSocket open, keyexchange, getkey2 (shape), and the full session reaching
 *   "needs-login / Sign in required". Never reads LOX_PASSWORD, never sends a control command, never prints serials.
 */
import { loadEnvLocal } from './env';
import { NodeTransport } from '@bramasole/core/node/nodeTransport';
import {
  FrameParser, MiniserverSession, buildKeyExchange, hexDecode, newSessionCipher, parseKey2, parseLL, parseRsaPublicKey, type Target,
} from '@bramasole/core/loxone';

if (!loadEnvLocal()) { console.error('real:prelogin: .env.local not found'); process.exit(2); }
const { LOX_HOST, LOX_USER } = process.env;
if (!LOX_HOST || !LOX_USER) { console.error('real:prelogin: .env.local must define LOX_HOST and LOX_USER'); process.exit(2); }
const tls = process.env.LOX_TLS === '1';
const target: Target = { host: LOX_HOST, port: Number(process.env.LOX_PORT ?? (tls ? 443 : 80)), tls };
const transport = new NodeTransport();
let failed = 0;
const ok = (n: string, d = '') => console.log(`  ok    ${n}${d ? ` - ${d}` : ''}`);
const bad = (n: string, d = '') => { failed++; console.log(`  FAIL  ${n}${d ? ` - ${d}` : ''}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

console.log('Loxone pre-login checks (read-only, no password, no commands)');

// 1. cfg/api ------------------------------------------------------------------------------------------------
try {
  const r = await transport.http(target, '/jdev/cfg/api');
  const ll = parseLL(r.body);
  // the real value is a python-style dict with single quotes, so it is not JSON
  const raw = String(ll?.value ?? '');
  const field = (k: string) => new RegExp(`'${k}'\\s*:\\s*'?([^',}]+)'?`).exec(raw)?.[1];
  ok('cfg/api', `version ${field('version')}, local=${field('local')}, hasEventSlots=${field('hasEventSlots')}`);
} catch (e) { bad('cfg/api', (e as Error).message); }

// 2. getPublicKey -------------------------------------------------------------------------------------------
let pub: ReturnType<typeof parseRsaPublicKey> | null = null;
try {
  const r = await transport.http(target, '/jdev/sys/getPublicKey');
  const ll = parseLL(r.body);
  const value = String(ll?.value ?? '');
  pub = parseRsaPublicKey(value);
  ok('getPublicKey', `${/BEGIN CERTIFICATE/.test(value) ? 'SPKI inside CERTIFICATE headers' : 'plain'}, RSA ${pub.size * 8} bit, e=${pub.e}`);
} catch (e) { bad('getPublicKey', (e as Error).message); }

// 3. WebSocket open, keyexchange, getkey2 (shape only) ------------------------------------------------------
if (pub) {
  await new Promise<void>((resolve) => {
    const replies: string[] = [];
    const parser = new FrameParser((m) => { if (m.kind === 'text') replies.push(m.text); });
    let opened = false;
    const done = () => { try { sock.close(1000, 'done'); } catch { /* ignore */ } resolve(); };
    const sock = transport.openSocket(target, {
      onOpen: async () => {
        opened = true; ok('websocket open');
        try {
          const cipher = newSessionCipher();
          sock.send(`jdev/sys/keyexchange/${buildKeyExchange(pub!, cipher)}`);
          await sleep(1500);
          const kx = parseLL(replies.shift() ?? '');
          if (kx?.code === 200) ok('keyexchange', 'code 200'); else bad('keyexchange', `code ${kx?.code ?? 'no reply'}`);
          sock.send(`jdev/sys/getkey2/${encodeURIComponent(LOX_USER)}`);
          await sleep(1500);
          const k = parseLL(replies.shift() ?? '');
          if (k?.code !== 200) { bad('getkey2', `code ${k?.code ?? 'no reply'}`); return done(); }
          const raw = typeof k.value === 'string' ? JSON.parse(k.value) : k.value;
          const k2 = parseKey2(raw);
          const isHex = (s: string) => s.length % 2 === 0 && /^[0-9a-f]+$/i.test(s);
          let keyBytes = -1;
          try { keyBytes = hexDecode(k2.key).length; } catch { /* not hex */ }
          if (isHex(k2.key) && isHex(k2.salt)) ok('getkey2 shape', `key hex ${keyBytes} bytes, salt hex ${k2.salt.length / 2} bytes (used as the literal string in "pw:salt"), hashAlg ${k2.hashAlg}`);
          else bad('getkey2 shape', 'key or salt is not hex');
        } catch (e) { bad('handshake', (e as Error).message); }
        done();
      },
      onMessage: (d) => parser.feed(d as never),
      onClose: () => { if (!opened) resolve(); },
      onError: (e) => { bad('websocket open', e.message); resolve(); },
    });
    setTimeout(() => resolve(), 15_000);
  });
}

// 4. The real session without a password must stop at "Sign in required" ------------------------------------
const session = new MiniserverSession({ transport, target, user: LOX_USER, readOnly: true, autoReconnect: false, clientInfo: 'pre-login check' });
session.start();
const t0 = Date.now();
while (!['needs-login', 'blocked', 'offline'].includes(session.connection.phase) && Date.now() - t0 < 25_000) await sleep(100);
const c = session.connection;
if (c.phase === 'needs-login' && c.detail === 'Sign in required') ok('session', 'reached needs-login: "Sign in required"');
else bad('session', `${c.phase}${c.detail ? `: ${c.detail}` : ''}`);
session.stop();

console.log(failed ? `\n${failed} check(s) failed` : '\nAll pre-login checks passed');
process.exit(failed ? 1 : 0);
