import fs from 'node:fs';
import { startMock } from './server';
import { fixtureFromRealTypes, type RealTypes } from './realTypes';

const port = Number(process.env.MOCK_PORT ?? 7777);
const host = process.env.MOCK_HOST ?? '127.0.0.1';
// MOCK_HOUSE=real-types: a house made of the control types of the real Miniserver (npm run real:dump-types writes the summary)
const realTypes = process.env.MOCK_HOUSE === 'real-types';
const typesFile = new URL('./fixtures/real-types.json', import.meta.url);
if (realTypes && !fs.existsSync(typesFile)) { console.error('MOCK_HOUSE=real-types needs tools/mock-miniserver/fixtures/real-types.json (run "npm run real:dump-types" first, or copy the committed example)'); process.exit(2); }
const m = await startMock({
  port, host,
  ...(realTypes ? { fixture: fixtureFromRealTypes(JSON.parse(fs.readFileSync(typesFile, 'utf8')) as RealTypes), tick: false } : {}),
  user: process.env.MOCK_USER ?? 'demo',
  password: process.env.MOCK_PASSWORD ?? 'demo',
  log: process.env.MOCK_VERBOSE ? (s) => console.log(`[mock] ${s}`) : undefined,
});
console.log(`Mock Miniserver listening on ws://${host}:${m.port}/ws/rfc6455  (user "${process.env.MOCK_USER ?? 'demo'}", password "${process.env.MOCK_PASSWORD ?? 'demo'}")`);
const stop = async () => { await m.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
