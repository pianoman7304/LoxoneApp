import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { boundsOf, horizontalChord, pickPolygon, pointInPolygon, poleOfInaccessibility, polygonArea } from '@bramasole/core/house/geometry';
import { fitLabel, splitTwoLines } from '@bramasole/core/house/labelFit';
import { displayRoomName, hasShortName, shortRoomName } from '@bramasole/core/house/names';
import { type Pt, parseRooms } from '@bramasole/core/house/rooms';
import { levelViewBox } from '@bramasole/core/house/rooms';

const rooms = parseRooms(JSON.parse(fs.readFileSync('public/models/bramasole/rooms.json', 'utf8')));
const measure = (t: string) => t.length * 6.8; // 12 px semibold, roughly

describe('displayRoomName (R2-09)', () => {
  it('trims and strips the level prefix or suffix', () => {
    expect(displayRoomName('EG Wohnen ')).toBe('Wohnen');
    expect(displayRoomName('  Büro/Geräte')).toBe('Büro/Geräte');
    expect(displayRoomName('Zimmer 1 OG')).toBe('Zimmer 1');
    expect(displayRoomName('OG')).toBe('OG');
    expect(displayRoomName('  EG   Wohnen   Essen ')).toBe('Wohnen Essen');
    expect(displayRoomName(undefined)).toBe('');
  });
  it('has the short names of the review (§4.3)', () => {
    expect(shortRoomName('Treppenhaus')).toBe('Treppe');
    expect(shortRoomName('Glas-Schieberanlage')).toBe('Wintergarten');
    expect(shortRoomName('Bestehende Garage')).toBe('Alte Garage');
    expect(shortRoomName('WC / Treppe')).toBe('WC');
    expect(shortRoomName('Küche')).toBe('Küche');
    expect(hasShortName('Weinkeller')).toBe(true);
    expect(hasShortName('Küche')).toBe(false);
  });
});

describe('polygon geometry', () => {
  const L: Pt[] = [[0, 0], [6, 0], [6, 2], [2, 2], [2, 6], [0, 6]];
  it('area, containment, chord', () => {
    expect(polygonArea(L)).toBe(20);
    expect(pointInPolygon([1, 5], L)).toBe(true);
    expect(pointInPolygon([4, 4], L)).toBe(false);
    // symmetric about x: twice the distance to the nearer end of the chord
    expect(horizontalChord(L, 1, 1)).toBeCloseTo(2);
    expect(horizontalChord(L, 3, 1)).toBeCloseTo(6);
    expect(horizontalChord(L, 5.5, 1)).toBeCloseTo(1);
    expect(horizontalChord(L, 1, 4)).toBeCloseTo(2);
    expect(horizontalChord(L, 4, 4)).toBe(0);
  });
  it('the pole of inaccessibility of an L sits inside the room, not at the centroid on the wall', () => {
    const p = poleOfInaccessibility(L, 0.01);
    expect(pointInPolygon([p.x, p.y], L)).toBe(true);
    expect(p.r).toBeGreaterThan(0.9);
  });
});

describe('nearest-polygon picking (R2-17)', () => {
  const a = { id: 'a', polygon: [[0, 0], [4, 0], [4, 4], [0, 4]] as Pt[] };
  const b = { id: 'b', polygon: [[4, 0], [6, 0], [6, 4], [4, 4]] as Pt[] };
  it('inside wins; near a shared wall the closest room wins, not the last drawn', () => {
    expect(pickPolygon([2, 2], [a, b], 0.5)).toBe('a');
    expect(pickPolygon([4.2, 2], [a, b], 0.5)).toBe('b');
    expect(pickPolygon([3.9, 2], [b, a], 0.5)).toBe('a'); // draw order does not matter
    expect(pickPolygon([4.4, 2], [a, b], 0.5)).toBe('b');
  });
  it('a point just outside the plan is picked within the tolerance, further away it is not', () => {
    expect(pickPolygon([-0.3, 2], [a, b], 0.5)).toBe('a');
    expect(pickPolygon([-0.8, 2], [a, b], 0.5)).toBeNull();
  });
});

