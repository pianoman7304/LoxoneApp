import { LOX_EPOCH } from './auth';
import type { LoxControl } from './structure';
import type { Sample } from './rollup';

export interface DecodedRecords { t: number[]; values: number[][] }

/**
 * V1 `binstatisticdata`: uint32 ts (seconds since 2009-01-01, *Miniserver local time*) + N float64.
 * `tzOffsetMinutes` is the Miniserver's UTC offset (east positive). If omitted, the client's own
 * zone at that moment is used (correct while the phone is in the Miniserver's zone).
 */
export function v1LocalToUnix(ts: number, tzOffsetMinutes?: number): number {
  const naive = ts + LOX_EPOCH; // the local wall clock encoded as if it were UTC
  if (tzOffsetMinutes !== undefined) return naive - tzOffsetMinutes * 60;
  const d = new Date(naive * 1000);
  const real = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
  return Math.floor(real.getTime() / 1000);
}

export function decodeV1(data: Uint8Array, nOutputs: number, tzOffsetMinutes?: number): DecodedRecords {
  const rec = 4 + 8 * nOutputs;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const t: number[] = [];
  const values: number[][] = Array.from({ length: nOutputs }, () => []);
  for (let o = 0; o + rec <= data.byteLength; o += rec) {
    t.push(v1LocalToUnix(v.getUint32(o, true), tzOffsetMinutes));
    for (let k = 0; k < nOutputs; k++) values[k].push(v.getFloat64(o + 4 + 8 * k, true));
  }
  return { t, values };
}

/** V2 `getStatistic`: uint32 Unix UTC + N float64. */
export function decodeV2(data: Uint8Array, nOutputs: number): DecodedRecords {
  const rec = 4 + 8 * nOutputs;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const t: number[] = [];
  const values: number[][] = Array.from({ length: nOutputs }, () => []);
  for (let o = 0; o + rec <= data.byteLength; o += rec) {
    t.push(v.getUint32(o, true));
    for (let k = 0; k < nOutputs; k++) values[k].push(v.getFloat64(o + 4 + 8 * k, true));
  }
  return { t, values };
}

export function encodeV1(records: { t: number; values: number[] }[], n: number, tzOffsetMinutes: number): Uint8Array {
  const rec = 4 + 8 * n;
  const out = new Uint8Array(records.length * rec);
  const v = new DataView(out.buffer);
  records.forEach((r, i) => {
    v.setUint32(i * rec, r.t + tzOffsetMinutes * 60 - LOX_EPOCH, true);
    r.values.forEach((x, k) => v.setFloat64(i * rec + 4 + 8 * k, x, true));
  });
  return out;
}

export function encodeV2(records: { t: number; values: number[] }[], n: number): Uint8Array {
  const rec = 4 + 8 * n;
  const out = new Uint8Array(records.length * rec);
  const v = new DataView(out.buffer);
  records.forEach((r, i) => {
    v.setUint32(i * rec, r.t, true);
    r.values.forEach((x, k) => v.setFloat64(i * rec + 4 + 8 * k, x, true));
  });
  return out;
}

export function toSamples(d: DecodedRecords, output = 0): Sample[] {
  return d.t.map((t, i) => ({ t, v: d.values[output][i] }));
}

/** "YYYYMM" strings covering [fromUnix, toUnix]. */
export function monthsBetween(fromUnix: number, toUnix: number): string[] {
  const out: string[] = [];
  const a = new Date(fromUnix * 1000);
  const b = new Date(toUnix * 1000);
  let y = a.getFullYear(), m = a.getMonth();
  while (y < b.getFullYear() || (y === b.getFullYear() && m <= b.getMonth())) {
    out.push(`${y}${String(m + 1).padStart(2, '0')}`);
    m++;
    if (m > 11) { m = 0; y++; }
  }
  return out;
}

export function monthKeyIsPast(ym: string, now = new Date()): boolean {
  const y = parseInt(ym.slice(0, 4), 10), m = parseInt(ym.slice(4), 10) - 1;
  return y < now.getFullYear() || (y === now.getFullYear() && m < now.getMonth());
}

// ---------------------------------------------------------------- descriptors

