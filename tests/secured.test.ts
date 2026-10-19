import crypto from 'node:crypto';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startMock, type MockServer } from '../tools/mock-miniserver/server';
import { NodeTransport } from '../tools/shared/nodeTransport';
import { MiniserverSession, StructureModel, VisuPasswordError, ReadOnlyError, computeVisuHash, isCommandAllowed } from '../src/lib/loxone';

const waitFor = async (fn: () => boolean, ms = 8000) => {
  const t0 = Date.now();
  while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 25)); }
};

describe('computeVisuHash (spec: HMAC(key, UPPER(hashAlg("{pw}:{salt}"))))', () => {
  for (const alg of ['SHA1', 'SHA256'] as const) {
    it(`matches an independent implementation (${alg})`, async () => {
      const key = '0123456789abcdef0123456789abcdef01234567';
      const salt = 'a1b2c3d4e5f60718';
      const pwHash = crypto.createHash(alg.toLowerCase()).update('visu secret:' + salt).digest('hex').toUpperCase();
      const want = crypto.createHmac(alg.toLowerCase(), Buffer.from(key, 'hex')).update(pwHash).digest('hex');
      expect(await computeVisuHash('visu secret', { key, salt, hashAlg: alg })).toBe(want);
    });
  }
  it('uses the hash algorithm of the getvisusalt response, not a default', async () => {
    const k = { key: 'aabbccdd', salt: 's' };
    expect(await computeVisuHash('x', { ...k, hashAlg: 'SHA1' })).not.toBe(await computeVisuHash('x', { ...k, hashAlg: 'SHA256' }));
  });
});

describe('read-only guard for the secured flow', () => {
  it('denies jdev/sps/ios, allows getvisusalt, checkuservisupwd and killtoken', () => {
    expect(isCommandAllowed('jdev/sps/ios/HASH/uuid/off', true)).toBe(false);
    expect(isCommandAllowed('jdev/sys/getvisusalt/oli', true)).toBe(true);
    expect(isCommandAllowed('jdev/sps/checkuservisupwd/HASH', true)).toBe(true);
    expect(isCommandAllowed('jdev/sys/killtoken/HASH/oli', true)).toBe(true);
  });
});

describe('secured commands against the mock', () => {
  let mock: MockServer;
  beforeAll(async () => { mock = await startMock({ port: 0, tick: false, visuPassword: 'visu-pw' }); });
  afterAll(async () => { await mock.close(); });

  const make = (over: Partial<ConstructorParameters<typeof MiniserverSession>[0]> = {}) => {
    const s = new MiniserverSession({ transport: new NodeTransport(), target: { host: '127.0.0.1', port: mock.port, tls: false }, user: 'demo', password: 'demo', readOnly: false, ...over });
    const values = new Map<string, number>();
    s.on('values', (ev) => ev.forEach((e) => values.set(e.uuid, e.value)));
    return { s, values };
  };

  it('a plain jdev/sps/io command on a secured control is refused by the Miniserver (500)', async () => {
    const { s } = make();
    s.start(); await waitFor(() => s.connection.phase === 'connected');
    const alarm = [...new StructureModel(s.structure!).controls.values()].find((c) => c.type === 'Alarm')!;
    expect(alarm.isSecured).toBe(true);
    const r = await s.sendControl(alarm.uuidAction, 'on');
    expect(r.code).toBe(500);
    s.stop();
  });

  it('sendSecured with the right password executes the command; a wrong one throws VisuPasswordError', async () => {
    const { s, values } = make();
    s.start(); await waitFor(() => s.connection.phase === 'connected');
    const model = new StructureModel(s.structure!);
    const alarm = [...model.controls.values()].find((c) => c.type === 'Alarm')!;
    const armed = model.stateUuid(alarm, 'armed')!;
    await expect(s.sendSecured(alarm.uuidAction, 'on', 'wrong')).rejects.toBeInstanceOf(VisuPasswordError);
    expect(values.get(armed)).toBe(0);
    expect(await s.checkVisuPassword('wrong')).toBe(false);
    expect(await s.checkVisuPassword('visu-pw')).toBe(true);
    const r = await s.sendSecured(alarm.uuidAction, 'on', 'visu-pw');
    expect(r.code).toBe(200);
    await waitFor(() => values.get(armed) === 1);
    await s.sendSecured(alarm.uuidAction, 'off', 'visu-pw');
    await waitFor(() => values.get(armed) === 0);
    // the visualization password itself never appears on the wire log
    expect(mock.commandLog.join('\n')).not.toContain('visu-pw');
    // the secured commands travelled encrypted on ws://
    expect(mock.encLog.some((e) => e.startsWith('enc:jdev/sps/ios'))).toBe(true);
    s.stop();
  });

  it('read-only sessions refuse sendSecured without contacting the Miniserver', async () => {
    const { s } = make({ readOnly: true });
    s.start(); await waitFor(() => s.connection.phase === 'connected');
    const alarm = [...new StructureModel(s.structure!).controls.values()].find((c) => c.type === 'Alarm')!;
    const before = mock.commandLog.length;
    await expect(s.sendSecured(alarm.uuidAction, 'on', 'visu-pw')).rejects.toBeInstanceOf(ReadOnlyError);
    expect(mock.commandLog.length).toBe(before);
    s.stop();
  });

  it('the alarm can be acknowledged with quit', async () => {
    const { s, values } = make();
    s.start(); await waitFor(() => s.connection.phase === 'connected');
    const model = new StructureModel(s.structure!);
    const alarm = [...model.controls.values()].find((c) => c.type === 'Alarm')!;
    mock.setState(model.stateUuid(alarm, 'level')!, 2);
    await waitFor(() => values.get(model.stateUuid(alarm, 'level')!) === 2);
    await s.sendSecured(alarm.uuidAction, 'quit', 'visu-pw');
    await waitFor(() => values.get(model.stateUuid(alarm, 'level')!) === 0);
    s.stop();
  });
});

