import { MiniserverSession, VisuPasswordError, type ConnectionState, type StoredAuth } from '@bramasole/core/loxone/session';
import { VisuCooldownError, askVisuPassword, clearVisuOnBackground, visuCache, visuGuard, visuScope } from './visu';
import { haptic } from '../lib/haptics';
import { MiniserverStatisticsClient } from '@bramasole/core/loxone/statistics';
import { ReadOnlyError } from '@bramasole/core/loxone/readonly';
import { StructureModel, type LoxControl, type LoxStructure } from '@bramasole/core/loxone/structure';
import { type ConfirmContext, confirmationFor } from '@bramasole/core/loxone/controls';
import { askConfirm } from './confirm';
import { allLightsOffCommands } from '@bramasole/core/loxone/commands';
import type { Target, Transport } from '@bramasole/core/loxone/transport';
import { BrowserTransport } from '../lib/transports/browser';
import { TauriTransport, isTauri } from '../lib/transports/tauri';
import { type BridgeDefaults, type Profile, loadProfile, saveProfile, useApp } from './appStore';
import { type KV, createKV } from './kv';
import { stateStore } from './stateStore';
import { StatsRepository } from './stats/repository';
import { SampleCollector } from './stats/collector';
import { pending as pendingStore } from './pending';
import { ackStateUuids } from '@bramasole/core/loxone/ack';

/**
 * Owns the Miniserver session and wires it into the stores:
 *  - instant start from the cached structure + last state snapshot (marked stale)
 *  - truthful connection state
 *  - token persistence (the password is never stored)
 */
