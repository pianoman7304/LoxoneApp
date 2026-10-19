import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startBridge, type Bridge } from '../tools/dev-bridge/bridge';
import { startMock, type MockServer } from '../tools/mock-miniserver/server';

let mock: MockServer;
let bridge: Bridge;
const ORIGIN = 'http://127.0.0.1:5173';

beforeAll(async () => {
  mock = await startMock({ port: 0, tick: false });
  bridge = await startBridge({ port: 0, mockPort: mock.port, env: { LOX_READONLY: '1', VITE_PORT: '5173' } });
});
afterAll(async () => { await bridge.close(); await mock.close(); });

function connect(origin?: string): Promise<{ ws: WebSocket; texts: string[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${bridge.port}/bridge/ws?host=127.0.0.1&port=${mock.port}&tls=0`, origin ? { origin } : {});
    const texts: string[] = [];
    ws.on('message', (d, bin) => { if (!bin) texts.push(d.toString()); });
    ws.once('open', () => resolve({ ws, texts }));
    ws.once('error', reject);
    ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
  });
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('dev bridge Origin check (F31b)', () => {
  it('rejects a WebSocket upgrade from a foreign page', async () => {
    await expect(connect('http://evil.example')).rejects.toThrow(/403/);
    expect(bridge.blocked.some((b) => b.includes('origin:http://evil.example'))).toBe(true);
  });
  it('rejects an upgrade without an Origin header', async () => {
    await expect(connect()).rejects.toThrow(/403/);
  });
  it('accepts the vite dev origin', async () => {
    const { ws } = await connect(ORIGIN);
    ws.close();
  });
  it('rejects cross-origin HTTP but allows same-origin (no Origin) requests', async () => {
    const get = (headers: http.OutgoingHttpHeaders) => new Promise<number>((resolve, reject) => {
      http.get(`http://127.0.0.1:${bridge.port}/bridge/defaults`, { headers }, (r) => { r.resume(); resolve(r.statusCode ?? 0); }).on('error', reject);
    });
    expect(await get({ origin: 'http://evil.example' })).toBe(403);
    expect(await get({})).toBe(200);
    expect(await get({ origin: ORIGIN })).toBe(200);
  });
});

describe('dev bridge enc frames (F31a)', () => {
  it('forwards enc wrappers during authentication but refuses them after enablebinstatusupdate (read-only)', async () => {
    const { ws, texts } = await connect(ORIGIN);
    ws.send('jdev/sys/enc/AAAA');
    await wait(150);
    // reached the mock (which cannot decrypt without a key exchange), i.e. NOT the bridge's read-only refusal
    expect(texts.some((t) => t.includes('no session key'))).toBe(true);
    expect(texts.some((t) => t.includes('read-only'))).toBe(false);
    ws.send('jdev/sps/enablebinstatusupdate');
    await wait(150);
    texts.length = 0;
    ws.send('jdev/sys/enc/BBBB');
    ws.send('jdev/sys/fenc/CCCC');
    await wait(150);
    expect(texts.filter((t) => t.includes('read-only')).length).toBe(2);
    expect(bridge.blocked.filter((b) => b.includes('enc/')).length).toBeGreaterThanOrEqual(2);
    ws.close();
  });
  it('still blocks plain control commands in read-only mode', async () => {
    const { ws, texts } = await connect(ORIGIN);
    ws.send('jdev/sps/io/0b2c3d4e-0123-4567-ffff0123456789ab/on');
    await wait(150);
    expect(texts.some((t) => t.includes('read-only'))).toBe(true);
    ws.close();
  });
});
