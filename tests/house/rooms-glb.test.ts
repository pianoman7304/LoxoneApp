import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LEVELS, parseRooms } from '@bramasole/core/house/rooms';

/** Reads only the JSON chunk of the GLB (12-byte header + chunk 0); the 3D pipeline owns these files. */
function glbJson(file: string): any {
  const b = fs.readFileSync(file);
  expect(b.toString('ascii', 0, 4)).toBe('glTF');
  expect(b.readUInt32LE(4)).toBe(2);
  expect(b.readUInt32LE(8)).toBe(b.length);
  const len = b.readUInt32LE(12);
  expect(b.readUInt32LE(16)).toBe(0x4e4f534a); // 'JSON'
  return JSON.parse(b.toString('utf8', 20, 20 + len));
}

const gltf = glbJson('public/models/bramasole/bramasole.glb');
const rooms = parseRooms(JSON.parse(fs.readFileSync('public/models/bramasole/rooms.json', 'utf8')));
const byName = new Map<string, any>(gltf.nodes.map((n: any) => [n.name, n]));

describe('bramasole.glb vs rooms.json (asset contract for the House tab)', () => {
  it('needs only decoders that work offline (meshopt + quantization, no Draco)', () => {
    const allowed = new Set(['EXT_meshopt_compression', 'KHR_mesh_quantization']);
    for (const e of gltf.extensionsRequired ?? []) expect(allowed.has(e), e).toBe(true);
    expect(gltf.extensionsUsed ?? []).not.toContain('KHR_draco_mesh_compression');
  });
  it('has the scene roots used for the level peel', () => {
    for (const n of ['Level_UG', 'Level_EG', 'Level_OG', 'Roof', 'Site']) expect(byName.has(n), n).toBe(true);
  });
  it('every rooms.json id exists as a node, with extras that agree on the level', () => {
    expect(rooms).toHaveLength(32);
    for (const r of rooms) {
      const n = byName.get(r.id);
      expect(n, r.id).toBeTruthy();
      expect(n.extras?.level, r.id).toBe(r.level);
      expect(n.extras?.displayName, r.id).toBe(r.displayName);
      expect(n.extras?.centroid, r.id).toHaveLength(3);
    }
  });
  it('rooms.json uses the three levels', () => {
    expect(new Set(rooms.map((r) => r.level))).toEqual(new Set(LEVELS));
  });
  it('the room nodes are children of their level node', () => {
    const idx = new Map<number, string>(gltf.nodes.map((n: any, i: number) => [i, n.name]));
    for (const lvl of LEVELS) {
      const parent = byName.get(`Level_${lvl}`);
      const kids = (parent.children ?? []).map((i: number) => idx.get(i));
      for (const r of rooms.filter((x) => x.level === lvl)) expect(kids, r.id).toContain(r.id);
    }
  });
});

describe('parseRooms', () => {
  it('rejects broken data with a precise message', () => {
    expect(() => parseRooms({})).toThrow(/expected an array/);
    expect(() => parseRooms([{ id: 'Room_XX_a' }])).toThrow(/bad id/);
    const ok = { id: 'Room_EG_a', level: 'EG', displayName: 'A', polygon: [[0, 0], [1, 0], [1, 1]], centroid: [0, 0, 0] };
    expect(parseRooms([ok])).toHaveLength(1);
    expect(() => parseRooms([ok, ok])).toThrow(/duplicate/);
    expect(() => parseRooms([{ ...ok, level: 'OG' }])).toThrow(/bad level/);
    expect(() => parseRooms([{ ...ok, polygon: [[0, 0]] }])).toThrow(/bad polygon/);
  });
});