/** how long the global "states ready" flag waits for the second initial table before it gives up (a house with no text states) */
export const STATES_READY_FALLBACK_MS = 4000;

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
      if (acked) return;
      const name = useApp.getState().model?.controls.get(uuid)?.name;
      useApp.getState().toast(`${name ?? 'Device'}: no response from the Miniserver`, 'error');
      haptic.error();
    };
    // one haptic, when the control's state actually changed (not when the HTTP reply arrived)
    pendingStore.onAck = () => haptic.success();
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
        app.setState({ model, stale: true, snapshotAt: snap?.at ?? null, statesReady: !!snap });
      }
    }
    app.setState({ booted: true });
    // ask the browser/OS not to evict the app's storage (collected history, settings) under pressure
    try { void navigator.storage?.persist?.(); } catch { /* not available */ }
    if (!this.bound) {
      this.bound = true;
      clearVisuOnBackground();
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
    useApp.setState({ loggingIn: true, loginError: null, fencPrompt: null });
    visuCache.clear();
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
      const fencApproval = st.conn.fencApproval;
      useApp.setState(fencApproval
        ? { loggingIn: false, loginError: null, fencPrompt: { host: p.host, reason: st.conn.fencReason, declined: fencApproval === 'declined' } }
        : { loggingIn: false, loginError: st.conn.detail ?? 'Could not connect' });
      this.session?.stop();
      this.session = null;
      this.pendingProfile = null;
      useApp.setState({ profile: previous, conn: { phase: previous ? ('needs-login' as const) : ('idle' as const) } });
    }
  }

  connect(profile: Profile, password?: string): void {
    visuCache.clear();
    this.session?.stop();
    this.collector.stop();
    const target: Target = { host: profile.host, port: profile.port, tls: profile.tls };
    const key = `${profile.host}|${profile.user}`;
    const app = useApp;
    this.pendingProfile = password ? profile : null;
    app.setState({ statesReady: stateStore.size > 0 });
    if (!password) app.setState({ profile });
    const session = new MiniserverSession({
      transport: this.transport, target, user: profile.user, password, auth: profile.auth, readOnly: this.readOnly(),
      fencFallback: useApp.getState().settings.fencFallback?.[profile.host] ?? 'ask',
      clientInfo: 'Loxone Web App',
      cachedStructure: () => app.getState().model?.raw ?? null,
    });
    this.session = session;
    session.on('state', (c: ConnectionState) => {
      app.setState((st) => ({ conn: c, stale: c.phase === 'connected' ? false : st.stale }));
      if (c.phase === 'connected') this.pendingProfile = null;
    });
    // P0-1: the global flag waits for BOTH initial tables (values and texts). A house without any text state would wait
    // forever, so 4 s after the first table arrives the flag is set anyway. Every card additionally waits for its own primary state.
    const seen = { values: false, texts: false };
    let fallback: ReturnType<typeof setTimeout> | undefined;
    const ready = (kind: 'values' | 'texts') => {
      seen[kind] = true;
      if (app.getState().statesReady) return;
      if (seen.values && seen.texts) { clearTimeout(fallback); app.setState({ statesReady: true }); } else fallback ??= setTimeout(() => { if (this.session === session) app.setState({ statesReady: true }); }, STATES_READY_FALLBACK_MS);
    };
    session.on('values', (e) => { stateStore.pushValues(e); ready('values'); this.scheduleSnapshot(); });
    session.on('texts', (e) => { stateStore.pushTexts(e); ready('texts'); this.scheduleSnapshot(); });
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
    useApp.setState({ profile: null, model: null, conn: { phase: 'idle' }, stale: false, statesReady: false });
    if (!s) return Promise.resolve();
    for (const k of ['state', 'values', 'texts', 'structure', 'auth', 'authRejected', 'log'] as const) s.on(k, (() => undefined) as never);
    const kill = ['loading', 'connected', 'degraded'].includes(s.connection.phase) ? s.killToken() : Promise.resolve(false);
    return Promise.race([kill, new Promise<boolean>((r) => setTimeout(() => r(false), 4500))]).catch(() => false).then(() => { s.stop(); });
  }

  reconnect(): void { this.session?.reconnectNow(); }

  /** P0-2: remember the user's decision about an unencrypted token exchange for a host (`null` forgets it: ask again). */
  setFencFallback(host: string, v: 'approved' | 'declined' | null): void {
    const cur = { ...useApp.getState().settings.fencFallback };
    if (v === null) delete cur[host]; else cur[host] = v;
    useApp.getState().setSettings({ fencFallback: cur });
    useApp.setState({ fencPrompt: null });
  }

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
   * Send a control command. State events from the Miniserver are the source of truth (no optimistic update). The
   * control is marked pending until one of its ack states changes (packages/core/src/loxone/ack.ts), the send fails, or 15 s pass;
   * after 4 s the UI says "Still sending…" (pending.ts). With `guard`, a second send while pending (or while the
   * password sheet is open for this control) is ignored: every button of every surface passes it.
   */
  async send(control: LoxControl, command: string, opts: { guard?: boolean } = {}): Promise<boolean> {
    const s = this.session;
    const app = useApp.getState();
    const uuid = control.uuidAction;
    if (opts.guard && pendingStore.isPending(uuid)) return false;
    if (!s || s.connection.phase === 'offline' || s.connection.phase === 'connecting') { app.toast('Not connected', 'error'); return false; }
    if (control.isSecured && !this.readOnly()) return this.sendSecured(s, control, command);
    // P0-3: opening a gate or door and disarming the alarm are confirmed first (a secured control asks for its password instead)
    const need = this.readOnly() ? null : confirmationFor(control, command, this.confirmContext(control));
    if (need) {
      pendingStore.lock(uuid); // the control is locked while the sheet is open: a second tap does not stack a second sheet
      const ok = await askConfirm(need).finally(() => pendingStore.unlock(uuid)); // closes itself after 30 s (R4-16)
      if (!ok) return false;
      // the sheet may have been open for a while: send only if THIS session is still connected (R4-16)
      const live = this.session;
      if (live !== s || !(live.connection.phase === 'connected' || live.connection.phase === 'degraded')) { useApp.getState().toast('The connection changed while the confirmation was open. Nothing was sent.', 'error'); return false; }
    }
    pendingStore.begin(uuid, ackStateUuids(control));
    try {
      const r = await s.sendControl(uuid, command);
      if (r.code !== 200) { pendingStore.fail(uuid); haptic.error(); app.toast(`${control.name}: command failed (${r.code})`, 'error'); return false; }
      pendingStore.ack(uuid);
      if (command === 'pulse') useApp.setState((st) => ({ lastPulse: { ...st.lastPulse, [uuid]: Date.now() } }));
      return true;
    } catch (e) {
      pendingStore.fail(uuid); haptic.error();
      if (e instanceof ReadOnlyError) app.toast('Read-only mode is on – commands are disabled', 'info');
      else app.toast(`${control.name}: ${(e as Error).message}`, 'error');
      return false;
    }
  }

  /** what the confirm rules may look at besides the control itself: its parent (an Intercom output), its room and category, the user's override */
  private confirmContext(control: LoxControl): ConfirmContext {
    const st = useApp.getState();
    const model = st.model;
    const parentUuid = model?.parentOf.get(control.uuidAction);
    return {
      parent: parentUuid ? model?.controls.get(parentUuid) : undefined,
      roomName: model?.roomName(control),
      categoryName: model?.category(control)?.name,
      override: st.settings.confirmOverride?.[control.uuidAction],
    };
  }

  /** the scope (host + user) the visualization password belongs to */
  private visuScope(): string {
    const p = useApp.getState().profile;
    return visuScope(p?.host ?? '', p?.user ?? '');
  }

  /** Wrong passwords are counted per host + user; the third one starts a 30 s cooldown. */
  private async verifyVisu(s: MiniserverSession, scope: string, candidate: string): Promise<boolean> {
    const wait = visuGuard.blockedForSec(scope);
    if (wait > 0) throw new VisuCooldownError(wait);
    const ok = await s.checkVisuPassword(candidate);
    if (ok) visuGuard.reset(scope); else visuGuard.fail(scope);
    return ok;
  }

  /**
   * Secured control (control.isSecured): jdev/sps/ios with the visualization password. The password comes from the
   * 5-minute in-memory cache (keyed by host + user) or the password sheet. While the sheet is open the control is
   * locked (no second send, no second sheet). A wrong password is discarded; three in a row start a 30 s cooldown.
   */
  private async sendSecured(s: MiniserverSession, control: LoxControl, command: string): Promise<boolean> {
    const app = useApp.getState();
    const uuid = control.uuidAction;
    const scope = this.visuScope();
    const blocked = visuGuard.blockedForSec(scope);
    if (blocked > 0) { app.toast(`Too many wrong passwords. Try again in ${blocked} s.`, 'error'); return false; }
    pendingStore.lock(uuid);
    try {
      for (let attempt = 0; attempt < visuGuard.maxTries; attempt++) {
        let pw = visuCache.get(scope);
        if (pw === null) {
          pw = await askVisuPassword(control.name, scope, (candidate) => this.verifyVisu(s, scope, candidate));
          if (pw === null) return false; // cancelled
          visuCache.set(scope, pw);
        }
        pendingStore.unlock(uuid);
        pendingStore.begin(uuid, ackStateUuids(control));
        try {
          const r = await s.sendSecured(uuid, command, pw);
          pw = '';
          if (r.code !== 200) { pendingStore.fail(uuid); haptic.error(); app.toast(`${control.name}: command failed (${r.code})`, 'error'); return false; }
          visuGuard.reset(scope);
          pendingStore.ack(uuid);
          return true;
        } catch (e) {
          pendingStore.fail(uuid);
          if (e instanceof VisuPasswordError) {
            visuCache.clear(); visuGuard.fail(scope); haptic.error();
            const wait = visuGuard.blockedForSec(scope);
            if (wait > 0) { app.toast(`Incorrect visualization password. Try again in ${wait} s.`, 'error'); return false; }
            app.toast('Incorrect visualization password', 'error');
            pendingStore.lock(uuid);
            continue;
          }
          haptic.error();
          if (e instanceof ReadOnlyError) app.toast('Read-only mode is on – commands are disabled', 'info');
          else app.toast(`${control.name}: ${(e as Error).message}`, 'error');
          return false;
        }
      }
      return false;
    } finally { pendingStore.unlock(uuid); }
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
