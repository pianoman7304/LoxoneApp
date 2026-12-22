/**
 * `npm run real:dump-types` (run by the USER, after putting LOX_PASSWORD into .env.local).
 *
 * Logs in to the real Miniserver READ-ONLY (no control command can leave: LOX_READONLY is forced on), downloads LoxAPP3.json,
 * and writes a SANITISED summary to tools/mock-miniserver/fixtures/real-types.json: control types, state names, details keys,
 * statistic presence and anonymous per-room counts. No names, UUIDs, serial numbers, IPs or URLs. The structure itself is not saved.
 * Load it into the mock with:  MOCK_HOUSE=real-types npm run mock
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadEnvLocal } from './env';
import { NodeTransport } from '@bramasole/core/node/nodeTransport';
import { MiniserverSession, type Target } from '@bramasole/core/loxone';
import { sanitiseStructure } from '../tools/mock-miniserver/realTypes';

if (!loadEnvLocal()) { console.error('real:dump-types: .env.local not found. Copy .env.example to .env.local and fill in LOX_HOST, LOX_USER, LOX_PASSWORD.'); process.exit(2); }
const { LOX_HOST, LOX_USER, LOX_PASSWORD } = process.env;
if (!LOX_HOST || !LOX_USER || !LOX_PASSWORD) { console.error('real:dump-types: .env.local needs LOX_HOST, LOX_USER and LOX_PASSWORD (enter the password yourself; it is never printed or stored elsewhere).'); process.exit(2); }

const tls = process.env.LOX_TLS === '1';
const target: Target = { host: LOX_HOST, port: Number(process.env.LOX_PORT ?? (tls ? 443 : 80)), tls };
const out = path.resolve(process.cwd(), 'tools/mock-miniserver/fixtures/real-types.json');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

console.log('Loxone real:dump-types (read-only: no control command is sent)');
const session = new MiniserverSession({
  transport: new NodeTransport(), target, user: LOX_USER, password: LOX_PASSWORD, readOnly: true, autoReconnect: false,
  clientInfo: 'Loxone Web App type dump (read-only)',
  // a Miniserver that needs the unencrypted token exchange must be approved on purpose, per run
  fencFallback: process.env.LOX_ALLOW_UNENCRYPTED_TOKEN === '1' ? 'approved' : 'ask',
});
session.on('state', (s) => { if (s.phase === 'needs-login' || s.phase === 'blocked') console.log(`  state ${s.phase}${s.detail ? `: ${s.detail}` : ''}`); });
session.start();
const t0 = Date.now();
while (!session.structure && !['needs-login', 'blocked', 'offline'].includes(session.connection.phase) && Date.now() - t0 < 60_000) await sleep(100);
const s = session.structure;
const fencNeeded = session.connection.fencApproval;
session.stop();
if (!s) {
  if (fencNeeded) console.error('\nThe Miniserver did not answer the encrypted (fenc) token request. To continue with the token sent unencrypted on your LAN, run again with LOX_ALLOW_UNENCRYPTED_TOKEN=1 (your decision, this run only).');
  else console.error('\nNo structure received (wrong user or password, or the Miniserver is not reachable). Nothing was written.');
  process.exit(1);
}
const summary = sanitiseStructure(s);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(summary, null, 2) + '\n');
console.log(`  ok    ${summary.types.length} control types, ${summary.controls.top} top-level controls, ${summary.controls.withStatistic + summary.controls.withStatisticV2} with statistics, ${summary.rooms} rooms`);
console.log(`  wrote ${path.relative(process.cwd(), out)} (sanitised: no names, UUIDs, serials or IPs). Review it before committing.`);
process.exit(0);
