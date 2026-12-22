/**
 * Read-only smoke test against the REAL Miniserver configured in .env.local.
 * Never sends control commands (LOX_READONLY is forced on). Never prints the password or token.
 */
import { loadEnvLocal } from './env';
import { NodeTransport } from '@bramasole/core/node/nodeTransport';
import { MiniserverSession, MiniserverStatisticsClient, StructureModel, describeStatistics, resolveRemote, type Target } from '@bramasole/core/loxone';

if (!loadEnvLocal()) {
  console.error('e2e:real: .env.local not found.\nCopy .env.example to .env.local and fill in LOX_HOST, LOX_USER, LOX_PASSWORD (optional LOX_SERIAL).');
  process.exit(2);
}
const { LOX_HOST, LOX_USER, LOX_PASSWORD, LOX_SERIAL } = process.env;
if ((!LOX_HOST && !LOX_SERIAL) || !LOX_USER || !LOX_PASSWORD) {
  console.error('e2e:real: .env.local must define LOX_USER, LOX_PASSWORD and LOX_HOST (or LOX_SERIAL).');
  process.exit(2);
}

const transport = new NodeTransport();
let failed = 0;
const ok = (name: string, detail = '') => console.log(`  ok    ${name}${detail ? ` - ${detail}` : ''}`);
const bad = (name: string, detail = '') => { failed++; console.log(`  FAIL  ${name}${detail ? ` - ${detail}` : ''}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn: () => boolean, ms: number): Promise<boolean> { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) return false; await sleep(50); } return true; }

const tls = process.env.LOX_TLS === '1';
let target: Target = { host: LOX_HOST ?? '', port: Number(process.env.LOX_PORT ?? (tls ? 443 : 80)), tls };
console.log('Loxone read-only smoke test (no commands are sent)');
if (!LOX_HOST && LOX_SERIAL) {
  try { target = await resolveRemote(transport, LOX_SERIAL); ok('remote connect lookup', target.host); } catch (e) { bad('remote connect lookup', (e as Error).message); process.exit(1); }
}

const values = new Map<string, number>();
const texts = new Map<string, string>();
const session = new MiniserverSession({ transport, target, user: LOX_USER, password: LOX_PASSWORD, readOnly: true, autoReconnect: false, clientInfo: 'Loxone Web App e2e (read-only)' });
session.on('values', (e) => e.forEach((x) => values.set(x.uuid, x.value)));
session.on('texts', (e) => e.forEach((x) => texts.set(x.uuid, x.text)));
session.on('state', (s) => { if (s.phase === 'needs-login' || s.phase === 'blocked') console.log(`  state ${s.phase}${s.detail ? `: ${s.detail}` : ''}`); });
session.start();

const connected = await waitFor(() => session.connection.phase === 'connected' || ['needs-login', 'blocked'].includes(session.connection.phase), 45_000);
if (!connected || session.connection.phase !== 'connected') {
  bad('connect + auth', session.connection.detail ?? session.connection.phase);
  session.stop();
  process.exit(1);
}
ok('connect + auth', `${session.storedAuth ? 'token acquired' : 'ok'}${session.connection.rttMs ? `, rtt ${session.connection.rttMs} ms` : ''}`);

const s = session.structure;
if (!s) { bad('structure'); process.exit(1); }
const model = new StructureModel(s);
ok('structure', `${model.rooms.length} rooms, ${model.controls.size} controls, lastModified ${s.lastModified}`);

if (await waitFor(() => values.size > 0, 15_000)) ok('initial tables', `${values.size} value states, ${texts.size} text states`); else bad('initial tables', 'no value events received');

const sample = [...model.stateIndex.keys()].filter((u) => values.has(u) || texts.has(u)).length;
const matchRate = values.size ? Math.round(([...values.keys()].filter((u) => model.stateIndex.has(u)).length / values.size) * 100) : 0;
if (sample > 0) ok('uuids resolve to controls', `${matchRate}% of value events map to a LoxAPP3 state`); else bad('uuids resolve to controls', '8-4-4-16 uuid format mismatch?');

const withStats = model.topLevelControls.find((c) => describeStatistics(c).length > 0);
if (!withStats) ok('statistics', 'skipped: no control with statistics');
else {
  try {
    const d = describeStatistics(withStats)[0];
    const now = Math.floor(Date.now() / 1000);
    const samples = await new MiniserverStatisticsClient(session).fetchSamples(d, now - 2 * 86400, now);
    if (samples.length) ok('statistics fetch', `${withStats.name} (V${d.version}): ${samples.length} samples`); else bad('statistics fetch', `${withStats.name}: no samples`);
  } catch (e) { bad('statistics fetch', (e as Error).message); }
}

session.stop();
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
