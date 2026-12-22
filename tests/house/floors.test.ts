import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { computeMapping, effectiveLoxFor, loxLevels } from '@bramasole/core/house/mapping';
import { parseRooms } from '@bramasole/core/house/rooms';
import { groupByFloor, guessFloor, hintFloor, resolveFloor, unassignedRooms } from '@bramasole/core/loxone/floors';

const model = parseRooms(JSON.parse(fs.readFileSync('public/models/bramasole/rooms.json', 'utf8')));
const names = ['EG Wohnen ', 'Küche', 'Essen', 'Büro/Geräte', 'Eltern', 'Zimmer 1', 'Zimmer 2', 'Bad', 'DU/WC', 'Hallenbad', 'Sauna', 'Technik', 'Garage', 'Waschen', 'Hobbyraum 1', 'Entrée', 'Terrasse', 'Mystery'];
const rooms = names.map((name, i) => ({ uuid: `u${i}`, name }));
const levels = loxLevels(model, effectiveLoxFor(computeMapping(model, rooms)));

describe('floors: name hints (F08, real house names)', () => {
  it('knows the real room names that used to land in "Other"', () => {
    for (const [n, f] of [['Wohnen', 'EG'], ['Eltern', 'OG'], ['Hallenbad', 'UG'], ['Zimmer 1', 'OG'], ['Zimmer 2', 'OG'], ['Essen', 'EG'], ['Büro/Geräte', 'EG'], ['Sauna', 'UG'], ['Technik', 'UG'], ['Garage', 'UG'], ['Waschen', 'OG'], ['DU/WC', 'OG'], ['Bad', 'OG'], ['WC', 'EG'], ['Terrasse', 'AUSSEN']] as const) {
      expect(hintFloor(n), n).toBe(f);
    }
  });
  it('level prefixes and suffixes beat the word table', () => {
    expect(hintFloor('EG Wohnen ')).toBe('EG');
    expect(hintFloor('Bad EG')).toBe('EG');
    expect(hintFloor('UG Waschen')).toBe('UG');
    expect(guessFloor('Mystery')).toBe('OTHER');
    expect(hintFloor('Mystery')).toBeNull();
  });
});

describe('floors: resolution order override > model level > name hint > unassigned', () => {
  const r = (name: string) => ({ uuid: 'x', name });
  it('uses the user override first', () => {
    expect(resolveFloor(r('Küche'), { overrides: { x: 'OG' }, levels: new Map([['x', 'EG']]) })).toEqual({ id: 'OG', source: 'override' });
  });
  it('uses the house model level before the name hint', () => {
    expect(resolveFloor(r('Technik'), { levels: new Map([['x', 'EG']]) })).toEqual({ id: 'EG', source: 'model' });
  });
  it('falls back to the name, then to unassigned', () => {
    expect(resolveFloor(r('Küche'))).toEqual({ id: 'EG', source: 'hint' });
    expect(resolveFloor(r('Mystery'))).toEqual({ id: 'OTHER', source: 'none' });
  });
  it('groups the real house by the model levels and lists what needs the "Assign floors" sheet', () => {
    const g = groupByFloor(rooms, {}, levels);
    const of = (id: string) => g.find((f) => f.id === id)?.rooms.map((x) => x.name.trim()) ?? [];
    expect(g.map((f) => f.id)).toEqual(['OG', 'EG', 'UG', 'AUSSEN', 'OTHER']);
    expect(of('UG')).toContain('Hallenbad');
    expect(of('UG')).toContain('Entrée'); // the model says the Entrée is in the basement, and so does the name hint now (rooms.json: Room_UG_entree)
    expect(of('EG')).toContain('EG Wohnen');
    expect(of('OG')).toEqual(expect.arrayContaining(['Eltern', 'Zimmer 1', 'Waschen']));
    expect(of('AUSSEN')).toEqual(['Terrasse']);
    expect(unassignedRooms(rooms, { levels }).map((x) => x.name)).toEqual(['Mystery']);
    expect(unassignedRooms(rooms, { levels, overrides: { u17: 'UG' } })).toEqual([]);
  });
});
