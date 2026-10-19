import { MiniserverSession, VisuPasswordError, type ConnectionState, type StoredAuth } from '../lib/loxone/session';
import { askVisuPassword, visuCache } from './visu';
import { haptic } from '../lib/haptics';
import { MiniserverStatisticsClient } from '../lib/loxone/statistics';
import { ReadOnlyError } from '../lib/loxone/readonly';
import { StructureModel, type LoxControl, type LoxStructure } from '../lib/loxone/structure';
import { allLightsOffCommands } from '../lib/loxone/commands';
import type { Target, Transport } from '../lib/loxone/transport';
import { BrowserTransport } from '../lib/transports/browser';
import { TauriTransport, isTauri } from '../lib/transports/tauri';
import { type BridgeDefaults, type Profile, loadProfile, saveProfile, useApp } from './appStore';
import { type KV, createKV } from './kv';
import { stateStore } from './stateStore';
import { StatsRepository } from './stats/repository';
import { SampleCollector } from './stats/collector';
import { pending as pendingStore } from './pending';
import { stateUuidsOf } from './reader';

/**
 * Owns the Miniserver session and wires it into the stores:
 *  - instant start from the cached structure + last state snapshot (marked stale)
 *  - truthful connection state
 *  - token persistence (the password is never stored)
 */
class ConnectionManager {
  readonly kv: KV = createKV('loxone-app');
  readonly stats = new StatsRepository(this.kv, null);
  private collector = new SampleCollector(this.stats, stateStore);
  private session: MiniserverSession | null = null;
  private transport: Transport = isTauri() ? new TauriTransport() : new BrowserTransport();
  private snapshotTimer?: ReturnType<typeof setTimeout>;
  private bound = false;
  /** profile of a password login that has not succeeded yet (not exposed to the UI until it does) */
  private pendingProfile: Profile | null = null;

  constructor() {
    stateStore.onChange((uuid) => pendingStore.notifyState(uuid));
    let tz = useApp.getState().settings.miniserverTz;
    useApp.subscribe((st) => { if (st.settings.miniserverTz !== tz) { tz = st.settings.miniserverTz; this.applyTz(); } });
    pendingStore.onTimeout = (uuid, acked) => {
      if (acked) return; // acknowledged, simply no state change (e.g. already in that position)
      const name = useApp.getState().model?.controls.get(uuid)?.name;
      useApp.getState().toast(`${name ?? 'Device'}: no response from the Miniserver`, 'error');
    };
  }

  /** the Miniserver's zone drives V1 decoding and local-midnight boundaries (P0-9) */
  applyTz(): void {
    const tz = useApp.getState().settings.miniserverTz;
    this.stats.setTz(tz);
    if (this.session?.structure) this.stats.setClient(new MiniserverStatisticsClient(this.session, tz));
  }

  get currentSession(): MiniserverSession | null { return this.session; }
  get transportName(): string { return this.transport.name; }

  private readOnly(): boolean {
    const s = useApp.getState();
    return !!s.bridge?.readOnly || s.settings.readOnly;
  }

