/**
 * Mock Loxone Miniserver. Implements what the app needs from a Gen1-style (ws://, encrypted token
 * login) Miniserver: HTTP (cfg/api, getPublicKey, LoxAPP3.json), the WebSocket protocol with
 * separate header/payload messages, keepalive, token auth (getkey2 -> getjwt via RSA/AES command
 * encryption, authwithtoken, refreshjwt), event tables, control commands that mutate state, and
 * statistics V1 (binstatisticdata) and V2 (getStatisticInfo / getStatistic).
 */
import crypto from 'node:crypto';
import http from 'node:http';
import { type RawData, WebSocket, WebSocketServer } from 'ws';
import { buildHeader, encodeTextEvents, encodeValueEvents } from '@bramasole/core/loxone/framing';
import { rsaPkcs1Decrypt } from '@bramasole/core/loxone/crypto';
import { uuidToBytes } from '@bramasole/core/loxone/uuid';
import { LOX_EPOCH } from '@bramasole/core/loxone/auth';
import { addLocalDays, startOfLocalDay, startOfLocalMonth, startOfLocalYear, tzOffsetSec, unixToLoxLocalSeconds, wallToUnix } from '@bramasole/core/loxone/tz';
import type { LoxControl } from '@bramasole/core/loxone/structure';
import { buildFixture, type Fixture, MOODS } from './fixture';
import { co2At, energyTotalAt, historyEntries, humidityAt, outdoorTemperatureAt, powerAt, seedOf, solarAt, solarTotalAt, temperatureAt } from './statsgen';

export interface MockOptions {
  port?: number;
  host?: string;
  user?: string;
  password?: string;
  hashAlg?: 'SHA1' | 'SHA256';
  /** getjwt must be RSA/AES encrypted (as on a real ws:// Miniserver). Default true. */
  requireEncryption?: boolean;
  /** simulate periodic sensor changes. Default true. */
  tick?: boolean;
  tickMs?: number;
  /** artificial delay before every response (ms) */
  latencyMs?: number;
  maxClients?: number;
  /** send an "estimated" header before the exact one on large tables. Default true. */
  estimatedHeaders?: boolean;
  /** IANA zone of the mock's clock: V1 records carry local wall-clock stamps, V2 day/month buckets are local. Default Europe/Zurich. */
  tz?: string;
  /** visualization password for controls with isSecured (jdev/sps/ios). Default "visu". */
  visuPassword?: string;
  /** how `fenc` responses are framed: whole message as base64 (default), LL envelope with base64 value, or never answered */
  fencMode?: 'body' | 'envelope' | 'silent' | 'unsupported' | 'unsupported-refresh';
  /** reply code for a wrong visualization password (real Miniservers differ; the app treats 401 and 500 alike) */
  visuWrongCode?: 401 | 500;
  /** close with 4003 after N failed logins */
  blockAfterFailures?: number;
  /** delay (ms) before the initial value tables follow enablebinstatusupdate (default 20); a test hook can raise it */
  initialTablesDelayMs?: number;
  /** P0-1: delay (ms) of the light and mood states (LightControllerV2 and its circuits) after the rest of the initial tables, like a Miniserver that sends them in a later frame. Default 0 (no delay). */
  lightStatesDelayMs?: number;
  /** a custom house (e.g. fixtureFromRealTypes); default is the Bramasole fixture */
  fixture?: Fixture;
  log?: (msg: string) => void;
}

export interface MockServer {
  port: number;
  fixture: Fixture;
  /** every command received after the handshake (plain text, uuids intact) */
  commandLog: string[];
  /** kind and inner command (first 3 segments only) of every enc/fenc wrapper received, e.g. "fenc:jdev/sys/getjwt" */
  encLog: string[];
  setState(uuid: string, v: number | string): void;
  getState(uuid: string): number | string | undefined;
  kickAll(code: number, reason?: string): void;
  clientCount(): number;
  /** number of valid tokens (killtoken removes one) */
  tokenCount(): number;
  /** stop answering keepalives (simulates a dead link) */
  muteKeepalive(on: boolean): void;
  close(): Promise<void>;
}

interface Client {
  ws: WebSocket;
  authed: boolean;
  user?: string;
  pendingKey?: { key: string; salt: string; user: string };
  pendingVisu?: { key: string; salt: string };
  /** the command being processed arrived as fenc: encrypt its response */
  fenc?: boolean;
  aes?: { key: Buffer; iv: Buffer };
  lastSalt?: string;
  subscribed: boolean;
}

const sha = (alg: string, s: string) => crypto.createHash(alg.toLowerCase()).update(s).digest('hex');
const hmac = (alg: string, keyHex: string, s: string) => crypto.createHmac(alg.toLowerCase(), Buffer.from(keyHex, 'hex')).update(s).digest('hex');

