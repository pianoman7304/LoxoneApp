import { startMock } from './server';

const port = Number(process.env.MOCK_PORT ?? 7777);
const host = process.env.MOCK_HOST ?? '127.0.0.1';
const m = await startMock({
  port, host,
  user: process.env.MOCK_USER ?? 'demo',
  password: process.env.MOCK_PASSWORD ?? 'demo',
  log: process.env.MOCK_VERBOSE ? (s) => console.log(`[mock] ${s}`) : undefined,
});
console.log(`Mock Miniserver listening on ws://${host}:${m.port}/ws/rfc6455  (user "${process.env.MOCK_USER ?? 'demo'}", password "${process.env.MOCK_PASSWORD ?? 'demo'}")`);
const stop = async () => { await m.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
