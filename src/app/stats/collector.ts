import type { Sample } from '../../lib/loxone/rollup';
import { type SeriesDescriptor, describeSeries, localValue } from '../../lib/loxone/statistics';
import type { LoxControl, StructureModel } from '../../lib/loxone/structure';
import { makeReader } from '../reader';
import type { StateStore } from '../stateStore';
import type { StatsRepository } from './repository';

interface Watch { control: LoxControl; desc: SeriesDescriptor; stateUuid: string }

/**
 * Records live samples of EVERY charted series into the local cache (P0-8, F02): the Miniserver only logs
 * what was enabled in Loxone Config, so room controllers (actual/target/humidity/CO2), window contacts,
 * lights, blinds, gates, motion and the alarm get their history here ("this device since ...").
 *  - analog values: at most one sample per minute, plus a heartbeat every 5 minutes
 *  - digital lanes and setpoints (step series): every change (deduplicated), plus a heartbeat every 30 minutes
 *  - a first sample ~20 s after start so a quiet series has a point even if nothing changes
 * Samples are flushed in batches.
 */
export class SampleCollector {
  private watches = new Map<string, Watch[]>(); // state uuid -> series
  private lastAt = new Map<string, number>();
  private lastVal = new Map<string, number>();
  private buf = new Map<string, Sample[]>();
  private timer?: ReturnType<typeof setInterval>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private first?: ReturnType<typeof setTimeout>;
  private soon?: ReturnType<typeof setTimeout>;
  private unsub?: () => void;
  private model?: StructureModel;

  constructor(private readonly repo: StatsRepository, private readonly store: StateStore, private readonly now: () => number = () => Date.now() / 1000) {}

  /** every (state uuid, series key) pair that is being recorded (tests and diagnostics) */
  watched(): { stateUuid: string; key: string }[] {
    return [...this.watches].flatMap(([stateUuid, ws]) => ws.map((w) => ({ stateUuid, key: w.desc.key })));
  }

  start(model: StructureModel): void {
    this.stop();
    this.model = model;
    this.watches.clear();
    for (const c of model.topLevelControls) {
      for (const d of describeSeries(c)) {
        if (d.accumulated || !d.localState) continue; // cumulative counters are not sampled locally
        const u = model.stateUuid(c, d.localState);
        if (!u) continue;
        (this.watches.get(u) ?? this.watches.set(u, []).get(u)!).push({ control: c, desc: d, stateUuid: u });
      }
    }
    this.unsub = this.store.onChange((uuid) => {
      for (const w of this.watches.get(uuid) ?? []) this.record(w, false);
    });
    this.timer = setInterval(() => void this.flush(), 15_000);
    this.first = setTimeout(() => this.sampleAll(false), 20_000);
    let beats = 0;
    this.heartbeat = setInterval(() => { beats++; this.sampleAll(true, beats % 6 === 0); }, 300_000);
  }

  /** Record the current value of every watched series (heartbeat). Step series only every 6th beat (30 min). */
  private sampleAll(force: boolean, includeStep = true): void {
    for (const ws of this.watches.values()) for (const w of ws) if (includeStep || !(w.desc.digital || w.desc.stepAfter)) this.record(w, force);
  }

  private record(w: Watch, force: boolean): void {
    if (!this.model) return;
    const v = localValue(w.control, w.desc, makeReader(this.model, this.store));
    if (v === undefined) return;
    const t = Math.floor(this.now());
    const key = w.desc.key;
    const stepLike = w.desc.digital || w.desc.stepAfter;
    if (!force) {
      if (stepLike) { if (this.lastVal.get(key) === v) return; }
      else if (t - (this.lastAt.get(key) ?? 0) < 60) return;
    }
    this.lastAt.set(key, t);
    this.lastVal.set(key, v);
    (this.buf.get(key) ?? this.buf.set(key, []).get(key)!).push({ t, v });
    // the very first samples of a series are written quickly so a new chart is not empty for 15 s
    if (!this.soon) this.soon = setTimeout(() => { this.soon = undefined; void this.flush(); }, 3000);
  }

  async flush(): Promise<void> {
    const entries = [...this.buf]; this.buf.clear();
    for (const [key, samples] of entries) {
      await this.repo.markLocalStart(key, samples[0].t);
      await this.repo.addRaw(key, samples);
    }
    if (entries.length && Math.random() < 0.05) for (const [key] of entries) await this.repo.compact(key);
  }

  stop(): void {
    clearInterval(this.timer); clearInterval(this.heartbeat); clearTimeout(this.first); clearTimeout(this.soon); this.soon = undefined; this.unsub?.();
    void this.flush();
  }
}
