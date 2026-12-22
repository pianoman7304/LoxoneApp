import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTo, kb, measure, type ChunkSize } from '../scripts/bundle-size';

/** Budgets (review 4.9): the 3D chunk <= 300 kB gzip and loaded only on /house; the main bundle stays lean; no CDN anywhere. */
const SCENE_BUDGET = 300_000;
const MAIN_BUDGET = 158_000; // round 3 (chart pipeline, Insights v2, pending, labels) grew the main bundle: re-baseline, still no three.js in it

let out: string;
let sizes: ChunkSize[];
beforeAll(async () => {
  out = fs.mkdtempSync(path.join(os.tmpdir(), 'lox-bundle-'));
  await buildTo(out);
  sizes = measure(out);
}, 120_000);
afterAll(() => { fs.rmSync(out, { recursive: true, force: true }); });

const read = (file: string) => fs.readFileSync(path.join(out, 'assets', file), 'utf8');
const scene = () => sizes.find((s) => s.file.startsWith('HouseScene-'));
const main = () => sizes.find((s) => s.file.startsWith('index-'));

describe('bundle budgets', () => {
  it('the 3D scene (three + react-three-fiber + drei + scene) is its own chunk within 300 kB gzip', () => {
    const s = scene();
    expect(s, 'HouseScene chunk').toBeTruthy();
    console.info(`[bundle] HouseScene ${kb(s!.bytes)} raw, ${kb(s!.gzip)} gzip (budget ${kb(SCENE_BUDGET)})`);
    expect(s!.gzip).toBeLessThanOrEqual(SCENE_BUDGET);
  });
  it('the House route (plan, mapping, overlays) is lazy and small; the main bundle holds none of three', () => {
    const m = main()!;
    console.info(`[bundle] main ${kb(m.gzip)} gzip (budget ${kb(MAIN_BUDGET)}); ${sizes.map((x) => `${x.file.split('-')[0]} ${kb(x.gzip)}`).join(', ')}`);
    expect(m.gzip).toBeLessThanOrEqual(MAIN_BUDGET);
    expect(read(m.file).includes('WebGLRenderer'), 'three.js must not be in the main bundle').toBe(false);
    expect(sizes.some((s) => s.file.startsWith('House-'))).toBe(true);
    expect(sizes.some((s) => s.file.startsWith('RoomMapping-'))).toBe(true);
  });
});

describe('no CDN anywhere (3D assets are served locally, decoders are inline WASM)', () => {
  const CDN = /gstatic|unpkg|jsdelivr|cdnjs|googleapis|githubusercontent|esm\.sh|skypack|cdn\./i;
  // documentation / metadata strings inside libraries; never fetched
  const DOC_HOSTS = new Set(['react.dev', 'reactrouter.com', 'docs.pmnd.rs', 'github.com', 'opencollective.com', 'jcgt.org']);

  it('no chunk references a CDN host', () => {
    for (const s of sizes) expect(CDN.test(read(s.file)), `${s.file} mentions a CDN host`).toBe(false);
  });
  it('every https:// URL in a chunk is a known documentation link', () => {
    for (const s of sizes) {
      for (const m of read(s.file).matchAll(/https:\/\/([A-Za-z0-9.-]+)/g)) expect(DOC_HOSTS.has(m[1]), `${s.file}: ${m[0]}`).toBe(true);
    }
  });
  it('the Draco decoder (which defaults to a gstatic download) is not part of the 3D chunk', () => {
    const src = read(scene()!.file);
    expect(src.includes('draco_decoder'), 'draco_decoder').toBe(false);
    expect(src.includes('setDecoderPath'), 'DRACOLoader class (decoder path setter)').toBe(false);
  });
  it('index.html loads only local files', () => {
    expect(fs.readFileSync(path.join(out, 'index.html'), 'utf8')).not.toMatch(/https?:\/\//);
  });
  it('the app code never fetches anything but local models', () => {
    const files = ['src/features/house/HouseScene.tsx', 'packages/core/src/house/rooms.ts'];
    for (const f of files) expect(fs.readFileSync(f, 'utf8')).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
  });
});
