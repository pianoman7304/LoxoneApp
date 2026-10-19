import fs from 'node:fs';
import path from 'node:path';
import { startBridge } from './bridge';

/** Minimal .env.local loader (no dependency); real environment variables win. */
function loadEnvLocal(): void {
  const f = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*(?:#.*)?$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
if (process.env.BRIDGE_MOCK_ONLY === '1') { delete process.env.LOX_HOST; delete process.env.LOX_USER; delete process.env.LOX_PASSWORD; } else loadEnvLocal();

const b = await startBridge({ port: Number(process.env.BRIDGE_PORT ?? 8787), log: (m) => console.log(`[bridge] ${m}`) });
const real = process.env.LOX_HOST;
console.log(`Dev bridge on http://127.0.0.1:${b.port}  target: ${real ? `real Miniserver (${real}), read-only=${process.env.LOX_READONLY ?? '1 (default)'}` : 'mock'}`);
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