describe('label fit chain (P1-3)', () => {
  const room = (id: string) => rooms.find((r) => r.id === id)!;
  it('splits at the best space, slash or hyphen', () => {
    expect(splitTwoLines('Bestehende Garage', measure)).toEqual(['Bestehende', 'Garage']);
    expect(splitTwoLines('Glas-Schieberanlage', measure)).toEqual(['Glas-', 'Schieberanlage']);
    expect(splitTwoLines('Küche', measure)).toBeNull();
  });
  const fit = (id: string, px: number, name = displayRoomName(room(id).displayName)) => fitLabel({ name, polygon: room(id).polygon, px, fontPx: 12, measure });
  it('a big room gets one line; a tall narrow room is rotated instead of truncated; a tiny one gets none', () => {
    expect(fit('Room_EG_kueche', 17)).toMatchObject({ lines: ['Küche'], rotated: false });
    const ent = fit('Room_UG_entree', 17);
    expect(ent).toMatchObject({ lines: ['Entrée'], rotated: true });
    expect(fit('Room_EG_geraete', 8)).toBeNull();
  });
  it('falls back to the short name before giving up', () => {
    const f = fit('Room_EG_treppe', 11);
    expect(f === null || f.lines.join('').length > 0).toBe(true);
    const g = fit('Room_UG_garage_bestehend', 9);
    expect(g).not.toBeNull();
  });
  it('OG and EG at 393 pt: every placed label fits inside its room (nothing is cut), and most rooms are named', () => {
    for (const lv of ['OG', 'EG'] as const) {
      const rs = rooms.filter((r) => r.level === lv);
      const vb = levelViewBox(rs, lv);
      const px = Math.min(361 / vb.w, 560 / vb.h);
      let named = 0;
      for (const r of rs) {
        const f = fitLabel({ name: displayRoomName(r.displayName), polygon: r.polygon, px, fontPx: 12, measure });
        if (!f) continue;
        named++;
        const b = boundsOf(r.polygon);
        const w = Math.max(...f.lines.map(measure)), h = f.lines.length * 14.4;
        const [bw, bh] = f.rotated ? [h, w] : [w, h];
        expect(bw, r.id).toBeLessThanOrEqual((b.maxX - b.minX) * px);
        expect(bh, r.id).toBeLessThanOrEqual((b.maxZ - b.minZ) * px);
      }
      expect(named, lv).toBeGreaterThanOrEqual(Math.ceil(rs.length * 0.6));
    }
  });
});

import { StructureModel } from '@bramasole/core/loxone/structure';
describe('roomLabel (P1-10): one trimmed name for every surface', () => {
  const m = new StructureModel({ lastModified: 'x', rooms: { w: { uuid: 'w', name: 'EG Wohnen ' }, b: { uuid: 'b', name: ' Büro/Geräte' } }, cats: {}, controls: { c1: { uuidAction: 'c1', name: 'Licht', type: 'Switch', room: 'w' }, c2: { uuidAction: 'c2', name: 'Zentral', type: 'Switch' } } });
  it('trims and drops the level prefix; no room gives undefined', () => {
    expect(m.roomLabel(m.controls.get('c1')!)).toBe('Wohnen');
    expect(m.roomName(m.controls.get('c1')!)).toBe('EG Wohnen ');
    expect(m.roomLabel(m.controls.get('c2')!)).toBeUndefined();
  });
});

import { chipName } from '@bramasole/core/house/names';
describe('chipName (P1-7d)', () => {
  it('keeps a name: the plan short form, the first word of a long name, or the name', () => {
    expect(chipName('Essen')).toBe('Essen');
    expect(chipName('Garderobe')).toBe('Gard.');
    expect(chipName('Hobbyraum 1')).toBe('Hobby 1');
    expect(chipName('Lüftung / Technik')).toBe('Lüftung');
    expect(chipName('Büro/Geräte')).toBe('Büro');
    expect(chipName('Wohnen')).toBe('Wohnen');
    expect(chipName('Hallenbad')).toBe('Bad');
    for (const n of ['Essen', 'Küche', 'Zimmer 1', 'Treppenhaus', 'Glas-Schieberanlage']) expect(chipName(n).length).toBeGreaterThan(2);
  });
});
