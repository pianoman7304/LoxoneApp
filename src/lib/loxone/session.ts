import {
  buildAuthWithToken, buildGetJwt, buildRefreshJwt, generateClientUuid, LOX_EPOCH, parseKey2, type Key2Response, type TokenInfo,
} from './auth';
import {
  aesCbcZeroEncrypt, base64Encode, type HashAlg, type RsaPublicKey, type SessionCipher, buildKeyExchange, decryptResponse, encryptCommand, newSessionCipher, parseRsaPublicKey, randomSalt,
} from './crypto';
import { FrameParser, type LoxMessage, type TextEvent, type ValueEvent } from './framing';
import { ReadOnlyError, isCommandAllowed } from './readonly';
import type { LoxStructure } from './structure';
import type { FileRequester } from './statistics';
import type { LoxSocket, Target, Transport } from './transport';

export type ConnectionPhase = 'idle' | 'connecting' | 'authenticating' | 'loading' | 'connected' | 'degraded' | 'offline' | 'needs-login' | 'blocked';

export interface ConnectionState {
  phase: ConnectionPhase;
  /** human readable detail, e.g. close reason */
  detail?: string;
  /** ms epoch of the last frame carrying state data or a keepalive reply */
  lastUpdate?: number;
  rttMs?: number;
  reconnectInMs?: number;
  attempt?: number;
}

export interface StoredAuth { token: string; validUntil: number; hashAlg: HashAlg; clientUuid: string }

export interface SessionOptions {
  transport: Transport;
  target: Target;
  user: string;
  /** Needed only to obtain a token; never persisted or logged. */
  password?: string;
  auth?: StoredAuth | null;
  readOnly?: boolean;
  clientInfo?: string;
  keepaliveMs?: number;
  /** returns the cached structure (so that LoxAPP3.json is only downloaded when changed) */
  cachedStructure?: () => LoxStructure | null | undefined;
  autoReconnect?: boolean;
  requestTimeoutMs?: number;
}

export interface SessionEvents {
  state(s: ConnectionState): void;
  values(events: ValueEvent[]): void;
  texts(events: TextEvent[]): void;
  structure(s: LoxStructure): void;
  auth(a: StoredAuth): void;
  /** Called when stored credentials were rejected (401) */
  authRejected(): void;
  log(msg: string): void;
}

interface Pending {
  cmd: string;
  loose: boolean;
  resolve(v: LLResponse): void;
  reject(e: Error): void;
  timer: ReturnType<typeof setTimeout>;
}
interface PendingFile { cmd: string; resolve(v: Uint8Array): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }

export interface LLResponse { control: string; value: any; code: number }

