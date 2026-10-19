import { LOX_EPOCH } from './auth';
import { type StateReader, isLightOn } from './controls';
import type { Sample } from './rollup';
import type { LoxControl } from './structure';
import { loxLocalToUnixCandidates, localMonthsBetween, localParts, unixToLoxLocalSeconds } from './tz';

export interface DecodedRecords { t: number[]; values: number[][] }

/** Zone used when none is given: the device's own (right while the phone is in the Miniserver's zone). */
const clientZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * V1 `binstatisticdata`: uint32 ts (seconds since 2009-01-01 on the *Miniserver's wall clock*) + N float64.
 * `tz` is an IANA zone (DST handled per record) or a fixed UTC offset in minutes (east positive). Without it
 * the client's own zone is used.
 */
export function v1LocalToUnix(ts: number, tz?: string | number): number {
  if (typeof tz === 'number') return ts + LOX_EPOCH - tz * 60;
  return loxLocalToUnixCandidates(ts, tz ?? clientZone())[0];
}

/**
 * Decodes V1 records. During the repeated hour of a DST fall-back the wall clock occurs twice; the
 * Miniserver writes records in time order, so a record whose wall time maps to an instant that is not
 * after the previous record is placed in the second occurrence.
 */
export function decodeV1(data: Uint8Array, nOutputs: number, tz?: string | number): DecodedRecords {
  const rec = 4 + 8 * nOutputs;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const t: number[] = [];
  const values: number[][] = Array.from({ length: nOutputs }, () => []);
  const zone = typeof tz === 'number' ? undefined : tz ?? clientZone();
  let prev = -Infinity;
  for (let o = 0; o + rec <= data.byteLength; o += rec) {
    const raw = v.getUint32(o, true);
    let u: number;
    if (zone === undefined) u = v1LocalToUnix(raw, tz);
    else {
      const c = loxLocalToUnixCandidates(raw, zone);
      u = c.find((x) => x > prev) ?? c[c.length - 1];
    }
    prev = u;
    t.push(u);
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

export function encodeV1(records: { t: number; values: number[] }[], n: number, tz: number | string): Uint8Array {
  const rec = 4 + 8 * n;
  const out = new Uint8Array(records.length * rec);
  const v = new DataView(out.buffer);
  records.forEach((r, i) => {
    const local = typeof tz === 'number' ? r.t + tz * 60 : unixToLoxLocalSeconds(r.t, tz);
    v.setUint32(i * rec, local - LOX_EPOCH, true);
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

/** "YYYYMM" strings (Miniserver-local months) covering [fromUnix, toUnix]. */
export function monthsBetween(fromUnix: number, toUnix: number, tz: string = clientZone()): string[] {
  return localMonthsBetween(fromUnix, toUnix, tz);
}

/** True when the Miniserver-local month `ym` has ended. */
export function monthKeyIsPast(ym: string, now: Date = new Date(), tz: string = clientZone()): boolean {
  const y = parseInt(ym.slice(0, 4), 10), m = parseInt(ym.slice(4), 10);
  const p = localParts(Math.floor(now.getTime() / 1000), tz);
  return y < p.year || (y === p.year && m < p.month);
}

// ---------------------------------------------------------------- descriptors

export type SeriesGroup = 'temperature' | 'humidity' | 'co2' | 'light' | 'energy' | 'activity';

export interface SeriesDescriptor {
  /** stable cache key */
  key: string;
  controlUuid: string;
  controlName: string;
  label: string;
  /** 1 / 2 = Miniserver statistics (V1 / V2); 0 = only collected on this device */
  version: 0 | 1 | 2;
  format?: string;
  /** a 0/1 lane (lights, windows, motion, alarm): drawn as steps */
  digital: boolean;
  /** V1: index of the output column; number of columns */
  outputIndex?: number;
  outputCount?: number;
  /** V2 */
  groupId?: string;
  output?: string;
  accumulated?: boolean;
  /**
   * Recording interval in seconds (best effort). Gap threshold = intervalSec x 3, but never below 6 h for
   * change-only series (the Miniserver writes nothing while a value is unchanged).
   */
  intervalSec: number;
  /** the Miniserver writes only on change (V1 frequency 1 and 8-12, V2 modes 1, 7 and 8-12) */
  changeOnly: boolean;
  /** draw with step-after (hold the last value): V1 frequency 1, V2 modes 1/7, digital lanes, target setpoints */
  stepAfter: boolean;
  /**
   * Series collected on this device only: the collector's heartbeat in seconds. The gap threshold is 3 x heartbeat,
   * so a period in which the app was closed is drawn as a gap instead of a held line (P0-5, R2-05).
   */
  heartbeatSec?: number;
  /** fixed Y range (0-100 % lanes); digital lanes are always 0..1 */
  fixedRange?: [number, number];
  /** this series is the setpoint of the same control's measured series (drawn dashed on that chart, never as a card of its own) */
  role?: 'target';
  /** name of the control state the collector samples locally and the live value comes from */
  localState?: string;
  /** value computed from several states instead of one number */
  derive?: 'lightOn';
  /** multiply the recorded value (positions are 0..1 on the wire, charted as %) */
  valueScale?: number;
  group?: SeriesGroup;
}

const V1_FREQ_SEC: Record<number, number> = { 1: 600, 2: 60, 3: 300, 4: 600, 5: 1800, 6: 3600, 8: 300, 9: 600, 10: 1800, 11: 3600, 12: 900 };
const V2_MODE_SEC: Record<number, number> = { 1: 600, 7: 600, 8: 300, 9: 600, 10: 1800, 11: 3600, 12: 900 };

/** Smallest gap (s) that is drawn as missing data on a change-only series. */
export const CHANGE_ONLY_GAP_SEC = 6 * 3600;

export const gapThresholdSec = (d: Pick<SeriesDescriptor, 'intervalSec' | 'changeOnly' | 'heartbeatSec'>): number =>
  d.heartbeatSec ? d.heartbeatSec * 3 : d.changeOnly ? Math.max(d.intervalSec, CHANGE_ONLY_GAP_SEC) : d.intervalSec;

/** Heartbeat of the local collector (s): analog values every 5 min, step series (lanes, setpoints) every 30 min. */
export const LOCAL_ANALOG_HEARTBEAT_SEC = 300;
export const LOCAL_STEP_HEARTBEAT_SEC = 1800;

export interface ReferenceBand { from: number; to: number | null; tone: 'ok' | 'warn' | 'alert'; label: string }

/** Health reference bands drawn behind a chart: CO2 above 1000 / 1400 ppm, comfortable humidity 40-60 %. */
export function referenceBands(d: Pick<SeriesDescriptor, 'group' | 'format' | 'label'>): ReferenceBand[] {
  if (d.group === 'co2') return [{ from: 1000, to: 1400, tone: 'warn', label: 'Ventilate' }, { from: 1400, to: null, tone: 'alert', label: 'Poor air' }];
  if (d.group === 'humidity' && /%/.test(d.format ?? '') && !/pos|offen|open|closed/i.test(d.label)) return [{ from: 40, to: 60, tone: 'ok', label: '40–60 % comfortable' }];
  return [];
}

const v1ChangeOnly = (f: number) => f === 1 || f >= 8;
const v2ChangeOnly = (m: number) => m === 1 || m === 7 || m >= 8;

function sensorGroup(c: LoxControl): SeriesGroup | undefined {
  const f = c.details?.format ?? '';
  const n = c.name.toLowerCase();
  if (/°/.test(f) || /temp/.test(n)) return 'temperature';
  if (/ppm/i.test(f) || /co2|co₂/.test(n)) return 'co2';
  if (/lx/i.test(f) || /helligkeit|lux/.test(n)) return 'light';
  if (/%/.test(f)) return 'humidity';
  return undefined;
}

/** Series the Miniserver itself records (statistic V1 / statisticV2). */
export function describeStatistics(c: LoxControl): SeriesDescriptor[] {
  const out: SeriesDescriptor[] = [];
  if (c.statisticV2?.groups?.length) {
    for (const g of c.statisticV2.groups) {
      for (const dp of g.dataPoints ?? []) {
        const hasState = !g.accumulated && !!c.states && dp.output in c.states;
        out.push({
          key: `${c.uuidAction}:v2:${g.id}:${dp.output}`,
          controlUuid: c.uuidAction, controlName: c.name, label: dp.title, version: 2,
          format: dp.format, digital: false, groupId: String(g.id), output: dp.output,
          accumulated: !!g.accumulated, intervalSec: (V2_MODE_SEC[g.mode] ?? 600) * 3,
          changeOnly: v2ChangeOnly(g.mode), stepAfter: g.mode === 1 || g.mode === 7,
          localState: hasState ? dp.output : undefined, group: c.type === 'Meter' ? 'energy' : sensorGroup(c),
        });
      }
    }
  } else if (c.statistic?.outputs?.length) {
    const n = c.statistic.outputs.length;
    const f = c.statistic.frequency;
    for (const o of c.statistic.outputs) {
      const digital = o.visuType === 1;
      out.push({
        key: `${c.uuidAction}:v1:${o.id}`,
        controlUuid: c.uuidAction, controlName: c.name, label: o.name, version: 1,
        format: o.format, digital, outputIndex: o.id, outputCount: n,
        intervalSec: (V1_FREQ_SEC[f] ?? 600) * 3,
        changeOnly: v1ChangeOnly(f), stepAfter: f === 1 || digital,
        localState: c.type === 'InfoOnlyAnalog' && o.id === 0 ? 'value' : undefined,
        group: c.type === 'Meter' ? 'energy' : digital ? 'activity' : sensorGroup(c),
      });
    }
  }
  return out;
}

export function hasStatistics(c: LoxControl): boolean {
  return !!(c.statisticV2?.groups?.length || c.statistic?.outputs?.length);
}

/**
 * Series collected on this device for every state worth charting (P0-8): the Miniserver only logs what
 * was enabled in Loxone Config, so room controllers (actual, target, humidity, CO2), window contacts,
 * lights, blinds, gates, motion and the alarm would otherwise have no history at all.
 * States already covered by a Miniserver series are skipped (that series is also sampled locally).
 */
export function describeLocalSeries(c: LoxControl, covered: ReadonlySet<string> = new Set()): SeriesDescriptor[] {
  const has = (state: string) => !!c.states && state in c.states && !covered.has(state);
  const out: SeriesDescriptor[] = [];
  const add = (state: string, label: string, o: Partial<SeriesDescriptor> & Pick<SeriesDescriptor, 'group'>) => {
    if (!has(state)) return;
    const stepLike = !!(o.digital || o.stepAfter);
    out.push({
      controlUuid: c.uuidAction, controlName: c.name, version: 0, key: `${c.uuidAction}:local:${state}`, label, digital: false, stepAfter: false, localState: state,
      // analog values are sampled regularly (not change-only): a gap is 3 x heartbeat. Step series hold their value, but only for 3 x their heartbeat.
      changeOnly: stepLike, heartbeatSec: stepLike ? LOCAL_STEP_HEARTBEAT_SEC : LOCAL_ANALOG_HEARTBEAT_SEC,
      intervalSec: (stepLike ? LOCAL_STEP_HEARTBEAT_SEC : LOCAL_ANALOG_HEARTBEAT_SEC) * 3, ...o,
    });
  };
  const tf = c.details?.format ?? '%.1f°';
  const pct: Partial<SeriesDescriptor> & Pick<SeriesDescriptor, 'group'> = { format: '%.0f%%', valueScale: 100, group: 'activity', stepAfter: true, fixedRange: [0, 100] };
  switch (c.type) {
    case 'InfoOnlyAnalog': add('value', c.name, { format: c.details?.format, group: sensorGroup(c) ?? 'activity' }); break;
    case 'IRoomControllerV2':
      add('tempActual', 'Temperature', { format: tf, group: 'temperature' });
      add('tempTarget', 'Target', { format: tf, group: 'temperature', stepAfter: true, role: 'target' });
      add('humidityActual', 'Humidity', { format: '%.0f%%', group: 'humidity' });
      add('co2', 'CO₂', { format: '%.0f ppm', group: 'co2' });
      break;
    case 'Meter': add('actual', 'Power', { format: c.details?.actualFormat ?? '%.2f kW', group: 'energy' }); break;
    case 'InfoOnlyDigital': add('active', 'Active', { digital: true, stepAfter: true, group: 'activity', format: '%d' }); break;
    case 'Window': add('position', 'Open', pct); break;
    case 'Jalousie': add('position', 'Closed', pct); break;
    case 'Gate': add('position', 'Open', pct); break;
    case 'Dimmer': add('position', 'Level', { ...pct, valueScale: undefined }); break;
    case 'Switch': case 'TimedSwitch': case 'LightController': add('active', 'On', { digital: true, stepAfter: true, group: 'activity', format: '%d' }); break;
    case 'Alarm': add('armed', 'Armed', { digital: true, stepAfter: true, group: 'activity', format: '%d' }); break;
    case 'LightControllerV2': add('activeMoods', 'On', { digital: true, stepAfter: true, derive: 'lightOn', group: 'activity', format: '%d' }); break;
    default: break;
  }
  return out;
}

/** Every chartable series of a control: Miniserver statistics plus device-collected ones. */
export function describeSeries(c: LoxControl): SeriesDescriptor[] {
  const ms = describeStatistics(c);
  const covered = new Set(ms.map((d) => d.localState).filter(Boolean) as string[]);
  return [...ms, ...describeLocalSeries(c, covered)];
}

/** Current value of a series' state (the number the collector records and the "now" point of the chart). */
export function localValue(c: LoxControl, d: SeriesDescriptor, r: StateReader): number | undefined {
  if (!d.localState) return undefined;
  if (d.derive === 'lightOn') return isLightOn(c, r) ? 1 : 0;
  const v = r.num(c, d.localState);
  return v === undefined || !Number.isFinite(v) ? undefined : v * (d.valueScale ?? 1);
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
  /** `tz`: the Miniserver's IANA zone (or a fixed offset in minutes) used to decode V1 wall-clock stamps and to name months */
  constructor(private readonly io: FileRequester, readonly tz?: string | number) {}

  private get zone(): string { return typeof this.tz === 'string' ? this.tz : clientZone(); }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** V1: one file per month. */
  fetchV1Month(controlUuid: string, ym: string, outputCount: number): Promise<DecodedRecords> {
    return this.serial(async () => decodeV1(await this.io.requestFile(`binstatisticdata/${controlUuid}/${ym}`), outputCount, this.tz));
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
    if (d.version === 0) return [];
    const all: Sample[] = [];
    for (const ym of monthsBetween(fromUnix, toUnix, this.zone)) {
      const r = await this.fetchV1Month(d.controlUuid, ym, d.outputCount ?? 1);
      for (const s of toSamples(r, d.outputIndex ?? 0)) if (s.t >= fromUnix && s.t <= toUnix) all.push(s);
    }
    return all;
  }
}

/** Series of ONE control as chart cards: a setpoint (`role: 'target'`) is not a card of its own but the dashed overlay of the measurement in the same group. */
export function withTargets(descs: SeriesDescriptor[]): { desc: SeriesDescriptor; target?: SeriesDescriptor }[] {
  const targets = descs.filter((d) => d.role === 'target');
  const out = descs.filter((d) => d.role !== 'target').map((desc) => ({ desc, target: targets.find((t) => t.controlUuid === desc.controlUuid && t.group === desc.group && desc.localState !== undefined) }));
  // a setpoint without a measurement (no match above) stays a card
  const used = new Set(out.map((o) => o.target?.key));
  return [...out, ...targets.filter((t) => !used.has(t.key)).map((desc) => ({ desc }))];
}
