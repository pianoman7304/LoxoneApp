import { describe, expect, it } from 'vitest';
import { humanKind, searchModel, termScore } from '@bramasole/core/loxone/search';
import { StructureModel, type LoxControl } from '@bramasole/core/loxone/structure';

const c = (uuid: string, name: string, type: string, room?: string, extra: Partial<LoxControl> = {}): LoxControl => ({ uuidAction: uuid, name, type, room, ...extra });
const model = new StructureModel({
  lastModified: 'x',
  rooms: { w: { uuid: 'w', name: 'EG Wohnen ' }, k: { uuid: 'k', name: 'Küche' }, o: { uuid: 'o', name: 'OG Eltern' } },
  cats: { cl: { uuid: 'cl', name: 'Beleuchtung', type: 'lights' } },
  controls: Object.fromEntries([
    c('l1', 'Licht Wohnen', 'LightControllerV2', 'w', { cat: 'cl' }),
    c('l2', 'Licht Küche', 'LightControllerV2', 'k', { cat: 'cl' }),
    c('b1', 'Beschattung Süd', 'Jalousie', 'w'),
    c('t1', 'Temperatur Küche', 'InfoOnlyAnalog', 'k', { details: { format: '%.1f°' } }),
    c('t2', 'Wohnen Temperatur', 'InfoOnlyAnalog', 'w', { details: { format: '%.1f°' } }),
    c('s1', 'Szene Kino', 'Pushbutton', 'w', { details: { type: 511 } }),
    c('z1', 'Zentral Beleuchtung', 'CentralLightController'),
    c('e1', 'Stromzähler', 'Meter'),
  ].map((x) => [x.uuidAction, x])),
});

describe('search v2 (P1-6)', () => {
  it('ranks name prefix over word start over contains, and the name over the room', () => {
    expect(termScore('licht', 'Licht Küche')).toBe(100);
    expect(termScore('kuche', 'Licht Küche')).toBe(80);
    expect(termScore('cht', 'Licht Küche')).toBe(55);
    expect(termScore('x', 'Licht')).toBe(0);
    const r = searchModel(model, 'wohnen');
    // "Wohnen Temperatur" (name prefix) before "Licht Wohnen" (word) before devices that only live in the room
    const names = r.groups.find((g) => g.label === 'Wohnen')!.items.map((i) => i.control.name);
    expect(names[0]).toBe('Wohnen Temperatur');
    expect(names.indexOf('Licht Wohnen')).toBeLessThan(names.indexOf('Beschattung Süd'));
  });
  it('groups by room with the trimmed name and the floor, best group first', () => {
    const r = searchModel(model, 'temperatur');
    expect(r.groups.map((g) => g.label).sort()).toEqual(['Küche', 'Wohnen']);
    expect(r.groups.every((g) => g.floor)).toBe(true);
    expect(r.groups.find((g) => g.label === 'Wohnen')!.floor).toBe('EG');
    expect(JSON.stringify(r)).not.toContain('EG Wohnen');
  });
  it('human kind names, never type names', () => {
    expect(humanKind(model.controls.get('l1')!)).toBe('Light');
    expect(humanKind(model.controls.get('b1')!)).toBe('Blind');
    expect(humanKind(model.controls.get('t1')!)).toBe('Temperature');
    expect(humanKind(model.controls.get('z1')!)).toBe('All lights');
    expect(humanKind(model.controls.get('s1')!)).toBe('Scene');
    const all = searchModel(model, 'e').groups.flatMap((g) => g.items.map((i) => i.kind));
    for (const k of all) expect(k).not.toMatch(/V2|Jalousie|InfoOnly|Controller/);
  });
  it('a kind or category word finds the device ("blind", "beleuchtung")', () => {
    expect(searchModel(model, 'blind').groups.flatMap((g) => g.items).map((i) => i.control.name)).toContain('Beschattung Süd');
    expect(searchModel(model, 'beleuchtung').deviceCount).toBeGreaterThanOrEqual(2);
  });
  it('rooms and scenes sections; umlauts fold; moods are scenes', () => {
    const r = searchModel(model, 'kuche', { moods: (x) => (x.uuidAction === 'l2' ? [{ id: 1, name: 'Kochen' }, { id: 777, name: 'All on' }] : []) });
    expect(r.rooms.map((x) => x.label)).toEqual(['Küche']);
    expect(r.groups[0].label).toBe('Küche');
    const s = searchModel(model, 'kino');
    expect(s.scenes[0]).toMatchObject({ label: 'Szene Kino', command: 'pulse' });
    const m = searchModel(model, 'koch', { moods: (x) => (x.uuidAction === 'l2' ? [{ id: 1, name: 'Kochen' }, { id: 777, name: 'All on' }] : []) });
    expect(m.scenes).toEqual([expect.objectContaining({ label: 'Kochen', room: 'Küche', command: 'changeTo/1' })]);
    expect(searchModel(model, 'all on', { moods: () => [{ id: 777, name: 'All on' }] }).scenes).toEqual([]);
  });
  it('every term has to match; an empty query finds nothing', () => {
    expect(searchModel(model, 'licht eltern').deviceCount).toBe(0);
    expect(searchModel(model, '   ').groups).toEqual([]);
  });
});