export interface SeriesDescriptor {
  /** stable cache key */
  key: string;
  controlUuid: string;
  controlName: string;
  label: string;
  version: 1 | 2;
  format?: string;
  digital: boolean;
  /** V1: index of the output column; number of columns */
  outputIndex?: number;
  outputCount?: number;
  /** V2 */
  groupId?: string;
  output?: string;
  accumulated?: boolean;
  /** recording interval in seconds (best effort), used as the gap threshold */
  intervalSec: number;
}

const V1_FREQ_SEC: Record<number, number> = { 1: 600, 2: 60, 3: 300, 4: 600, 5: 1800, 6: 3600, 8: 300, 9: 600, 10: 1800, 11: 3600, 12: 900 };
const V2_MODE_SEC: Record<number, number> = { 1: 600, 7: 600, 8: 300, 9: 600, 10: 1800, 11: 3600, 12: 900 };

export function describeStatistics(c: LoxControl): SeriesDescriptor[] {
  const out: SeriesDescriptor[] = [];
  if (c.statisticV2?.groups?.length) {
    for (const g of c.statisticV2.groups) {
      for (const dp of g.dataPoints ?? []) {
        out.push({
          key: `${c.uuidAction}:v2:${g.id}:${dp.output}`,
          controlUuid: c.uuidAction, controlName: c.name, label: dp.title, version: 2,
          format: dp.format, digital: false, groupId: String(g.id), output: dp.output,
          accumulated: !!g.accumulated, intervalSec: (V2_MODE_SEC[g.mode] ?? 600) * 3,
        });
      }
    }
  } else if (c.statistic?.outputs?.length) {
    const n = c.statistic.outputs.length;
    for (const o of c.statistic.outputs) {
      out.push({
        key: `${c.uuidAction}:v1:${o.id}`,
        controlUuid: c.uuidAction, controlName: c.name, label: o.name, version: 1,
        format: o.format, digital: o.visuType === 1, outputIndex: o.id, outputCount: n,
        intervalSec: (V1_FREQ_SEC[c.statistic.frequency] ?? 600) * 3,
      });
    }
  }
  return out;
}

export function hasStatistics(c: LoxControl): boolean {
  return !!(c.statisticV2?.groups?.length || c.statistic?.outputs?.length);
}

// ---------------------------------------------------------------- client

export interface FileRequester { requestFile(command: string): Promise<Uint8Array> }

export type Resolution = 'all' | 'hour' | 'day' | 'month' | 'year';

export function pickResolution(spanSec: number): Resolution {
  if (spanSec <= 3 * 86400) return 'all';
  if (spanSec <= 40 * 86400) return 'hour';
  return 'day';
}

/** Downloads statistics one request at a time. */
export class MiniserverStatisticsClient {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private readonly io: FileRequester, private readonly tzOffsetMinutes?: number) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** V1: one file per month. */
  fetchV1Month(controlUuid: string, ym: string, outputCount: number): Promise<DecodedRecords> {
    return this.serial(async () => decodeV1(await this.io.requestFile(`binstatisticdata/${controlUuid}/${ym}`), outputCount, this.tzOffsetMinutes));
  }

  fetchV2(controlUuid: string, mode: 'raw' | 'diff', fromUnix: number, toUnix: number, res: Resolution, groupId: string, output?: string): Promise<DecodedRecords> {
    return this.serial(async () => {
      const cmd = `jdev/sps/getStatistic/${controlUuid}/${mode}/${fromUnix}/${toUnix}/${res}/${groupId}${output ? `/${output}` : ''}`;
      return decodeV2(await this.io.requestFile(cmd), 1);
    });
  }

  async fetchSamples(d: SeriesDescriptor, fromUnix: number, toUnix: number, res: Resolution = pickResolution(toUnix - fromUnix)): Promise<Sample[]> {
    if (d.version === 2) {
      const mode = d.accumulated ? 'diff' : 'raw';
      const r = await this.fetchV2(d.controlUuid, mode, fromUnix, toUnix, mode === 'diff' && res === 'all' ? 'hour' : res, d.groupId!, d.output);
      return toSamples(r, 0);
    }
    const months = monthsBetween(fromUnix, toUnix);
    const all: Sample[] = [];
    for (const ym of months) {
      const r = await this.fetchV1Month(d.controlUuid, ym, d.outputCount ?? 1);
      for (const s of toSamples(r, d.outputIndex ?? 0)) if (s.t >= fromUnix && s.t <= toUnix) all.push(s);
    }
    return all;
  }
}
