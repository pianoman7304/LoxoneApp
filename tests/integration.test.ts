import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startMock, type MockServer } from '../tools/mock-miniserver/server';
import { NodeTransport } from '../tools/shared/nodeTransport';
import { MiniserverSession, type ConnectionState, ReadOnlyError, StructureModel, describeStatistics, MiniserverStatisticsClient } from '../src/lib/loxone';

let mock: MockServer;
beforeAll(async () => { mock = await startMock({ port: 0, tick: false }); });
afterAll(async () => { await mock.close(); });

const target = () => ({ host: '127.0.0.1', port: mock.port, tls: false });
const waitFor = async (fn: () => boolean, ms = 8000) => {
  const t0 = Date.now();
  while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 25)); }
};

function make(over: Partial<ConstructorParameters<typeof MiniserverSession>[0]> = {}) {
  const s = new MiniserverSession({ transport: new NodeTransport(), target: target(), user: 'demo', password: 'demo', readOnly: false, ...over });
  const phases: string[] = [];
  const values = new Map<string, number>();
  const texts = new Map<string, string>();
  s.on('state', (c: ConnectionState) => { if (phases[phases.length - 1] !== c.phase) phases.push(c.phase); });
  s.on('values', (ev) => ev.forEach((e) => values.set(e.uuid, e.value)));
  s.on('texts', (ev) => ev.forEach((e) => texts.set(e.uuid, e.text)));
  return { s, phases, values, texts };
}

describe('session against the mock Miniserver', () => {
  it('logs in with the encrypted token handshake, loads structure and initial tables', async () => {
    const { s, phases, values, texts } = make();
    let token: string | undefined;
    s.on('auth', (a) => { token = a.token; });
    s.start();
    await waitFor(() => s.connection.phase === 'connected');
    expect(phases).toEqual(['connecting', 'authenticating', 'loading', 'connected']);
    expect(token).toBeTruthy();
    const model = new StructureModel(s.structure!);
    expect(model.rooms.length).toBeGreaterThan(10);
    // every numeric state has an initial value; text states arrive as text events
    const light = [...model.controls.values()].find((c) => c.type === 'LightControllerV2')!;
    expect(texts.get(model.stateUuid(light, 'activeMoods')!)).toBe('[778]');
    expect(values.size).toBeGreaterThan(100);
    s.stop();
  });

  it('re-authenticates with a stored token and uses the cached structure', async () => {
    const first = make();
    let auth: any;
    first.s.on('auth', (a) => { auth = a; });
    first.s.start();
    await waitFor(() => first.s.connection.phase === 'connected');
    const cached = first.s.structure!;
    first.s.stop();

    const second = make({ password: undefined, auth, cachedStructure: () => cached });
    second.s.start();
    await waitFor(() => second.s.connection.phase === 'connected');
    expect(second.s.structure).toBe(cached); // same object: not re-downloaded
    second.s.stop();
  });

  it('rejects wrong credentials without looping', async () => {
    const { s, phases } = make({ password: 'nope' });
    s.start();
    await waitFor(() => s.connection.phase === 'needs-login');
    expect(phases).toContain('needs-login');
    s.stop();
  });

  it('applies commands and receives the resulting state events', async () => {
    const { s, texts, values } = make();
    s.start();
    await waitFor(() => s.connection.phase === 'connected');
    const model = new StructureModel(s.structure!);
    const light = [...model.controls.values()].find((c) => c.name === 'Licht Wohnzimmer')!;
    const am = model.stateUuid(light, 'activeMoods')!;
    await s.sendControl(light.uuidAction, 'changeTo/2');
    await waitFor(() => texts.get(am) === '[2]');
    await s.sendControl(light.uuidAction, 'changeTo/778');
    await waitFor(() => texts.get(am) === '[778]');
    const dim = [...model.controls.values()].find((c) => c.type === 'Dimmer')!;
    await s.sendControl(dim.uuidAction, '40');
    await waitFor(() => values.get(model.stateUuid(dim, 'position')!) === 40);
    s.stop();
  });

  it('read-only mode refuses control commands but allows reads', async () => {
    const { s } = make({ readOnly: true });
    s.start();
    await waitFor(() => s.connection.phase === 'connected');
    const model = new StructureModel(s.structure!);
    const light = [...model.controls.values()].find((c) => c.type === 'LightControllerV2')!;
    const before = mock.commandLog.length;
    await expect(s.sendControl(light.uuidAction, 'changeTo/777')).rejects.toBeInstanceOf(ReadOnlyError);
    expect(mock.commandLog.length).toBe(before);
    const hist = await s.getHistory(light.uuidAction);
    expect(hist.length).toBeGreaterThan(0);
    s.stop();
  });

  it('downloads V1 and V2 statistics one at a time', async () => {
    const { s } = make({ readOnly: true });
    s.start();
    await waitFor(() => s.connection.phase === 'connected');
    const model = new StructureModel(s.structure!);
    const client = new MiniserverStatisticsClient(s);
    const temp = [...model.controls.values()].find((c) => c.name === 'Temperatur Wohnzimmer')!;
    const meter = [...model.controls.values()].find((c) => c.name === 'Stromzähler Haus')!;
    const now = Math.floor(Date.now() / 1000);
    const d1 = describeStatistics(temp)[0];
    const d2 = describeStatistics(meter);
    const [a, b, c] = await Promise.all([
      client.fetchSamples(d1, now - 86400, now),
      client.fetchSamples(d2[0], now - 86400, now),
      client.fetchSamples(d2[1], now - 7 * 86400, now),
    ]);
    expect(a.length).toBeGreaterThan(200);
    expect(a.every((x) => x.v > 5 && x.v < 35)).toBe(true);
    expect(b.length).toBeGreaterThan(200);
    expect(c.length).toBeGreaterThan(100);
    expect(c.every((x) => x.v >= 0)).toBe(true);
    s.stop();
  });

  it('reconnects after a server-side close and reports offline in between', async () => {
    const { s, phases } = make({ keepaliveMs: 200 });
    s.start();
    await waitFor(() => s.connection.phase === 'connected');
    mock.kickAll(1006, 'boom');
    await waitFor(() => phases.includes('offline'));
    await waitFor(() => s.connection.phase === 'connected', 10_000);
    s.stop();
  });

  it('does not retry on close code 4005 and asks for login', async () => {
    const { s } = make();
    s.start();
    await waitFor(() => s.connection.phase === 'connected');
    mock.kickAll(4005, 'user changed');
    await waitFor(() => s.connection.phase === 'needs-login');
    s.stop();
  });
});

describe('mock with event slot limit', () => {
  it('reports 4008 when no slot is free', async () => {
    const m2 = await startMock({ port: 0, tick: false, maxClients: 0 });
    const s = new MiniserverSession({ transport: new NodeTransport(), target: { host: '127.0.0.1', port: m2.port, tls: false }, user: 'demo', password: 'demo', autoReconnect: false });
    const details: (string | undefined)[] = [];
    s.on('state', (c) => details.push(c.detail));
    s.start();
    await waitFor(() => details.some((d) => d?.includes('event slot')));
    s.stop();
    await m2.close();
  });
});
