/** Starts mock Miniserver + dev bridge + vite together (Ctrl+C stops all). Set LOX_HOST in .env.local to bridge to a real Miniserver instead of the mock. */
import { spawn } from 'node:child_process';
import { loadEnvLocal } from './env';

loadEnvLocal();
const real = !!process.env.LOX_HOST;
const cmds: [string, string[]][] = [
  ...(real ? [] : ([['npx', ['tsx', 'tools/mock-miniserver/main.ts']]] as [string, string[]][])),
  ['npx', ['tsx', 'tools/dev-bridge/main.ts']],
  ['npx', ['vite']],
];
const procs = cmds.map(([c, a]) => spawn(c, a, { stdio: 'inherit', env: process.env }));
const stop = () => procs.forEach((p) => p.kill());
process.on('SIGINT', stop); process.on('SIGTERM', stop);
procs[procs.length - 1].on('exit', stop);