  async boot(): Promise<void> {
    const app = useApp;
    if (!isTauri()) {
      try { const r = await fetch('/bridge/defaults'); if (r.ok) app.setState({ bridge: (await r.json()) as BridgeDefaults }); } catch { /* no bridge */ }
    }
    const profile = await loadProfile();
    app.setState({ profile });
    if (profile) {
      const cached = await this.kv.get<LoxStructure>(`structure|${profile.host}|${profile.user}`);
      const snap = await this.kv.get<{ at: number; values: [string, number | string][] }>(`snapshot|${profile.host}|${profile.user}`);
      if (cached) {
        const model = new StructureModel(cached);
        if (snap) stateStore.load(snap.values);
        app.setState({ model, stale: true, snapshotAt: snap?.at ?? null });
      }
    }
    app.setState({ booted: true });
    if (!this.bound) {
      this.bound = true;
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.onForeground(); else void this.saveSnapshot(); });
      window.addEventListener('online', () => this.onForeground());
      window.addEventListener('pagehide', () => void this.saveSnapshot());
    }
    if (profile?.auth) this.connect(profile);
  }

  private onForeground(): void {
    const s = this.session;
    if (!s) return;
    const phase = s.connection.phase;
    const lastUpdate = s.connection.lastUpdate ?? 0;
    if (phase === 'offline' || phase === 'degraded' || Date.now() - lastUpdate > 45_000) s.reconnectNow();
  }

  /** Sign in with a password (obtains a token; the password is discarded afterwards). */
  async login(p: { host: string; port: number; tls: boolean; user: string; password: string; serial?: string }): Promise<void> {
    useApp.setState({ loggingIn: true, loginError: null });
    const previous = useApp.getState().profile;
    const profile: Profile = { host: p.host, port: p.port, tls: p.tls, user: p.user, serial: p.serial, auth: null };
    this.connect(profile, p.password);
    // wait for the first conclusive state
    await new Promise<void>((resolve) => {
      const unsub = useApp.subscribe((st) => {
        const ph = st.conn.phase;
        if (ph === 'connected' || ph === 'needs-login' || ph === 'blocked' || (ph === 'offline' && st.conn.attempt && st.conn.attempt >= 2)) { unsub(); resolve(); }
      });
    });
    const st = useApp.getState();
    if (st.conn.phase === 'connected') useApp.setState({ loggingIn: false });
    else {
      useApp.setState({ loggingIn: false, loginError: st.conn.detail ?? 'Could not connect' });
      this.session?.stop();
      this.session = null;
      this.pendingProfile = null;
      useApp.setState({ profile: previous, conn: { phase: previous ? ('needs-login' as const) : ('idle' as const) } });
    }
  }

  connect(profile: Profile, password?: string): void {
    this.session?.stop();
    this.collector.stop();
    const target: Target = { host: profile.host, port: profile.port, tls: profile.tls };
    const key = `${profile.host}|${profile.user}`;
    const app = useApp;
    this.pendingProfile = password ? profile : null;
    if (!password) app.setState({ profile });
    const session = new MiniserverSession({
      transport: this.transport, target, user: profile.user, password, auth: profile.auth, readOnly: this.readOnly(),
      clientInfo: 'Loxone Web App',
      cachedStructure: () => app.getState().model?.raw ?? null,
    });
    this.session = session;
    session.on('state', (c: ConnectionState) => {
      app.setState((st) => ({ conn: c, stale: c.phase === 'connected' ? false : st.stale }));
      if (c.phase === 'connected') this.pendingProfile = null;
    });
    session.on('values', (e) => { stateStore.pushValues(e); this.scheduleSnapshot(); });
    session.on('texts', (e) => { stateStore.pushTexts(e); this.scheduleSnapshot(); });
    session.on('structure', (s) => {
      const model = new StructureModel(s);
      app.setState({ model });
      void this.kv.set(`structure|${key}`, s);
      this.applyTz();
      this.stats.setClient(new MiniserverStatisticsClient(session, useApp.getState().settings.miniserverTz));
      this.collector.start(model);
    });
    session.on('auth', (a: StoredAuth) => {
      const next: Profile = { ...(this.pendingProfile ?? app.getState().profile!), auth: a };
      this.pendingProfile = null;
      app.setState({ profile: next });
      void saveProfile(next);
    });
    session.on('authRejected', () => {
      const cur = app.getState().profile;
      if (cur) { const next = { ...cur, auth: null }; app.setState({ profile: next }); void saveProfile(next); }
    });
    session.start();
  }

  /**
   * Sign out. The UI is reset immediately; in the background the token is killed on the Miniserver
   * (`killtoken`, best effort, 4 s) before the socket is closed. The old session's events are detached
   * so it cannot touch the stores any more.
   */
  logout(): Promise<void> {
    const s = this.session;
    this.session = null;
    this.collector.stop();
    visuCache.clear();
    pendingStore.clear();
    void saveProfile(null);
    stateStore.clear();
    useApp.setState({ profile: null, model: null, conn: { phase: 'idle' }, stale: false });
    if (!s) return Promise.resolve();
    for (const k of ['state', 'values', 'texts', 'structure', 'auth', 'authRejected', 'log'] as const) s.on(k, (() => undefined) as never);
    const kill = ['loading', 'connected', 'degraded'].includes(s.connection.phase) ? s.killToken() : Promise.resolve(false);
    return Promise.race([kill, new Promise<boolean>((r) => setTimeout(() => r(false), 4500))]).catch(() => false).then(() => { s.stop(); });
  }

  reconnect(): void { this.session?.reconnectNow(); }

  setReadOnly(v: boolean): void {
    useApp.getState().setSettings({ readOnly: v });
    this.session?.setReadOnly(this.readOnly());
  }

  private scheduleSnapshot(): void {
    if (this.snapshotTimer) return;
    this.snapshotTimer = setTimeout(() => { this.snapshotTimer = undefined; void this.saveSnapshot(); }, 5000);
  }

  async saveSnapshot(): Promise<void> {
    const p = useApp.getState().profile;
    if (!p || stateStore.size === 0 || useApp.getState().stale) return;
    await this.kv.set(`snapshot|${p.host}|${p.user}`, { at: Date.now(), values: stateStore.entries() });
  }

  /**
   * Send a control command. State events from the Miniserver are the source of truth (no optimistic
   * update). The control is marked pending until a state event arrives, the send fails, or 4 s pass
   * (see pending.ts). With `guard`, a second send while pending is ignored (card taps).
   */
  async send(control: LoxControl, command: string, opts: { guard?: boolean } = {}): Promise<boolean> {
    const s = this.session;
    const app = useApp.getState();
    const uuid = control.uuidAction;
    if (opts.guard && pendingStore.isPending(uuid)) return false;
    if (!s || s.connection.phase === 'offline' || s.connection.phase === 'connecting') { app.toast('Not connected', 'error'); return false; }
    if (control.isSecured && !this.readOnly()) return this.sendSecured(s, control, command);
    pendingStore.begin(uuid, stateUuidsOf([control]));
    haptic.tap();
    try {
      const r = await s.sendControl(uuid, command);
      if (r.code !== 200) { pendingStore.fail(uuid); haptic.error(); app.toast(`${control.name}: command failed (${r.code})`, 'error'); return false; }
      pendingStore.ack(uuid);
      haptic.success();
      return true;
    } catch (e) {
      pendingStore.fail(uuid); haptic.error();
      if (e instanceof ReadOnlyError) app.toast('Read-only mode is on – commands are disabled', 'info');
      else app.toast(`${control.name}: ${(e as Error).message}`, 'error');
      return false;
    }
  }

  /**
   * Secured control (control.isSecured): jdev/sps/ios with the visualization password. The password comes
   * from the 5-minute in-memory cache or the password sheet; a wrong one is discarded and asked again once.
   */
  private async sendSecured(s: MiniserverSession, control: LoxControl, command: string): Promise<boolean> {
    const app = useApp.getState();
    const uuid = control.uuidAction;
    for (let attempt = 0; attempt < 2; attempt++) {
      let pw = visuCache.get();
      if (pw === null) {
        pw = await askVisuPassword(control.name, (candidate) => s.checkVisuPassword(candidate));
        if (pw === null) return false; // cancelled
        visuCache.set(pw);
      }
      pendingStore.begin(uuid, stateUuidsOf([control]));
      try {
        const r = await s.sendSecured(uuid, command, pw);
        pw = '';
        if (r.code !== 200) { pendingStore.fail(uuid); app.toast(`${control.name}: command failed (${r.code})`, 'error'); return false; }
        pendingStore.ack(uuid);
        return true;
      } catch (e) {
        pendingStore.fail(uuid);
        if (e instanceof VisuPasswordError) { visuCache.clear(); app.toast('Incorrect visualization password', 'error'); continue; }
        if (e instanceof ReadOnlyError) app.toast('Read-only mode is on – commands are disabled', 'info');
        else app.toast(`${control.name}: ${(e as Error).message}`, 'error');
        return false;
      }
    }
    return false;
  }

  /** Safe "All lights off": allow-list of lights only. Returns a summary. */
  async allLightsOff(): Promise<{ sent: number; failed: number }> {
    const model = useApp.getState().model;
    if (!model) return { sent: 0, failed: 0 };
    const cmds = allLightsOffCommands(model.topLevelControls, (c) => model.category(c));
    let failed = 0;
    for (const c of cmds) {
      const ctl = model.controls.get(c.uuid)!;
      if (!(await this.send(ctl, c.cmd))) failed++;
    }
    return { sent: cmds.length - failed, failed };
  }
}

export const connection = new ConnectionManager();
