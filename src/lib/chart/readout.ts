/**
 * Pure helpers for the numbers a chart card prints: ONE "now" (header and summary share it), words for digital values,
 * a time-weighted average and "on for 3 h 10 min". No DOM. (P0-2, P1-1)
 */
import { formatValue } from '@bramasole/core/loxone/format';
import type { Series } from '@bramasole/core/loxone/rollup';

export type Words = [on: string, off: string];

/** "On" / "Off", or "Armed" / "Disarmed" for the alarm: a digital value is never printed as 1 or 0 */
export const digitalWords = (label: string): Words => (/armed/i.test(label) ? ['Armed', 'Disarmed'] : ['On', 'Off']);

export interface ReadingFormat { format?: string; digital?: boolean; words?: Words }

export function formatReading(v: number, o: ReadingFormat): string {
  if (o.digital) return v >= 0.5 ? (o.words ?? ['On', 'Off'])[0] : (o.words ?? ['On', 'Off'])[1];
  return formatValue(v, o.format).text;
}

/** "40 s", "12 min", "3 h 05 min" */
export function fmtSpan(sec: number): string {
  if (sec < 90) return `${Math.max(1, Math.round(sec))} s`;
  const m = Math.round(sec / 60);
  return m < 120 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

export interface NowView {
  /** the text of the headline number ("21.4°", "On") */
  value: string;
  /** "now" only when the value is the live one; otherwise the clock time of the point it comes from */
  stamp: string;
  live: boolean;
  raw: number;
}

/**
 * The ONE "now" of a card. With a live value (connected, not a cached snapshot) it is that value and the stamp says "now";
 * without one it is the last point of the series with that point's own time (never "now", never the live value with a stale time).
 */
export function nowView(a: { series: Series; live?: number; isLive: boolean; format?: string; digital?: boolean; words?: Words; clock: (t: number) => string }): NowView | null {
  const f = (v: number) => formatReading(v, a);
  if (a.isLive && a.live !== undefined && Number.isFinite(a.live)) return { value: f(a.live), stamp: 'now', live: true, raw: a.live };
  for (let i = a.series.v.length - 1; i >= 0; i--) {
    const v = a.series.v[i];
    if (v !== null && Number.isFinite(v)) return { value: f(v), stamp: a.clock(a.series.t[i]), live: false, raw: v };
  }
  return null;
}

/**
 * Mean over TIME, not over samples: irregular local samples must not skew it. Analog series are integrated linearly between points,
 * step series (changes held until the next one) by holding. A null breaks the line. Bars and series with no usable span use the plain mean.
 */
export function timeWeightedMean(s: Series): number | undefined {
  const hold = !!(s.digital || s.step);
  let sum = 0, w = 0;
  if (!s.bars) {
    for (let i = 0; i + 1 < s.t.length; i++) {
      const a = s.v[i], b = s.v[i + 1];
      if (a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b)) continue;
      const dt = s.t[i + 1] - s.t[i];
      if (dt <= 0) continue;
      sum += (hold ? a : (a + b) / 2) * dt; w += dt;
    }
  }
  if (w > 0) return sum / w;
  const vals = s.v.filter((v): v is number => v !== null && Number.isFinite(v));
  return vals.length ? vals.reduce((x, y) => x + y, 0) / vals.length : undefined;
}

/** seconds a digital series was on, and the seconds it covers (value held until the next point, a gap breaks it) */
export function onTime(s: Series): { on: number; covered: number } {
  let on = 0, covered = 0;
  for (let i = 0; i + 1 < s.t.length; i++) {
    const a = s.v[i], b = s.v[i + 1];
    if (a === null || b === null) continue;
    const dt = s.t[i + 1] - s.t[i];
    if (dt <= 0) continue;
    covered += dt;
    if (a >= 0.5) on += dt;
  }
  return { on, covered };
}