export async function startMock(opts: MockOptions = {}): Promise<MockServer> {
  const o = { tz: 'Europe/Zurich', user: 'demo', password: 'demo', visuPassword: 'visu', fencMode: 'body' as 'body' | 'envelope' | 'silent' | 'unsupported' | 'unsupported-refresh', visuWrongCode: 500 as 401 | 500, hashAlg: 'SHA256' as const, requireEncryption: true, tick: true, tickMs: 3000, latencyMs: 0, maxClients: 31, estimatedHeaders: true, initialTablesDelayMs: 20, lightStatesDelayMs: 0, ...opts };
  const log = o.log ?? (() => undefined);
  const fixture = opts.fixture ?? buildFixture();
  const { structure, states } = fixture;
  const values = new Map<string, number | string>();
  for (const s of states.values()) values.set(s.uuid, s.initial);
  const controls = structure.controls;
  /** top-level and sub controls by uuidAction (commands may target a light circuit) */
  const allControls: Record<string, LoxControl> = { ...controls };
  for (const c of Object.values(controls)) for (const sc of Object.values(c.subControls ?? {})) allControls[sc.uuidAction] = sc;
  const parentTypeOf = new Map<string, string>();
  for (const c of Object.values(controls)) for (const sc of Object.values(c.subControls ?? {})) parentTypeOf.set(sc.uuidAction, c.type);
  const controlByState = new Map<string, LoxControl>();
  for (const c of Object.values(allControls)) for (const v of Object.values(c.states ?? {})) for (const u of Array.isArray(v) ? v : [v]) controlByState.set(u, c);
  const st = (c: LoxControl, name: string): string => {
    const v = c.states?.[name];
    if (!v) throw new Error(`no state ${name} on ${c.name}`);
    return Array.isArray(v) ? v[0] : v;
  };
  const num = (u: string) => Number(values.get(u) ?? 0);

  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = privateKey.export({ format: 'jwk' }) as { n: string; d: string };
  const b64uBig = (s: string) => BigInt('0x' + Buffer.from(s, 'base64url').toString('hex'));
  const rsaN = b64uBig(jwk.n);
  const rsaD = b64uBig(jwk.d);
  const spkiB64 = (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).toString('base64');
  // Real Miniservers wrap the key in a CERTIFICATE header; the client has to cope with that.
  const publicKeyPem = `-----BEGIN CERTIFICATE-----${spkiB64}-----END CERTIFICATE-----`;

  const tokens = new Map<string, { user: string; validUntil: number }>();
  const clients = new Set<Client>();
  const commandLog: string[] = [];
  const encLog: string[] = [];
  const failures = new Map<string, number>();
  let keepaliveMuted = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (fn: () => void, ms: number) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); };

  // ------------------------------------------------------------- state change queue
  const dirty = new Set<string>();
  function setState(uuid: string, v: number | string) {
    if (values.get(uuid) === v) return;
    values.set(uuid, v);
    dirty.add(uuid);
  }
  const flushTimer = setInterval(() => {
    if (dirty.size === 0) return;
    const uuids = [...dirty]; dirty.clear();
    for (const c of clients) if (c.subscribed) sendEvents(c, uuids, false);
  }, 80);

  function sendEvents(c: Client, uuids: string[], initial: boolean) {
    const nums = uuids.filter((u) => states.get(u)?.kind === 'num').map((u) => ({ uuid: u, value: num(u) }));
    const texts = uuids.filter((u) => states.get(u)?.kind === 'text').map((u) => ({ uuid: u, iconUuid: '00000000-0000-0000-0000000000000000', text: String(values.get(u) ?? '') }));
    const send = (id: number, payload: Uint8Array) => {
      if (initial && o.estimatedHeaders) c.ws.send(buildHeader(id, payload.length + 512, true));
      c.ws.send(buildHeader(id, payload.length));
      c.ws.send(payload);
    };
    // split big tables in several frames to exercise the parser
    for (let i = 0; i < nums.length; i += 200) send(2, encodeValueEvents(nums.slice(i, i + 200), uuidToBytes));
    for (let i = 0; i < texts.length; i += 40) send(3, encodeTextEvents(texts.slice(i, i + 40), uuidToBytes));
  }

  // ------------------------------------------------------------- reply helpers
  const deliver = (c: Client, fn: () => void) => { if (o.latencyMs) later(() => c.ws.readyState === WebSocket.OPEN && fn(), o.latencyMs); else fn(); };
  function sendText(c: Client, text: string) {
    deliver(c, () => { c.ws.send(buildHeader(0, Buffer.byteLength(text))); c.ws.send(text); });
  }
  function sendFile(c: Client, bytes: Uint8Array) {
    deliver(c, () => { c.ws.send(buildHeader(1, bytes.length)); c.ws.send(bytes); });
  }
  const ctl = (cmd: string) => cmd.replace(/^jdev\//, 'dev/');
  function aesZero(c: Client, text: string): string {
    const data = Buffer.from(text, 'utf8');
    const padded = Buffer.concat([data, Buffer.alloc((16 - (data.length % 16)) % 16, 0)]);
    const cipher = crypto.createCipheriv('aes-256-cbc', c.aes!.key, c.aes!.iv);
    cipher.setAutoPadding(false);
    return Buffer.concat([cipher.update(padded), cipher.final()]).toString('base64');
  }
  function reply(c: Client, cmd: string, value: unknown, code = 200) {
    const text = JSON.stringify({ LL: { control: ctl(cmd), value, Code: String(code) } });
    if (c.fenc && c.aes) {
      // fenc: the Miniserver AES-encrypts the response (Base64)
      if (o.fencMode === 'silent') return;
      const b64 = aesZero(c, text);
      sendText(c, o.fencMode === 'envelope' ? JSON.stringify({ LL: { control: 'dev/sys/fenc/', value: b64, Code: '200' } }) : b64);
      return;
    }
    sendText(c, text);
  }

  // ------------------------------------------------------------- history/statistics
  const nowSec = () => Math.floor(Date.now() / 1000);
  void tzOffsetSec;

  function seriesFn(c: LoxControl, outputIdx = 0): (t: number) => number {
    const seed = seedOf(c.uuidAction);
    const n = c.name;
    if (n.startsWith('Temperatur')) return (t) => (n.endsWith('Terrasse') ? outdoorTemperatureAt(t, seed) : temperatureAt(t, seed));
    if (n.startsWith('Luftfeuchte')) return (t) => humidityAt(t, seed);
    if (n.startsWith('CO')) return (t) => co2At(t, seed);
    void outputIdx;
    return () => 0;
  }

  function v2Fn(c: LoxControl, output: string): (t: number) => number {
    const solar = c.name === 'Photovoltaik';
    if (output === 'actual') return solar ? solarAt : (t) => powerAt(t, 2.2);
    return solar ? solarTotalAt : (t) => energyTotalAt(t, 2.2);
  }

  function binaryStatsV1(c: LoxControl, ym: string): Uint8Array {
    const y = parseInt(ym.slice(0, 4), 10), m = parseInt(ym.slice(4, 6), 10);
    const start = wallToUnix(Date.UTC(y, m - 1, 1) / 1000, o.tz);
    const end = Math.min(wallToUnix(Date.UTC(y, m, 1) / 1000, o.tz), nowSec());
    const n = c.statistic?.outputs.length ?? 1;
    const f = seriesFn(c);
    const count = Math.max(0, Math.floor((end - start) / 300));
    const rec = 4 + 8 * n;
    const out = Buffer.alloc(count * rec);
    for (let i = 0; i < count; i++) {
      const t = start + i * 300;
      // seconds since 2009 on the Miniserver's WALL CLOCK (spec: "in local Miniserver-time"), DST included
      out.writeUInt32LE(unixToLoxLocalSeconds(t, o.tz) - LOX_EPOCH, i * rec);
      for (let k = 0; k < n; k++) out.writeDoubleLE(f(t), i * rec + 4 + 8 * k);
    }
    return out;
  }

  /** Start of every bucket of `unit` that overlaps [from, to]; day/month/year buckets begin at LOCAL midnights. */
  function bucketStarts(from: number, to: number, unit: string, step: number): number[] {
    const out: number[] = [];
    const nextOf = (t: number): number => {
      if (unit === 'day') return addLocalDays(t, 1, o.tz);
      if (unit === 'month') return startOfLocalMonth(t, o.tz, 1);
      if (unit === 'year') return startOfLocalYear(t, o.tz, 1);
      return t + step;
    };
    let t = unit === 'day' ? startOfLocalDay(from, o.tz) : unit === 'month' ? startOfLocalMonth(from, o.tz) : unit === 'year' ? startOfLocalYear(from, o.tz) : Math.floor(from / step) * step;
    while (t <= to && out.length < 30000) { out.push(t); t = nextOf(t); }
    return out;
  }

  function binaryStatsV2(c: LoxControl, kind: string, from: number, to: number, unit: string, group: string, output?: string): Uint8Array {
    const g = c.statisticV2?.groups.find((x) => String(x.id) === group);
    const outputs = output ? [output] : (g?.dataPoints.map((d) => d.output) ?? []);
    const modeStep: Record<number, number> = { 1: 600, 7: 600, 8: 300, 9: 600, 10: 1800, 11: 3600, 12: 900 };
    const unitStep: Record<string, number> = { hour: 3600, day: 86400, month: 30 * 86400, year: 365 * 86400 };
    const hi = Math.min(to, nowSec());
    const step = unit === 'all' ? (modeStep[g?.mode ?? 8] ?? 300) : (unitStep[unit] ?? 300);
    let pts: number[];
    if (unit === 'all' && kind !== 'diff') {
      const first = Math.ceil(from / step) * step;
      pts = [];
      for (let t = first; t <= hi && pts.length < 60000; t += step) pts.push(t);
    } else pts = bucketStarts(from, hi, unit === 'all' ? 'hour' : unit, unit === 'all' ? 3600 : step);
    const unitFor = unit === 'all' ? 'hour' : unit;
    const nextStart = (t: number) => (unitFor === 'day' ? addLocalDays(t, 1, o.tz) : unitFor === 'month' ? startOfLocalMonth(t, o.tz, 1) : unitFor === 'year' ? startOfLocalYear(t, o.tz, 1) : t + step);
    const rec = 4 + 8 * outputs.length;
    const out = Buffer.alloc(pts.length * rec);
    const fns = outputs.map((oName) => v2Fn(c, oName));
    pts.forEach((t, i) => {
      out.writeUInt32LE(t, i * rec);
      // diff: sum of the recorded differences inside the bucket; the bucket that contains "now" is partial
      fns.forEach((f, k) => out.writeDoubleLE(kind === 'diff' ? Math.max(0, f(Math.min(nextStart(t), Math.max(hi, t))) - f(t)) : f(t), i * rec + 4 + 8 * k));
    });
    return out;
  }

  // Start every simulated sensor at the value its own history has right now, so the live number and the
  // last chart point agree from the first second (F45).
  {
    const t0 = nowSec();
    for (const c of Object.values(controls)) {
      if (c.type === 'InfoOnlyAnalog' && c.statistic) {
        const digits = c.name.startsWith('CO') || c.name.startsWith('Luft') ? 0 : 2;
        values.set(st(c, 'value'), Number(seriesFn(c)(t0).toFixed(digits)));
      } else if (c.type === 'Meter') {
        const solar = c.name === 'Photovoltaik';
        values.set(st(c, 'actual'), Number((solar ? solarAt(t0) : powerAt(t0, 2.2)).toFixed(2)));
        values.set(st(c, 'total'), Number((solar ? solarTotalAt(t0) : energyTotalAt(t0, 2.2)).toFixed(1)));
      }
    }
    for (const c of Object.values(controls)) {
      if (c.type !== 'IRoomControllerV2') continue;
      const room = Object.values(controls).find((x) => x.type === 'InfoOnlyAnalog' && x.room === c.room && x.name.startsWith('Temperatur'));
      const hum = Object.values(controls).find((x) => x.type === 'InfoOnlyAnalog' && x.room === c.room && x.name.startsWith('Luftfeuchte'));
      if (room) values.set(st(c, 'tempActual'), num(st(room, 'value')));
      if (hum) values.set(st(c, 'humidityActual'), num(st(hum, 'value')));
    }
  }

  // ------------------------------------------------------------- animation
  const anims = new Map<string, ReturnType<typeof setInterval>>();
  function animate(c: LoxControl, target: number, ms: number, flagStates: { up?: string; down?: string; active?: string } = {}) {
    const pos = st(c, 'position');
    const cur = num(pos);
    const key = c.uuidAction;
    clearInterval(anims.get(key));
    const dir = target > cur ? 1 : -1;
    const setFlags = (d: number) => {
      if (flagStates.up) setState(flagStates.up, d < 0 ? 1 : 0);
      if (flagStates.down) setState(flagStates.down, d > 0 ? 1 : 0);
      if (flagStates.active) setState(flagStates.active, d);
    };
    if (Math.abs(target - cur) < 0.001) { setFlags(0); return; }
    setFlags(dir);
    const stepN = Math.max(2, Math.round(ms / 250));
    let i = 0;
    const iv = setInterval(() => {
      i++;
      const v = i >= stepN ? target : cur + ((target - cur) * i) / stepN;
      setState(pos, Math.round(v * 1000) / 1000);
      if (c.type === 'Window') setState(st(c, 'targetPosition'), target);
      if (i >= stepN) { clearInterval(iv); anims.delete(key); setFlags(0); }
    }, 250);
    anims.set(key, iv);
  }
  function stopAnim(c: LoxControl, flags: { up?: string; down?: string; active?: string } = {}) {
    clearInterval(anims.get(c.uuidAction)); anims.delete(c.uuidAction);
    if (flags.up) setState(flags.up, 0);
    if (flags.down) setState(flags.down, 0);
    if (flags.active) setState(flags.active, 0);
  }

  // ------------------------------------------------------------- control commands
  function handleIo(c: LoxControl, cmd: string): number {
    const [verb, ...args] = cmd.split('/');
    const v = verb.toLowerCase();
    switch (c.type) {
      case 'LightControllerV2': {
        const am = st(c, 'activeMoods');
        const list: number[] = JSON.parse(String(values.get(am) ?? '[]'));
        if (v === 'changeto') {
          const id = parseInt(args[0], 10);
          if (id === 778) setState(am, '[778]');
          else if (id === 777) setState(am, `[${MOODS[0].id}]`);
          else if (MOODS.some((m) => m.id === id)) setState(am, `[${id}]`);
          else return 404;
          return 200;
        }
        if (v === 'addmood') { const id = parseInt(args[0], 10); setState(am, JSON.stringify([...new Set([...list.filter((x) => x !== 778), id])])); return 200; }
        if (v === 'removemood') { const id = parseInt(args[0], 10); const n = list.filter((x) => x !== id); setState(am, JSON.stringify(n.length ? n : [778])); return 200; }
        return 404;
      }
      case 'Dimmer': {
        const p = st(c, 'position');
        if (v === 'on') setState(p, 60);
        else if (v === 'off') setState(p, 0);
        else if (/^\d+(\.\d+)?$/.test(verb)) setState(p, Math.min(100, Math.max(0, parseFloat(verb))));
        else return 404;
        return 200;
      }
      case 'Switch': {
        const a = st(c, 'active');
        if (v === 'on') setState(a, 1); else if (v === 'off') setState(a, 0); else if (v === 'pulse') setState(a, num(a) ? 0 : 1); else return 404;
        return 200;
      }
      case 'Pushbutton': {
        if (v !== 'pulse') return 404;
        const a = st(c, 'active'); setState(a, 1); later(() => setState(a, 0), 400);
        return 200;
      }
      case 'Jalousie': {
        const flags = { up: st(c, 'up'), down: st(c, 'down') };
        const pos = st(c, 'position');
        if (v === 'fullup') { setState(st(c, 'targetPosition'), 0); animate(c, 0, 5000, flags); }
        else if (v === 'fulldown') { setState(st(c, 'targetPosition'), 1); animate(c, 1, 5000, flags); }
        else if (v === 'up') animate(c, 0, 5000, flags);
        else if (v === 'down') animate(c, 1, 5000, flags);
        else if (v === 'stop') stopAnim(c, flags);
        else if (v === 'shade') { animate(c, 0.7, 3000, flags); setState(st(c, 'shadePosition'), 1); }
        else if (v === 'auto') setState(st(c, 'autoActive'), 1);
        else if (v === 'noauto') setState(st(c, 'autoActive'), 0);
        else if (v === 'manuallamelle') { const t = Math.min(1, Math.max(0, parseFloat(args[0]) / 100)); setState(st(c, 'targetPositionLamelle'), t); setState(st(c, 'shadePosition'), t); }
        else if (v === 'manualposition') { const t = Math.min(1, Math.max(0, parseFloat(args[0]) / 100)); setState(st(c, 'targetPosition'), t); animate(c, t, 3000, flags); }
        else return 404;
        void pos;
        return 200;
      }
      case 'Window': {
        if (v === 'fullopen' || v === 'open') animate(c, 1, 4000, { active: st(c, 'direction') });
        else if (v === 'fullclose' || v === 'close') animate(c, 0, 4000, { active: st(c, 'direction') });
        else if (v === 'movetoposition') animate(c, Math.min(1, Math.max(0, parseFloat(args[0]) / 100)), 3000, { active: st(c, 'direction') });
        else if (v === 'stop') stopAnim(c, { active: st(c, 'direction') });
        else return 404;
        return 200;
      }
      case 'Gate': {
        const f = { active: st(c, 'active') };
        if (v === 'open') animate(c, 1, 6000, f);
        else if (v === 'close') animate(c, 0, 6000, f);
        else if (v === 'stop') stopAnim(c, f);
        else return 404;
        return 200;
      }
      case 'Alarm': {
        if (v === 'on' || v === 'delayedon') { setState(st(c, 'armed'), 1); setState(st(c, 'armedAt'), nowSec()); }
        else if (v === 'off') { setState(st(c, 'armed'), 0); setState(st(c, 'level'), 0); }
        else if (v === 'quit') { setState(st(c, 'level'), 0); }
        else return 404;
        return 200;
      }
      case 'IRoomControllerV2': {
        // Semantics per Structure File V17 (IRC v2). tempTarget follows the active mode.
        const comfort = st(c, 'comfortTemperature'), off = st(c, 'comfortTemperatureOffset'), mode = st(c, 'activeMode'), tgt = st(c, 'tempTarget');
        const entries = st(c, 'overrideEntries');
        const syncTarget = () => { if (num(mode) === 1) setState(tgt, Math.round((num(comfort) + num(off)) * 10) / 10); };
        if (v === 'setcomfortmodetemp') {
          // temporary: only the offset changes; the schedule/comfort setpoint stays
          const t = parseFloat(args[0]);
          if (!Number.isFinite(t)) return 400;
          setState(off, Math.round((t - num(comfort)) * 10) / 10); syncTarget();
        } else if (v === 'setcomforttemperature') {
          // permanent rewrite of the comfort setpoint (the app must never send this)
          const t = parseFloat(args[0]);
          if (!Number.isFinite(t)) return 400;
          setState(comfort, t); setState(off, 0); syncTarget();
        } else if (v === 'override') {
          const m = parseInt(args[0], 10);
          if (![0, 1, 2, 3].includes(m)) return 400;
          setState(mode, m);
          const until = args[1] ? parseInt(args[1], 10) : 0;
          setState(entries, JSON.stringify([{ start: nowSec() - LOX_EPOCH, end: Number.isFinite(until) ? until : 0, reason: m === 1 ? 3 : m === 0 ? 4 : m === 3 ? 11 : 5, level: -1, severity: -1, source: null, isTimer: true }]));
          if (m === 1) syncTarget(); else if (m === 0) setState(tgt, num(comfort) - 3.5); else if (m === 3 && args[2]) setState(tgt, parseFloat(args[2]));
        } else if (v === 'stopoverride') {
          setState(entries, '[]'); setState(mode, 1); syncTarget();
        } else if (v === 'setmanualtemperature') setState(tgt, parseFloat(args[0]));
        else if (v === 'setoperatingmode') setState(st(c, 'operatingMode'), parseInt(args[0], 10));
        else return 404;
        return 200;
      }
      case 'CentralLightController': {
        const ids = (c.details?.controls as { uuid: string }[] | undefined) ?? [];
        for (const { uuid } of ids) { const l = controls[uuid]; if (l) setState(st(l, 'activeMoods'), v === 'on' ? '[1]' : '[778]'); }
        return v === 'on' || v === 'reset' ? 200 : 404;
      }
      case 'CentralJalousie': {
        const ids = (c.details?.controls as { uuid: string }[] | undefined) ?? [];
        for (const { uuid } of ids) { const b = controls[uuid]; if (!b) continue; const fl = { up: st(b, 'up'), down: st(b, 'down') }; if (v === 'fullup') animate(b, 0, 5000, fl); else if (v === 'fulldown') animate(b, 1, 5000, fl); else if (v === 'stop') stopAnim(b, fl); }
        return ['fullup', 'fulldown', 'stop', 'shade', 'auto', 'noauto'].includes(v) ? 200 : 404;
      }
      default: return 404;
    }
  }

  // ------------------------------------------------------------- command dispatch
  function authOk(c: Client, user: string) { c.authed = true; c.user = user; }
  const validUntil = () => nowSec() - LOX_EPOCH + 30 * 86400;
  const newToken = (user: string) => {
    const token = crypto.randomBytes(48).toString('base64url');
    const vu = validUntil();
    tokens.set(token, { user, validUntil: vu });
    return { token, vu };
  };

  function handle(c: Client, raw: string, viaEnc = false): void {
    const cmd = raw.replace(/^\/+/, '');
    const parts = cmd.split('/');
    const isAuthCmd = /^(jdev\/sys\/(getkey2?|getjwt|refreshjwt|keyexchange|enc|fenc|getPublicKey)|authwithtoken|keepalive)/i.test(cmd);
    if (!c.authed && !isAuthCmd) { reply(c, cmd, 'Unauthorized', 400); return; }
    if (!/^jdev\/sys\//.test(cmd) && cmd !== 'keepalive' && !cmd.startsWith('authwithtoken')) commandLog.push(cmd);

    if (cmd === 'keepalive') { if (!keepaliveMuted) deliver(c, () => c.ws.send(buildHeader(6, 0))); return; }

    if (cmd.startsWith('jdev/sys/keyexchange/')) {
      try {
        const cipher = Buffer.from(decodeURIComponent(parts.slice(3).join('/')), 'base64');
        const plain = Buffer.from(rsaPkcs1Decrypt(rsaN, rsaD, 256, cipher)).toString('utf8');
        const [k, iv] = plain.split(':');
        c.aes = { key: Buffer.from(k, 'hex'), iv: Buffer.from(iv, 'hex') };
        c.lastSalt = undefined;
        reply(c, cmd, 'Key exchanged');
      } catch { reply(c, cmd, 'bad key', 401); }
      return;
    }
    if (cmd.startsWith('jdev/sys/enc/') || cmd.startsWith('jdev/sys/fenc/')) {
      if (!c.aes) { reply(c, cmd, 'no session key', 401); return; }
      try {
        const ct = Buffer.from(decodeURIComponent(parts[3]), 'base64');
        const d = crypto.createDecipheriv('aes-256-cbc', c.aes.key, c.aes.iv);
        d.setAutoPadding(false);
        const plain = Buffer.concat([d.update(ct), d.final()]).toString('utf8').replace(/\0+$/, '');
        const p = plain.split('/');
        let inner: string;
        if (p[0] === 'salt') { inner = p.slice(2).join('/'); c.lastSalt = p[1]; }
        else if (p[0] === 'nextSalt' && c.lastSalt === p[1]) { inner = p.slice(3).join('/'); c.lastSalt = p[2]; }
        else { reply(c, cmd, 'salt mismatch', 401); return; }
        c.fenc = cmd.startsWith('jdev/sys/fenc/');
        if (c.fenc && (o.fencMode === 'unsupported' || (o.fencMode === 'unsupported-refresh' && inner.startsWith('jdev/sys/refreshjwt')))) {
          c.fenc = false; encLog.push('fenc-refused'); reply(c, cmd, 'unknown command', 404); return;
        }
        encLog.push(`${c.fenc ? 'fenc' : 'enc'}:${inner.split('/').slice(0, 3).join('/')}`);
        try { handle(c, inner, true); } finally { c.fenc = false; }
      } catch { reply(c, cmd, 'decrypt failed', 401); }
      return;
    }

    if (cmd.startsWith('jdev/sys/getkey2/')) {
      const user = decodeURIComponent(parts[3]);
      if (user !== o.user) { reply(c, cmd, 'unknown user', 401); return; }
      const key = crypto.randomBytes(20).toString('hex');
      const salt = crypto.randomBytes(8).toString('hex');
      c.pendingKey = { key, salt, user };
      reply(c, cmd, { key, salt, hashAlg: o.hashAlg });
      return;
    }
    if (cmd.startsWith('jdev/sys/getkey')) {
      const key = crypto.randomBytes(20).toString('hex');
      c.pendingKey = { key, salt: '', user: o.user };
      reply(c, cmd, key);
      return;
    }
    if (cmd.startsWith('jdev/sys/getjwt/')) {
      if (o.requireEncryption && !viaEnc) { reply(c, cmd, 'encryption required', 400); return; }
      const [, , , hash, userEnc] = parts;
      const user = decodeURIComponent(userEnc);
      const pk = c.pendingKey;
      const bad = () => {
        const n = (failures.get(user) ?? 0) + 1; failures.set(user, n);
        reply(c, cmd, 'unauthorized', 401);
        if (o.blockAfterFailures && n >= o.blockAfterFailures) later(() => c.ws.close(4003, 'blocked'), 20);
      };
      if (!pk || pk.user !== user) return bad();
      const pwHash = sha(o.hashAlg, `${o.password}:${pk.salt}`).toUpperCase();
      if (hmac(o.hashAlg, pk.key, `${user}:${pwHash}`) !== hash) return bad();
      failures.delete(user);
      const t = newToken(user);
      authOk(c, user);
      reply(c, cmd, { token: t.token, key: crypto.randomBytes(20).toString('hex'), validUntil: t.vu, tokenRights: 1038, unsecurePass: false });
      return;
    }
    if (cmd.startsWith('authwithtoken/') || cmd.startsWith('jdev/sys/refreshjwt/')) {
      const refresh = cmd.startsWith('jdev/sys/refreshjwt/');
      const base = refresh ? 3 : 1;
      const hash = parts[base];
      const user = decodeURIComponent(parts[base + 1] ?? '');
      const pk = c.pendingKey;
      if (!pk) { reply(c, cmd, 'no key', 401); return; }
      const match = [...tokens.entries()].find(([tok, info]) => info.user === user && hmac(o.hashAlg, pk.key, tok) === hash);
      if (!match) { reply(c, cmd, 'unauthorized', 401); return; }
      if (refresh) {
        tokens.delete(match[0]);
        const t = newToken(user);
        reply(c, cmd, { token: t.token, validUntil: t.vu, unsecurePass: false });
      } else {
        authOk(c, user);
        reply(c, cmd, { key: crypto.randomBytes(20).toString('hex'), validUntil: match[1].validUntil, tokenRights: 1038, unsecurePass: false });
      }
      return;
    }
    if (cmd.startsWith('jdev/sys/getvisusalt/')) {
      const user = decodeURIComponent(parts[3]);
      if (user !== o.user) { reply(c, cmd, 'unknown user', 401); return; }
      const key = crypto.randomBytes(20).toString('hex');
      const salt = crypto.randomBytes(8).toString('hex');
      c.pendingVisu = { key, salt };
      reply(c, cmd, { key, salt, hashAlg: o.hashAlg });
      return;
    }
    const visuOk = (hash: string) => !!c.pendingVisu && hmac(o.hashAlg, c.pendingVisu.key, sha(o.hashAlg, `${o.visuPassword}:${c.pendingVisu.salt}`).toUpperCase()) === hash;
    if (cmd.startsWith('jdev/sps/checkuservisupwd/')) {
      const ok = visuOk(parts[3]); c.pendingVisu = undefined;
      reply(c, cmd, ok ? '1' : 'wrong password', ok ? 200 : o.visuWrongCode);
      return;
    }
    if (cmd.startsWith('jdev/sps/ios/')) {
      const ctrl = controls[parts[4]];
      const ok = visuOk(parts[3]); c.pendingVisu = undefined; // the salt/key is single-use
      if (!ok) { reply(c, cmd, 'wrong password', o.visuWrongCode); return; }
      if (!ctrl) { reply(c, cmd, 'unknown control', 404); return; }
      const code = handleIo(ctrl, parts.slice(5).join('/'));
      reply(c, cmd, code === 200 ? '1' : 'unsupported command', code);
      return;
    }
    if (cmd.startsWith('jdev/sys/killtoken/')) {
      const user = decodeURIComponent(parts[4] ?? '');
      const pk = c.pendingKey;
      const match = pk && [...tokens.entries()].find(([tok, info]) => info.user === user && hmac(o.hashAlg, pk.key, tok) === parts[3]);
      if (!match) { reply(c, cmd, 'unauthorized', 401); return; }
      tokens.delete(match[0]);
      reply(c, cmd, { token: match[0].slice(0, 6) + '…' });
      return;
    }
    if (cmd === 'jdev/cfg/api') { reply(c, cmd, JSON.stringify({ snr: '50:4F:94:AA:BB:CC', version: '15.0.1.1', hasEventSlots: true })); return; }
    if (cmd === 'jdev/sps/LoxAPPversion3') { reply(c, cmd, structure.lastModified); return; }
    if (cmd === 'data/LoxAPP3.json') { sendText(c, JSON.stringify(structure)); return; }
    if (cmd === 'jdev/sps/enablebinstatusupdate') {
      reply(c, cmd, '1');
      c.subscribed = true;
      later(() => {
        if (c.ws.readyState !== WebSocket.OPEN) return;
        const all = [...states.keys()];
        if (!o.lightStatesDelayMs) { sendEvents(c, all, true); return; }
        const isLight = (u: string) => { const k = controlByState.get(u); return !!k && (k.type === 'LightControllerV2' || k.type === 'LightController' || /^LightControllerV2/.test(parentTypeOf.get(k.uuidAction) ?? '')); };
        sendEvents(c, all.filter((u) => !isLight(u)), true);
        later(() => { if (c.ws.readyState === WebSocket.OPEN) sendEvents(c, all.filter(isLight), true); }, o.lightStatesDelayMs);
      }, o.initialTablesDelayMs);
      return;
    }
    if (cmd.startsWith('binstatisticdata/')) {
      const ctrl = controls[parts[1]];
      if (!ctrl?.statistic) { reply(c, cmd, 'not found', 404); return; }
      sendFile(c, binaryStatsV1(ctrl, parts[2]));
      return;
    }
    if (cmd.startsWith('jdev/sps/getStatisticInfo/')) {
      const ctrl = controls[parts[3]];
      if (!ctrl?.statisticV2) { reply(c, cmd, 'not found', 404); return; }
      reply(c, cmd, ctrl.statisticV2.groups.map((g) => ({ id: Number(g.id), activeSince: g.activeSince ?? 0 })));
      return;
    }
    if (cmd.startsWith('jdev/sps/getStatistic/')) {
      const [, , , uuid, kind, from, to, unit, group, output] = parts;
      const ctrl = controls[uuid];
      if (!ctrl?.statisticV2) { reply(c, cmd, 'not found', 404); return; }
      sendFile(c, binaryStatsV2(ctrl, kind, parseInt(from, 10), parseInt(to, 10), unit, group, output));
      return;
    }
    if (cmd.startsWith('jdev/sps/io/')) {
      let ctrl = allControls[`${parts[3]}/${parts[4]}`]; // a light circuit: jdev/sps/io/{parent}/AI1/{cmd}
      let subIdx = 5;
      if (!ctrl) { ctrl = allControls[parts[3]]; subIdx = 4; }
      if (!ctrl) { reply(c, cmd, 'unknown control', 404); return; }
      const sub = parts.slice(subIdx).join('/');
      if (ctrl.isSecured && sub !== 'gethistory' && sub !== 'state' && sub !== 'all') { reply(c, cmd, 'visualization password required (use jdev/sps/ios)', 500); return; }
      if (sub === 'gethistory') { reply(c, cmd, JSON.stringify(historyEntries(nowSec(), ctrl.type))); return; }
      const code = handleIo(ctrl, sub);
      reply(c, cmd, code === 200 ? '1' : 'unsupported command', code);
      return;
    }
    reply(c, cmd, 'unknown command', 404);
  }

  // ------------------------------------------------------------- periodic simulation
  const tick = () => {
    const t = nowSec();
    for (const c of Object.values(controls)) {
      if (c.type === 'InfoOnlyAnalog' && c.statistic) {
        const u = st(c, 'value');
        const cur = num(u);
        const target = seriesFn(c)(t);
        const next = cur + (target - cur) * 0.2 + (Math.random() - 0.5) * (c.name.startsWith('CO') ? 12 : c.name.startsWith('Luft') ? 0.3 : 0.05);
        const digits = c.name.startsWith('CO') || c.name.startsWith('Luft') ? 0 : 2;
        setState(u, Number(next.toFixed(digits)));
      } else if (c.type === 'Meter') {
        const solar = c.name === 'Photovoltaik';
        setState(st(c, 'actual'), Number((solar ? solarAt(t) : powerAt(t, 2.2) + (Math.random() - 0.5) * 0.1).toFixed(2)));
        setState(st(c, 'total'), Number(((solar ? solarTotalAt(t) : energyTotalAt(t, 2.2))).toFixed(1)));
      } else if (c.type === 'IRoomControllerV2') {
        const u = st(c, 'tempActual');
        const target = num(st(c, 'tempTarget'));
        const room = Object.values(controls).find((x) => x.type === 'InfoOnlyAnalog' && x.room === c.room && x.name.startsWith('Temperatur'));
        const goal = room ? num(st(room, 'value')) : target - 0.4;
        setState(u, Number((num(u) + (goal - num(u)) * 0.3).toFixed(2)));
        const hum = Object.values(controls).find((x) => x.type === 'InfoOnlyAnalog' && x.room === c.room && x.name.startsWith('Luftfeuchte'));
        if (hum) setState(st(c, 'humidityActual'), num(st(hum, 'value')));
      }
    }
    const motion = Object.values(controls).find((x) => x.name === 'Bewegung Entrée');
    if (motion && Math.random() < 0.15) { const a = st(motion, 'active'); setState(a, num(a) ? 0 : 1); }
  };
  const tickTimer = o.tick ? setInterval(tick, o.tickMs) : undefined;

  // ------------------------------------------------------------- servers
  const httpServer = http.createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
    const send = (body: string, type = 'application/json') => { res.writeHead(200, { 'content-type': type }); res.end(body); };
    const ll = (control: string, value: unknown) => send(JSON.stringify({ LL: { control, value, Code: '200' } }));
    // test hooks (used by Playwright): /__mock/kick?code=1006, /__mock/set?name=Licht%20Wohnen&state=activeMoods&v=[2]
    if (url.startsWith('/__mock/')) {
      const q = new URL(req.url ?? '/', 'http://x').searchParams;
      if (url === '/__mock/kick') { for (const c of clients) { const code = Number(q.get('code') ?? 1006); if (code === 1006) c.ws.terminate(); else c.ws.close(code, 'kick'); } return send('{"ok":true}'); }
      if (url === '/__mock/mute') { keepaliveMuted = q.get('on') === '1'; return send('{"ok":true}'); }
      if (url === '/__mock/set') {
        const ctrl = Object.values(controls).find((c) => c.name === q.get('name'));
        if (!ctrl) { res.writeHead(404); res.end('no such control'); return; }
        const u = fixture.stateOf(ctrl.uuidAction, q.get('state') ?? '');
        const raw = q.get('v') ?? '';
        setState(u, states.get(u)?.kind === 'text' ? raw : Number(raw));
        return send('{"ok":true}');
      }
      if (url === '/__mock/tokens') return send(JSON.stringify({ count: tokens.size }));
      if (url === '/__mock/fenc') { o.fencMode = (q.get('mode') ?? 'body') as typeof o.fencMode; return send('{"ok":true}'); }
      if (url === '/__mock/stop-anims') {
        for (const c of Object.values(controls)) {
          if (!['Gate', 'Jalousie', 'Window'].includes(c.type)) continue;
          stopAnim(c, { up: c.states?.up ? st(c, 'up') : undefined, down: c.states?.down ? st(c, 'down') : undefined, active: c.states?.active ? st(c, 'active') : c.states?.direction ? st(c, 'direction') : undefined });
        }
        return send('{"ok":true}');
      }
      if (url === '/__mock/initial-delay') { o.initialTablesDelayMs = Number(q.get('ms') ?? 20); return send('{"ok":true}'); }
      if (url === '/__mock/light-delay') { o.lightStatesDelayMs = Number(q.get('ms') ?? 0); return send('{"ok":true}'); }
      if (url === '/__mock/latency') { o.latencyMs = Number(q.get('ms') ?? 0); return send('{"ok":true}'); }
      if (url === '/__mock/commands') return send(JSON.stringify(commandLog));
      res.writeHead(404); res.end('not found'); return;
    }
    if (url === '/jdev/cfg/api') return ll('dev/cfg/api', JSON.stringify({ snr: '50:4F:94:AA:BB:CC', version: '15.0.1.1', hasEventSlots: true }));
    if (url === '/jdev/sys/getPublicKey') return ll('dev/sys/getPublicKey', publicKeyPem);
    if (url === '/data/LoxAPP3.json') return send(JSON.stringify(structure));
    res.writeHead(404); res.end('not found');
  });
  const wss = new WebSocketServer({ noServer: true, handleProtocols: (p) => (p.has('remotecontrol') ? 'remotecontrol' : false) });
  httpServer.on('upgrade', (req, socket, head) => {
    if (!req.url?.startsWith('/ws/rfc6455')) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (clients.size >= o.maxClients) { ws.close(4008, 'no event slot'); return; }
      const c: Client = { ws, authed: false, subscribed: false };
      clients.add(c);
      log(`client connected (${clients.size})`);
      ws.on('message', (data: RawData, isBinary: boolean) => {
        if (isBinary) return;
        const text = data.toString();
        if (o.latencyMs) later(() => handle(c, text), o.latencyMs); else handle(c, text);
      });
      ws.on('close', () => { clients.delete(c); log(`client closed (${clients.size})`); });
      ws.on('error', () => undefined);
    });
  });
  await new Promise<void>((resolve) => httpServer.listen(o.port ?? 0, o.host ?? '127.0.0.1', resolve));
  const port = (httpServer.address() as { port: number }).port;

  return {
    port, fixture, commandLog, encLog,
    setState, getState: (u) => values.get(u),
    kickAll: (code, reason = 'kick') => { for (const c of clients) { if (code === 1006) c.ws.terminate(); else c.ws.close(code, reason); } },
    clientCount: () => clients.size,
    tokenCount: () => tokens.size,
    muteKeepalive: (on) => { keepaliveMuted = on; },
    close: async () => {
      clearInterval(flushTimer); if (tickTimer) clearInterval(tickTimer);
      for (const t of timers) clearTimeout(t);
      for (const a of anims.values()) clearInterval(a);
      for (const c of clients) c.ws.terminate();
      wss.close();
      await new Promise<void>((r) => httpServer.close(() => r()));
    },
  };
}