const norm = (c: string) => c.replace(/^\/+/, '').replace(/^jdev\//, 'dev/').replace(/\/+$/, '');
const textEnc = new TextEncoder();

export function parseLL(text: string): LLResponse | null {
  try {
    const j = JSON.parse(text);
    if (!j || typeof j !== 'object' || !('LL' in j)) return null;
    const ll = j.LL;
    return { control: String(ll.control ?? ''), value: ll.value, code: parseInt(String(ll.Code ?? ll.code ?? '200'), 10) };
  } catch { return null; }
}

/** Close codes: whether to retry and how long to wait (ms). */
export function closePolicy(code: number): { retry: boolean; delayMs?: number; phase: ConnectionPhase; detail: string } {
  switch (code) {
    case 4003: return { retry: false, phase: 'blocked', detail: 'Blocked by the Miniserver after too many failed logins' };
    case 4004: return { retry: false, phase: 'needs-login', detail: 'A user was changed – sign in again' };
    case 4005: return { retry: false, phase: 'needs-login', detail: 'This user was changed – sign in again' };
    case 4006: return { retry: false, phase: 'blocked', detail: 'This user is disabled' };
    case 4007: return { retry: true, delayMs: 30_000, phase: 'offline', detail: 'The Miniserver is updating' };
    case 4008: return { retry: true, delayMs: 60_000, phase: 'offline', detail: 'No free event slot (31 clients max)' };
    default: return { retry: true, phase: 'offline', detail: 'Connection lost' };
  }
}

export class MiniserverSession implements FileRequester {
  private readonly o: SessionOptions;
  private readonly ev: Partial<SessionEvents> = {};
  private socket: LoxSocket | null = null;
  private parser: FrameParser;
  private pending: Pending[] = [];
  private files: PendingFile[] = [];
  private cipher: SessionCipher | null = null;
  private salt: string | null = null;
  private auth: StoredAuth | null;
  private state: ConnectionState = { phase: 'idle' };
  private keepaliveTimer?: ReturnType<typeof setInterval>;
  private keepaliveSentAt = 0;
  private keepaliveDeadline?: ReturnType<typeof setTimeout>;
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private attempt = 0;
  private generation = 0;
  private stopped = false;
  private awaitingFirstValues = false;
  private readOnly: boolean;
  structure: LoxStructure | null = null;

  constructor(options: SessionOptions) {
    this.o = options;
    this.auth = options.auth ?? null;
    this.readOnly = options.readOnly ?? true;
    this.parser = new FrameParser((m) => this.onMessage(m));
  }

  on<K extends keyof SessionEvents>(k: K, fn: SessionEvents[K]): void { (this.ev as any)[k] = fn; }
  get connection(): ConnectionState { return this.state; }
  get isReadOnly(): boolean { return this.readOnly; }
  setReadOnly(v: boolean): void { this.readOnly = v; }
  get storedAuth(): StoredAuth | null { return this.auth; }

  private setState(patch: Partial<ConnectionState> & { phase: ConnectionPhase }): void {
    this.state = { ...this.state, reconnectInMs: undefined, detail: undefined, ...patch };
    this.ev.state?.(this.state);
  }

  // ------------------------------------------------------------------ lifecycle

  start(): void {
    this.stopped = false;
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.generation++;
    this.clearTimers();
    this.failAll(new Error('Session stopped'));
    try { this.socket?.close(1000, 'client stop'); } catch { /* ignore */ }
    this.socket = null;
    this.setState({ phase: 'idle' });
  }

  /** Force an immediate reconnect (app foregrounded, network back, user pressed retry). */
  reconnectNow(): void {
    if (this.stopped) return;
    clearTimeout(this.reconnectTimer);
    this.generation++;
    try { this.socket?.close(1000, 'reconnect'); } catch { /* ignore */ }
    this.socket = null;
    this.clearTimers();
    this.failAll(new Error('Reconnecting'));
    void this.connect();
  }

  private clearTimers(): void {
    clearInterval(this.keepaliveTimer);
    clearTimeout(this.keepaliveDeadline);
    clearTimeout(this.refreshTimer);
    clearTimeout(this.reconnectTimer);
  }

  private failAll(e: Error): void {
    for (const p of this.pending.splice(0)) { clearTimeout(p.timer); p.reject(e); }
    for (const f of this.files.splice(0)) { clearTimeout(f.timer); f.reject(e); }
  }

  private async connect(): Promise<void> {
    const gen = ++this.generation;
    this.parser.reset();
    this.cipher = null;
    this.salt = null;
    this.setState({ phase: 'connecting', attempt: this.attempt, lastUpdate: this.state.lastUpdate, rttMs: this.state.rttMs });
    try {
      await this.openSocket(gen);
      if (gen !== this.generation) return;
      this.setState({ phase: 'authenticating' });
      await this.authenticate(gen);
      if (gen !== this.generation) return;
      this.setState({ phase: 'loading' });
      await this.loadStructure(gen);
      if (gen !== this.generation) return;
      await this.enableUpdates(gen);
    } catch (e) {
      if (gen !== this.generation) return;
      const err = e as Error;
      if (err instanceof AuthRejected) {
        this.auth = null;
        this.ev.authRejected?.();
        this.generation++; // makes the close handler of this socket a no-op (no reconnect loop)
        this.clearTimers();
        this.setState({ phase: 'needs-login', detail: err.message });
        try { this.socket?.close(1000, 'auth rejected'); } catch { /* ignore */ }
        this.socket = null;
        return;
      }
      this.ev.log?.(`connect failed: ${err.message}`);
      // Socket close handler schedules the retry if still open; otherwise do it here.
      if (!this.socket) this.scheduleReconnect(err.message);
      else { try { this.socket.close(1000, 'connect failed'); } catch { /* ignore */ } }
    }
  }

  private openSocket(gen: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let opened = false;
      const sock = this.o.transport.openSocket(this.o.target, {
        onOpen: () => { opened = true; resolve(); },
        onMessage: (d) => { if (gen === this.generation) this.parser.feed(d as any); },
        onClose: (code, reason) => {
          if (gen !== this.generation) return;
          this.socket = null;
          if (!opened) reject(new Error(`Socket closed before open (${code})`));
          this.handleClose(code, reason);
        },
        onError: (err) => { if (!opened) reject(err); else this.ev.log?.(`socket error: ${err.message}`); },
      });
      this.socket = sock;
    });
  }

  private handleClose(code: number, reason: string): void {
    this.clearTimers();
    this.failAll(new Error(`Socket closed (${code})`));
    if (this.stopped) return;
    const pol = closePolicy(code);
    if (!pol.retry) { this.setState({ phase: pol.phase, detail: pol.detail }); return; }
    this.scheduleReconnect(code === 1000 || code === 1006 || !reason ? pol.detail : reason, pol.delayMs);
  }

  private scheduleReconnect(detail: string, fixedDelay?: number): void {
    if (this.stopped || this.o.autoReconnect === false) { this.setState({ phase: 'offline', detail }); return; }
    const delay = fixedDelay ?? Math.min(30_000, 1000 * 2 ** Math.min(this.attempt, 5));
    this.attempt++;
    this.setState({ phase: 'offline', detail, reconnectInMs: delay, attempt: this.attempt });
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => { if (!this.stopped) void this.connect(); }, delay);
  }

  // ------------------------------------------------------------------ auth

  private get needsEncryption(): boolean { return !this.o.target.tls; }

  private async establishEncryption(gen: number): Promise<void> {
    const r = await this.o.transport.http(this.o.target, '/jdev/sys/getPublicKey');
    if (r.status !== 200) throw new Error(`getPublicKey failed (${r.status})`);
    const ll = parseLL(r.body);
    const pem = String(ll?.value ?? '');
    const pub: RsaPublicKey = parseRsaPublicKey(pem);
    if (gen !== this.generation) return;
    this.cipher = newSessionCipher();
    const res = await this.request(`jdev/sys/keyexchange/${buildKeyExchange(pub, this.cipher)}`);
    if (res.code !== 200) throw new Error(`keyexchange failed (${res.code})`);
    this.salt = null;
  }

  private async authenticate(gen: number): Promise<void> {
    if (this.needsEncryption) await this.establishEncryption(gen);
    const k2res = await this.request(`jdev/sys/getkey2/${encodeURIComponent(this.o.user)}`);
    if (k2res.code !== 200) throw new Error(`getkey2 failed (${k2res.code})`);
    const k2: Key2Response = parseKey2(k2res.value);

    if (this.auth) {
      const cmd = await buildAuthWithToken(this.o.user, this.auth.token, k2.key, this.auth.hashAlg);
      const r = await this.request(cmd, { loose: true });
      if (r.code === 200) { this.scheduleRefresh(); this.afterAuthenticated(); return; }
      if (r.code !== 401 && r.code !== 400) throw new Error(`authwithtoken failed (${r.code})`);
      this.auth = null; // fall through to password login if we have one
      this.ev.authRejected?.();
    }
    if (!this.o.password) throw new AuthRejected('Sign in required');
    const clientUuid = this.o.auth?.clientUuid ?? generateClientUuid();
    const cmd = await buildGetJwt(this.o.user, this.o.password, k2, clientUuid, this.o.clientInfo ?? 'Loxone Web App', 4);
    const r = await this.request(cmd, { loose: true });
    if (r.code === 401) throw new AuthRejected('Wrong user name or password');
    if (r.code !== 200) throw new Error(`getjwt failed (${r.code})`);
    const t = (typeof r.value === 'string' ? JSON.parse(r.value) : r.value) as TokenInfo;
    this.auth = { token: t.token, validUntil: t.validUntil, hashAlg: k2.hashAlg, clientUuid };
    this.ev.auth?.(this.auth);
    this.scheduleRefresh();
    this.afterAuthenticated();
  }

  private afterAuthenticated(): void {
    this.attempt = 0;
  }

  /** Refresh the JWT when less than 2 days of validity remain (checked on connect and every 6 h). */
  private scheduleRefresh(): void {
    clearTimeout(this.refreshTimer);
    const a = this.auth;
    if (!a) return;
    const msLeft = (a.validUntil + LOX_EPOCH) * 1000 - Date.now();
    const wait = msLeft < 2 * 86400_000 ? 0 : Math.min(6 * 3600_000, msLeft - 2 * 86400_000);
    this.refreshTimer = setTimeout(() => void this.refreshToken(), wait);
  }

  async refreshToken(): Promise<void> {
    const a = this.auth;
    if (!a || this.stopped) return;
    try {
      const k = await this.request(`jdev/sys/getkey2/${encodeURIComponent(this.o.user)}`);
      const k2 = parseKey2(k.value);
      const r = await this.request(await buildRefreshJwt(this.o.user, a.token, k2.key, a.hashAlg), { loose: true });
      if (r.code === 200) {
        const t = (typeof r.value === 'string' ? JSON.parse(r.value) : r.value) as TokenInfo;
        this.auth = { ...a, token: t.token ?? a.token, validUntil: t.validUntil };
        this.ev.auth?.(this.auth);
      }
    } catch (e) { this.ev.log?.(`token refresh failed: ${(e as Error).message}`); }
    this.scheduleRefresh();
  }

  // ------------------------------------------------------------------ structure + updates

  private async loadStructure(gen: number): Promise<void> {
    const cached = this.o.cachedStructure?.();
    if (cached) {
      let current: string | undefined;
      try {
        const r = await this.request('jdev/sps/LoxAPPversion3');
        current = String(r.value ?? '').replace(/^"|"$/g, '');
      } catch { /* fall through to download */ }
      if (current && current === cached.lastModified) {
        this.structure = cached;
        this.ev.structure?.(cached);
        return;
      }
    }
    const bytes = await this.requestFile('data/LoxAPP3.json', 120_000);
    if (gen !== this.generation) return;
    const s = JSON.parse(new TextDecoder().decode(bytes)) as LoxStructure;
    this.structure = s;
    this.ev.structure?.(s);
  }

  private async enableUpdates(gen: number): Promise<void> {
    this.awaitingFirstValues = true;
    const res = await this.request('jdev/sps/enablebinstatusupdate');
    if (gen !== this.generation) return;
    if (res.code !== 200) throw new Error(`enablebinstatusupdate failed (${res.code})`);
    // "connected" only once the initial tables arrived (or after a grace period if the house has none).
    setTimeout(() => {
      if (gen === this.generation && this.awaitingFirstValues) this.markConnected();
    }, 4000);
    this.startKeepalive();
  }

  private markConnected(): void {
    this.awaitingFirstValues = false;
    this.setState({ phase: 'connected', lastUpdate: Date.now(), rttMs: this.state.rttMs, attempt: 0 });
  }

  private startKeepalive(): void {
    clearInterval(this.keepaliveTimer);
    const every = this.o.keepaliveMs ?? 30_000;
    this.keepaliveTimer = setInterval(() => this.sendKeepalive(), every);
  }

  private sendKeepalive(): void {
    if (!this.socket) return;
    this.keepaliveSentAt = Date.now();
    try { this.socket.send('keepalive'); } catch { return; }
    clearTimeout(this.keepaliveDeadline);
    const wait = Math.max(5000, (this.o.keepaliveMs ?? 30_000) / 2);
    this.keepaliveDeadline = setTimeout(() => {
      if (this.state.phase === 'connected') this.setState({ ...this.state, phase: 'degraded', detail: 'No reply from the Miniserver' });
      // second miss: tear down and reconnect
      this.keepaliveDeadline = setTimeout(() => this.reconnectNow(), wait);
    }, wait);
  }

  // ------------------------------------------------------------------ message routing

  private onMessage(m: LoxMessage): void {
    switch (m.kind) {
      case 'values':
        if (this.awaitingFirstValues) this.markConnected();
        this.touch();
        this.ev.values?.(m.events);
        break;
      case 'texts':
        this.touch();
        this.ev.texts?.(m.events);
        break;
      case 'keepalive': {
        const rtt = Date.now() - this.keepaliveSentAt;
        clearTimeout(this.keepaliveDeadline);
        const wasDegraded = this.state.phase === 'degraded';
        const slow = rtt > 3000;
        this.state = { ...this.state, rttMs: rtt, lastUpdate: Date.now() };
        if (this.state.phase === 'connected' || wasDegraded) {
          this.setState({ phase: slow ? 'degraded' : 'connected', rttMs: rtt, lastUpdate: Date.now(), detail: slow ? 'Slow connection' : undefined });
        } else this.ev.state?.(this.state);
        break;
      }
      case 'outOfService':
        this.ev.log?.('Miniserver out of service');
        this.clearTimers();
        try { this.socket?.close(1000, 'out of service'); } catch { /* ignore */ }
        break;
      case 'text': this.onText(m.text); break;
      case 'file': this.onFile(m.data); break;
      default: break;
    }
  }

  private touch(): void { this.state = { ...this.state, lastUpdate: Date.now() }; }

  private onText(text: string): void {
    const ll = parseLL(text);
    if (ll) {
      const c = norm(ll.control);
      let i = this.pending.findIndex((p) => norm(p.cmd) === c);
      if (i < 0) {
        // encrypted commands echo the inner command or the enc wrapper; fall back to the oldest loose request
        i = this.pending.findIndex((p) => p.loose);
        if (i >= 0 && this.pending.length > 1 && !c.startsWith('dev/sys/')) i = -1;
      }
      if (i >= 0) {
        const [p] = this.pending.splice(i, 1);
        clearTimeout(p.timer);
        p.resolve(ll);
        return;
      }
      const f = this.files.findIndex((x) => norm(x.cmd) === c);
      if (f >= 0) {
        const [x] = this.files.splice(f, 1);
        clearTimeout(x.timer);
        x.reject(new Error(`Request failed (${ll.code})`));
      }
      return;
    }
    // Not an LL envelope: a text file (LoxAPP3.json, statistics.json ...)
    const f = this.files.shift();
    if (f) { clearTimeout(f.timer); f.resolve(textEnc.encode(text)); }
  }

  private onFile(data: Uint8Array): void {
    const f = this.files.shift();
    if (f) { clearTimeout(f.timer); f.resolve(data); }
  }

  // ------------------------------------------------------------------ requests

  private async wire(cmd: string): Promise<string> {
    const enc = this.cipher && (cmd.startsWith('authwithtoken/') || cmd.startsWith('jdev/sys/getjwt/') || cmd.startsWith('jdev/sys/refreshjwt/'));
    if (!enc || !this.cipher) return cmd;
    const next = randomSalt(4);
    const plain = this.salt ? `nextSalt/${this.salt}/${next}/${cmd}` : cmd;
    const out = this.salt
      ? await encryptRaw(this.cipher, plain)
      : await encryptCommand(this.cipher, cmd, next);
    this.salt = next;
    return out;
  }

  request(cmd: string, opts: { loose?: boolean; timeoutMs?: number } = {}): Promise<LLResponse> {
    if (!isCommandAllowed(cmd, this.readOnly)) return Promise.reject(new ReadOnlyError(cmd));
    return new Promise<LLResponse>((resolve, reject) => {
      const sock = this.socket;
      if (!sock) { reject(new Error('Not connected')); return; }
      const timer = setTimeout(() => {
        const i = this.pending.findIndex((p) => p.timer === timer);
        if (i >= 0) this.pending.splice(i, 1);
        reject(new Error(`Timeout waiting for ${cmd.split('/').slice(0, 4).join('/')}`));
      }, opts.timeoutMs ?? this.o.requestTimeoutMs ?? 15_000);
      this.pending.push({ cmd, loose: !!opts.loose, resolve, reject, timer });
      this.wire(cmd).then((w) => sock.send(w)).catch((e) => {
        clearTimeout(timer);
        const i = this.pending.findIndex((p) => p.timer === timer);
        if (i >= 0) this.pending.splice(i, 1);
        reject(e);
      });
    });
  }

  /** Download a file/binary response (structure, statistics). Responses are matched FIFO. */
  requestFile(cmd: string, timeoutMs = 60_000): Promise<Uint8Array> {
    if (!isCommandAllowed(cmd, this.readOnly)) return Promise.reject(new ReadOnlyError(cmd));
    return new Promise<Uint8Array>((resolve, reject) => {
      const sock = this.socket;
      if (!sock) { reject(new Error('Not connected')); return; }
      const timer = setTimeout(() => {
        const i = this.files.findIndex((p) => p.timer === timer);
        if (i >= 0) this.files.splice(i, 1);
        reject(new Error(`Timeout downloading ${cmd.split('/').slice(0, 3).join('/')}`));
      }, timeoutMs);
      this.files.push({ cmd, resolve, reject, timer });
      sock.send(cmd);
    });
  }

  /** Send a control command (jdev/sps/io/{uuid}/{cmd}); the resulting state events are the source of truth. */
  async sendControl(uuid: string, command: string): Promise<LLResponse> {
    const full = `jdev/sps/io/${uuid}/${command}`;
    return this.request(full);
  }

  async getHistory(uuid: string): Promise<any[]> {
    const r = await this.request(`jdev/sps/io/${uuid}/gethistory`);
    const v = typeof r.value === 'string' ? safeJson(r.value) : r.value;
    return Array.isArray(v) ? v : [];
  }

  async getStatisticInfo(uuid: string): Promise<{ id: number; activeSince: number }[]> {
    const r = await this.request(`jdev/sps/getStatisticInfo/${uuid}`);
    const v = typeof r.value === 'string' ? safeJson(r.value) : r.value;
    return Array.isArray(v) ? v : [];
  }
}

class AuthRejected extends Error {}

function safeJson(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }

/** enc of an already-assembled "nextSalt/prev/next/cmd" plaintext */
async function encryptRaw(c: SessionCipher, plain: string): Promise<string> {
  const ct = await aesCbcZeroEncrypt(c.key, c.iv, new TextEncoder().encode(plain));
  return `jdev/sys/enc/${encodeURIComponent(base64Encode(ct))}`;
}

export { decryptResponse };
