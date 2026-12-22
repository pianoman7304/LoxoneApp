import crypto from 'node:crypto';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startMock, type MockServer } from '../tools/mock-miniserver/server';
import { NodeTransport } from '@bramasole/core/node/nodeTransport';
import { MiniserverSession, fencFallbackAllowed, isPrivateLanHost, StructureModel, VisuPasswordError, ReadOnlyError, computeVisuHash, isCommandAllowed } from '@bramasole/core/loxone';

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
      const mock = await startMock({ port: 0, tick: false, fencMode: mode });
      const s = new MiniserverSession({ transport: new NodeTransport(), target: { host: '127.0.0.1', port: mock.port, tls: false }, user: 'demo', password: 'demo', readOnly: true });
      let tok: string | undefined; s.on('auth', (x) => { tok = x.token; });
      s.start(); await waitFor(() => s.connection.phase === 'connected');
      expect(tok).toBeTruthy();
      expect(mock.encLog).toContain('fenc:jdev/sys/getjwt');
      await s.refreshToken();
      expect(mock.encLog).toContain('fenc:jdev/sys/refreshjwt');
      expect(s.tokenExchange).toBe('encrypted');
      expect(s.connection.tokenExchange).toBe('encrypted');
      s.stop(); await mock.close();
    });
  }

  const mk = (mock: MockServer, extra: Partial<ConstructorParameters<typeof MiniserverSession>[0]> = {}) =>
    new MiniserverSession({ transport: new NodeTransport(), target: { host: '127.0.0.1', port: mock.port, tls: false }, user: 'demo', password: 'demo', readOnly: true, autoReconnect: false, requestTimeoutMs: 600, ...extra });

  it('P0-2: a fenc reply that never arrives stops the login and asks; no plain enc getjwt is sent', async () => {
    const mock = await startMock({ port: 0, tick: false, fencMode: 'silent' });
    const s = mk(mock);
    s.start(); await waitFor(() => s.connection.phase === 'needs-login', 8000);
    expect(s.connection.fencApproval).toBe('needed');
    expect(s.connection.fencReason).toBe('timeout');
    expect(mock.encLog).toContain('fenc:jdev/sys/getjwt');
    expect(mock.encLog).not.toContain('enc:jdev/sys/getjwt');
    expect(s.tokenExchange).not.toBe('not-encrypted');
    s.stop(); await mock.close();
  });

  it('P0-2: approved for the host: after the missing fenc reply the session restarts and exchanges the token with enc, visibly', async () => {
    const mock = await startMock({ port: 0, tick: false, fencMode: 'silent' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const s = mk(mock, { fencFallback: 'approved' });
    s.start(); await waitFor(() => s.connection.phase === 'connected', 10_000);
    expect(mock.encLog).toContain('enc:jdev/sys/getjwt');
    expect(s.tokenExchange).toBe('not-encrypted');
    expect(warn).toHaveBeenCalled();
    s.stop(); warn.mockRestore(); await mock.close();
  });

  it('P0-2: declined for the host: still no login, and the state says declined', async () => {
    const mock = await startMock({ port: 0, tick: false, fencMode: 'unsupported' });
    const s = mk(mock, { fencFallback: 'declined' });
    s.start(); await waitFor(() => s.connection.phase === 'needs-login', 8000);
    expect(s.connection.fencApproval).toBe('declined');
    expect(mock.encLog).not.toContain('enc:jdev/sys/getjwt');
    s.stop(); await mock.close();
  });

  it('P0-2: an explicit error reply to the fenc command asks (never a silent fallback); approval continues in place', async () => {
    const mock = await startMock({ port: 0, tick: false, fencMode: 'unsupported' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const a = mk(mock);
    a.start(); await waitFor(() => a.connection.phase === 'needs-login', 8000);
    expect(a.connection.fencApproval).toBe('needed');
    expect(a.connection.fencReason).toBe('refused');
    expect(mock.encLog).toContain('fenc-refused');
    expect(mock.encLog).not.toContain('enc:jdev/sys/getjwt');
    a.stop();
    const b = mk(mock, { fencFallback: 'approved' });
    b.start(); await waitFor(() => b.connection.phase === 'connected');
    expect(mock.encLog).toContain('enc:jdev/sys/getjwt');
    expect(b.tokenExchange).toBe('not-encrypted');
    b.stop(); warn.mockRestore(); await mock.close();
  });

  it('P0-2: the fallback is never offered over TLS or to a public or cloud host', () => {
    expect(fencFallbackAllowed({ host: '10.0.0.11', tls: false })).toBe(true);
    expect(fencFallbackAllowed({ host: '192.168.1.20', tls: false })).toBe(true);
    expect(fencFallbackAllowed({ host: '172.20.0.5', tls: false })).toBe(true);
    expect(fencFallbackAllowed({ host: 'miniserver.local', tls: false })).toBe(true);
    expect(fencFallbackAllowed({ host: '10.0.0.11', tls: true })).toBe(false);
    expect(fencFallbackAllowed({ host: '8.8.8.8', tls: false })).toBe(false);
    expect(fencFallbackAllowed({ host: '172.32.0.1', tls: false })).toBe(false);
    expect(fencFallbackAllowed({ host: '1-2-3-4.504f94aabbcc.dyndns.loxonecloud.com', tls: false })).toBe(false);
    expect(fencFallbackAllowed({ host: 'example.com', tls: false })).toBe(false);
    expect(isPrivateLanHost('300.1.1.1')).toBe(false);
  });

  it('P0-3: a refused refreshjwt never flips the session to plain enc', async () => {
    const mock = await startMock({ port: 0, tick: false, fencMode: 'unsupported-refresh' });
    const s = new MiniserverSession({ transport: new NodeTransport(), target: { host: '127.0.0.1', port: mock.port, tls: false }, user: 'demo', password: 'demo', readOnly: true });
    s.start(); await waitFor(() => s.connection.phase === 'connected');
    expect(s.tokenExchange).toBe('encrypted');
    await s.refreshToken();
    expect(mock.encLog).toContain('fenc-refused');
    expect(mock.encLog).not.toContain('enc:jdev/sys/refreshjwt');
    expect(s.tokenExchange).toBe('encrypted');
    await s.refreshToken();
    expect(mock.encLog.filter((e) => e === 'fenc-refused').length).toBe(2); // still tries fenc, never plain
    s.stop(); await mock.close();
  });
  it('P0-2: a refused refreshjwt follows the approval of the host, and only then falls back to enc', async () => {
    const mock = await startMock({ port: 0, tick: false, fencMode: 'unsupported-refresh' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const s = mk(mock, { fencFallback: 'approved', requestTimeoutMs: 5000 });
    s.start(); await waitFor(() => s.connection.phase === 'connected');
    expect(s.tokenExchange).toBe('encrypted');
    await s.refreshToken();
    expect(mock.encLog).toContain('enc:jdev/sys/refreshjwt');
    expect(s.tokenExchange).toBe('not-encrypted');
    s.stop(); warn.mockRestore(); await mock.close();
  });
});

describe('P0-4: wrong visualization password is 401 or 500; other codes are shown verbatim', () => {
  for (const code of [500, 401] as const) {
    it(`code ${code} is a wrong password`, async () => {
      const mock = await startMock({ port: 0, tick: false, visuPassword: 'right', visuWrongCode: code });
      const s = new MiniserverSession({ transport: new NodeTransport(), target: { host: '127.0.0.1', port: mock.port, tls: false }, user: 'demo', password: 'demo', readOnly: false });
      s.start(); await waitFor(() => s.connection.phase === 'connected');
      const alarm = [...new StructureModel(s.structure!).controls.values()].find((c) => c.type === 'Alarm')!;
      expect(await s.checkVisuPassword('nope')).toBe(false);
      await expect(s.sendSecured(alarm.uuidAction, 'on', 'nope')).rejects.toBeInstanceOf(VisuPasswordError);
      expect(await s.checkVisuPassword('right')).toBe(true);
      s.stop(); await mock.close();
    });
  }
  it('an unrelated failure code is not reported as a wrong password', async () => {
    const mock = await startMock({ port: 0, tick: false, visuPassword: 'right' });
    const s = new MiniserverSession({ transport: new NodeTransport(), target: { host: '127.0.0.1', port: mock.port, tls: false }, user: 'demo', password: 'demo', readOnly: false });
    s.start(); await waitFor(() => s.connection.phase === 'connected');
    const alarm = [...new StructureModel(s.structure!).controls.values()].find((c) => c.type === 'Alarm')!;
    const r = await s.sendSecured(alarm.uuidAction, 'bogus-command', 'right');
    expect(r.code).toBe(404); // returned verbatim, the caller shows it
    s.stop(); await mock.close();
  });
});

describe('P0-4: subcontrols inherit isSecured', () => {
  it('a sub control of a secured control is secured', () => {
    const m = new StructureModel({ lastModified: '', rooms: {}, cats: {}, controls: {
      a: { uuidAction: 'a', name: 'Alarm', type: 'Alarm', isSecured: true, subControls: { s1: { uuidAction: 's1', name: 'Sub', type: 'Pushbutton' }, s2: { uuidAction: 's2', name: 'Open', type: 'Pushbutton', isSecured: false } } },
      b: { uuidAction: 'b', name: 'Free', type: 'Switch', subControls: { s3: { uuidAction: 's3', name: 'Sub', type: 'Pushbutton' } } },
    } });
    expect(m.controls.get('s1')!.isSecured).toBe(true);
    expect(m.controls.get('s2')!.isSecured).toBe(false);
    expect(m.controls.get('s3')!.isSecured).toBeFalsy();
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
