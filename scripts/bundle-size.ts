/**
 * Bundle measurement for the budgets in review section 4.9. `npm run bundle:size` builds and prints a table;
 * tests/bundle.test.ts uses the same function to enforce the limits and the "no CDN" rule.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { build } from 'vite';

export interface ChunkSize { file: string; bytes: number; gzip: number }

export async function buildTo(outDir: string): Promise<void> {
  // vitest sets NODE_ENV=test, which would bundle React's development build: force a production build
  const prev = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await build({ configFile: path.resolve('vite.config.ts'), mode: 'production', logLevel: 'silent', build: { outDir, emptyOutDir: true, copyPublicDir: false, reportCompressedSize: false } });
  } finally { if (prev === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prev; }
}

export function measure(outDir: string): ChunkSize[] {
  const dir = path.join(outDir, 'assets');
  return fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((file) => {
    const buf = fs.readFileSync(path.join(dir, file));
    return { file, bytes: buf.length, gzip: zlib.gzipSync(buf, { level: 9 }).length };
  });
}

export const kb = (n: number) => `${(n / 1000).toFixed(1)} kB`;

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lox-bundle-'));
  await buildTo(out);
  const sizes = measure(out).sort((a, b) => b.gzip - a.gzip);
  console.log('chunk'.padEnd(34), 'raw'.padStart(12), 'gzip'.padStart(12));
  for (const s of sizes) console.log(s.file.padEnd(34), kb(s.bytes).padStart(12), kb(s.gzip).padStart(12));
  const scene = sizes.find((s) => s.file.startsWith('HouseScene-'));
  console.log(`\nHouse 3D chunk (three + react-three-fiber + drei + scene): ${scene ? kb(scene.gzip) : 'n/a'} gzip, budget 300 kB`);
  fs.rmSync(out, { recursive: true, force: true });
}
