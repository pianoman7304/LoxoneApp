import { afterAll, describe, expect, it } from 'vitest';
import { buildFixture } from '../tools/mock-miniserver/fixture';
import { fixtureFromRealTypes, sanitiseStructure } from '../tools/mock-miniserver/realTypes';
import { startMock, type MockServer } from '../tools/mock-miniserver/server';
import { NodeTransport } from '@bramasole/core/node/nodeTransport';
import { MiniserverSession, StructureModel } from '@bramasole/core/loxone';

describe('real:dump-types sanitiser (P0-1b)', () => {
  const fx = buildFixture();
  const sum = sanitiseStructure(fx.structure, new Date('2026-10-20T12:34:56Z'));
  const json = JSON.stringify(sum);

  it('keeps types, state names, details keys and statistic counts', () => {
    const light = sum.types.find((t) => t.type === 'LightControllerV2')!;
    expect(light.count).toBe(18);
    expect(light.states).toEqual(expect.arrayContaining(['activeMoods', 'moodList']));
    expect(light.detailsKeys).toContain('masterValue');
    const analog = sum.types.find((t) => t.type === 'InfoOnlyAnalog')!;
    expect(analog.withStatistic).toBeGreaterThan(10);
    expect(analog.units).toEqual(expect.arrayContaining(['°', '%', 'ppm']));
    const meter = sum.types.find((t) => t.type === 'Meter')!;
    expect(meter.withStatisticV2).toBe(2);
    expect(sum.types.find((t) => t.type === 'Gate')!.secured).toBe(1);
    expect(sum.rooms).toBe(18);
    expect(sum.perRoom).toHaveLength(18);
    expect(sum.perRoom[0].controls).toBeGreaterThanOrEqual(sum.perRoom[17].controls);
    expect(sum.generated).toBe('2026-10-20'); // the date only
  });

  it('contains no names, UUIDs, serial numbers, IPs or URLs', () => {
    const names = [...Object.values(fx.structure.rooms).map((r) => r.name), ...Object.values(fx.structure.controls).map((c) => c.name), ...Object.values(fx.structure.cats).map((c) => c.name), fx.structure.msInfo!.projectName!, fx.structure.msInfo!.serialNr!, fx.structure.msInfo!.location!];
    for (const n of names) expect(json, n).not.toContain(n.trim());
    expect(json).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{16}/i);
    expect(json.replace(sum.firmware, '')).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    expect(json).not.toMatch(/https?:|dyndns|\.local/i);
    // the firmware version is kept, nothing else of msInfo
    expect(sum.firmware).toBe('15.0.1.1');
    expect(Object.keys(sum).sort()).toEqual(['categoryTypes', 'controls', 'firmware', 'generated', 'perRoom', 'rooms', 'schema', 'tempUnit', 'types']);
  });

  it('refuses unsafe keys and units (a name hidden in a details key or a format string is not copied)', () => {
    const s = structuredClone(fx.structure);
    const c = Object.values(s.controls)[0];
    c.details = { ...c.details, 'Secret Name 1': 1, format: '%.1f Anna Müller' };
    c.type = 'Light Controller of Anna';
    const out = JSON.stringify(sanitiseStructure(s));
    expect(out).not.toContain('Secret');
    expect(out).not.toContain('Anna');
  });
});

describe('mock mode that loads the summary (MOCK_HOUSE=real-types)', () => {
  let mock: MockServer;
  afterAll(async () => { await mock?.close(); });
  it('builds a house with every type, and a session can load it', async () => {
    const sum = sanitiseStructure(buildFixture().structure);
    const house = fixtureFromRealTypes(sum, 2);
    const types = new Set(Object.values(house.structure.controls).map((c) => c.type));
    for (const t of sum.types) expect(types.has(t.type), t.type).toBe(true);
    expect(Object.values(house.structure.controls).some((c) => /Anna|Bramasole/.test(c.name))).toBe(false);
    mock = await startMock({ port: 0, tick: false, fixture: house });
    const s = new MiniserverSession({ transport: new NodeTransport(), target: { host: '127.0.0.1', port: mock.port, tls: false }, user: 'demo', password: 'demo', readOnly: true, autoReconnect: false });
    s.start();
    const t0 = Date.now();
    while (!s.structure && Date.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 25));
    expect(new StructureModel(s.structure!).controls.size).toBe(Object.keys(house.structure.controls).length);
    s.stop();
  });
});
