import type { Sample } from '../../lib/loxone/rollup';
import { type SeriesDescriptor, describeStatistics } from '../../lib/loxone/statistics';
import type { StructureModel } from '../../lib/loxone/structure';
import type { StateStore } from '../stateStore';
import type { StatsRepository } from './repository';

/**
 * Records live samples for charted series into the local cache so sensors keep a history even when
 * the Miniserver does not log them ("collected on this device since …"). Samples are throttled to one
 * per minute per series (plus a 5-minute heartbeat so flat lines render) and flushed in batches.
 */
export class SampleCollector {
  private map = new Map<string, SeriesDescriptor>(); // state uuid -> series
  private lastAt = new Map<string, number>();
  private buf = new Map<string, Sample[]>();
  private timer?: ReturnType<typeof setInterval>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private unsub?: () => void;

  constructor(private readonly repo: StatsRepository, private readonly store: StateStore, private readonly now: () => number = () => Date.now() / 1000) {}

  start(model: StructureModel): void {
    this.stop();
    this.map.clear();
    for (const c of model.topLevelControls) {
      for (const d of describeStatistics(c)) {
        if (d.accumulated) continue; // cumulative counters are not sampled locally
        let stateName: string | undefined;
        if (d.version === 2) stateName = d.output;
        else if (c.type === 'InfoOnlyAnalog' && d.outputIndex === 0) stateName = 'value';
        const u = stateName ? model.stateUuid(c, stateName) : undefined;
        if (u) this.map.set(u, d);
      }
    }
    this.unsub = this.store.onChange((uuid, v) => {
      const d = this.map.get(uuid);
      if (!d || typeof v !== 'number') return;
      this.record(d, uuid, v, false);
    });
    this.timer = setInterval(() => void this.flush(), 15_000);
    this.heartbeat = setInterval(() => {
      for (const [u, d] of this.map) { const v = this.store.num(u); if (v !== undefined) this.record(d, u, v, true); }
    }, 300_000);
  }

  private record(d: SeriesDescriptor, uuid: string, v: number, force: boolean): void {
    const t = Math.floor(this.now());
    if (!force && t - (this.lastAt.get(uuid) ?? 0) < 60) return;
    this.lastAt.set(uuid, t);
    (this.buf.get(d.key) ?? this.buf.set(d.key, []).get(d.key)!).push({ t, v });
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
    clearInterval(this.timer); clearInterval(this.heartbeat); this.unsub?.();
    void this.flush();
  }
}