describe('token lifecycle and fenc', () => {
  it('killToken invalidates the token on the Miniserver; the old token is then rejected', async () => {
    const mock = await startMock({ port: 0, tick: false });
    const tgt = { host: '127.0.0.1', port: mock.port, tls: false };
    const a = new MiniserverSession({ transport: new NodeTransport(), target: tgt, user: 'demo', password: 'demo', readOnly: true });
    let auth: any; a.on('auth', (x) => { auth = x; });
    a.start(); await waitFor(() => a.connection.phase === 'connected');
    expect(mock.tokenCount()).toBe(1);
    expect(await a.killToken()).toBe(true);
    expect(mock.tokenCount()).toBe(0);
    a.stop();
    const b = new MiniserverSession({ transport: new NodeTransport(), target: tgt, user: 'demo', auth, readOnly: true, autoReconnect: false });
    b.start(); await waitFor(() => b.connection.phase === 'needs-login');
    b.stop(); await mock.close();
  });

  for (const mode of ['body', 'envelope'] as const) {
    it(`getjwt/refreshjwt use fenc and the encrypted response is read (${mode})`, async () => {
      MiniserverSession.fencUnsupported = false;
      const mock = await startMock({ port: 0, tick: false, fencMode: mode });
      const s = new MiniserverSession({ transport: new NodeTransport(), target: { host: '127.0.0.1', port: mock.port, tls: false }, user: 'demo', password: 'demo', readOnly: true });
      let tok: string | undefined; s.on('auth', (x) => { tok = x.token; });
      s.start(); await waitFor(() => s.connection.phase === 'connected');
      expect(tok).toBeTruthy();
      expect(mock.encLog).toContain('fenc:jdev/sys/getjwt');
      await s.refreshToken();
      expect(mock.encLog).toContain('fenc:jdev/sys/refreshjwt');
      expect(MiniserverSession.fencUnsupported).toBe(false);
      s.stop(); await mock.close();
    });
  }

  it('falls back to plain enc when fenc responses never arrive', async () => {
    MiniserverSession.fencUnsupported = false;
    const mock = await startMock({ port: 0, tick: false, fencMode: 'silent' });
    const s = new MiniserverSession({ transport: new NodeTransport(), target: { host: '127.0.0.1', port: mock.port, tls: false }, user: 'demo', password: 'demo', readOnly: true, requestTimeoutMs: 700 });
    s.start(); await waitFor(() => s.connection.phase === 'connected', 12_000);
    expect(MiniserverSession.fencUnsupported).toBe(true);
    expect(mock.encLog).toContain('enc:jdev/sys/getjwt');
    s.stop(); await mock.close();
    MiniserverSession.fencUnsupported = false;
  });
});

describe('connect timeout (P0-11)', () => {
  it('gives up on a silent endpoint instead of waiting for the OS timeout', async () => {
    const srv = net.createServer((sock) => { sock.resume(); /* accept, never answer */ });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as net.AddressInfo).port;
    const s = new MiniserverSession({ transport: new NodeTransport(), target: { host: '127.0.0.1', port, tls: false }, user: 'demo', password: 'demo', connectTimeoutMs: 300, autoReconnect: false });
    const details: (string | undefined)[] = [];
    s.on('state', (c) => details.push(c.detail));
    const t0 = Date.now();
    s.start();
    await waitFor(() => details.some((d) => d?.includes('Could not reach')), 5000);
    expect(Date.now() - t0).toBeLessThan(3000);
    s.stop();
    await new Promise<void>((r) => srv.close(() => r()));
  });
});
