/** Energy page logic (P1-4): which meters produce and which consume, totals of partial periods, self-sufficiency, kWh precision. Pure. */
import type { Series } from './rollup';
import { type SeriesDescriptor, describeStatistics } from './statistics';
import type { LoxControl, StructureModel } from './structure';

const PRODUCTION = /photovolt|\bpv\b|solar|erzeug|produk|einspeis/i;
export const isProductionMeter = (c: Pick<LoxControl, 'name'>): boolean => PRODUCTION.test(c.name);

export interface EnergyMeters {
  /** accumulated kWh series (per-bucket energy) of consuming meters / producing meters */
  consumption: SeriesDescriptor[];
  production: SeriesDescriptor[];
  /** instantaneous power series (kW) for the "power now" cards */
  power: SeriesDescriptor[];
}

export function energyMeters(model: StructureModel): EnergyMeters {
  const out: EnergyMeters = { consumption: [], production: [], power: [] };
  for (const c of model.topLevelControls) {
    if (c.type !== 'Meter') continue;
    for (const d of describeStatistics(c)) {
      if (d.group !== 'energy') continue;
      if (!d.accumulated) { out.power.push(d); continue; }
      (isProductionMeter(c) ? out.production : out.consumption).push(d);
    }
  }
  return out;
}

/** Sum of the buckets that start at or after `since` (a partial current bucket counts: the total is "so far"). */
export function sumSince(s: Pick<Series, 't' | 'v'>, since: number): number {
  let sum = 0;
  for (let i = 0; i < s.t.length; i++) if (s.t[i] >= since && s.v[i] !== null && Number.isFinite(s.v[i])) sum += s.v[i] as number;
  return sum;
}

/** Sum of several series by bucket start time. */
export function sumSeries(list: Pick<Series, 't' | 'v'>[]): { t: number[]; v: number[] } {
  const by = new Map<number, number>();
  for (const s of list) for (let i = 0; i < s.t.length; i++) { const v = s.v[i]; if (v !== null && Number.isFinite(v)) by.set(s.t[i], (by.get(s.t[i]) ?? 0) + (v as number)); }
  const t = [...by.keys()].sort((a, b) => a - b);
  return { t, v: t.map((x) => by.get(x)!) };
}

/**
 * Share of the consumption covered by the own production, bucket by bucket (energy produced and used in the same bucket):
 * sum(min(production, consumption)) / sum(consumption). Coarse buckets (days) overestimate it, so the UI says "about".
 */
export function selfSufficiency(consumption: { t: number[]; v: number[] }, production: { t: number[]; v: number[] }): number | null {
  const prod = new Map(production.t.map((t, i) => [t, production.v[i]] as const));
  let total = 0, covered = 0;
  consumption.t.forEach((t, i) => { const c = consumption.v[i]; total += c; covered += Math.min(c, prod.get(t) ?? 0); });
  return total > 0 ? covered / total : null;
}

/** kWh with decimals (P1-4): 2 below 10 kWh, otherwise 1 ("2 kWh" for a 1.7 kWh peak was a precision bug). */
export function kwhFormat(max: number): string { return max < 10 ? '%.2f kWh' : max < 1000 ? '%.1f kWh' : '%.0f kWh'; }

/** Whether the last bucket of a series is still running at `now` (the value is "so far"). */
export function lastBucketOpen(t: number[], now: number): boolean {
  if (t.length < 2) return false;
  const step = t[t.length - 1] - t[t.length - 2];
  return step > 0 && now < t[t.length - 1] + step;
}
