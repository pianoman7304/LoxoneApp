/**
 * Time-zone helpers built on Intl (no dependencies, DST-correct). All "unix" values are seconds since
 * 1970 UTC. Used for the Miniserver's local clock: V1 statistics are stamped with local wall-clock
 * seconds since 2009-01-01, and V2 daily/monthly boundaries must be local midnights.
 */
import { LOX_EPOCH } from './auth';

export const DEFAULT_MINISERVER_TZ = 'Europe/Zurich';

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    fmtCache.set(tz, f);
  }
  return f;
}

export function isValidTimeZone(tz: string): boolean {
  try { fmt(tz); return true; } catch { return false; }
}

export interface LocalParts { year: number; month: number; day: number; hour: number; minute: number; second: number }

/** Wall-clock fields of `unix` in `tz` (month is 1-12). */
export function localParts(unix: number, tz: string): LocalParts {
  const p: Record<string, number> = {};
  for (const x of fmt(tz).formatToParts(new Date(unix * 1000))) if (x.type !== 'literal') p[x.type] = parseInt(x.value, 10);
  return { year: p.year, month: p.month, day: p.day, hour: p.hour === 24 ? 0 : p.hour, minute: p.minute, second: p.second };
}

/** Offset of `tz` from UTC at `unix`, in seconds (east positive). */
export function tzOffsetSec(unix: number, tz: string): number {
  const p = localParts(unix, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000 - Math.floor(unix);
}

/** "Naive" seconds: the wall clock encoded as if it were UTC. */
const naive = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => Date.UTC(y, mo - 1, d, h, mi, s) / 1000;

/**
 * Real unix time of a wall-clock time in `tz`. Ambiguous times (DST fall-back) resolve to the first
 * occurrence; non-existent times (spring-forward gap) resolve to just after the gap.
 */
export function wallToUnix(naiveSec: number, tz: string): number {
  return wallToUnixAll(naiveSec, tz)[0];
}

/** Local midnight (start of the local day) containing `unix`. */
export function startOfLocalDay(unix: number, tz: string): number {
  const p = localParts(unix, tz);
  return wallToUnix(naive(p.year, p.month, p.day), tz);
}

/** Local midnight `n` days after the local day containing `unix` (n may be negative). */
export function addLocalDays(unix: number, n: number, tz: string): number {
  const p = localParts(unix, tz);
  return wallToUnix(naive(p.year, p.month, p.day + n), tz);
}

export function startOfLocalMonth(unix: number, tz: string, addMonths = 0): number {
  const p = localParts(unix, tz);
  return wallToUnix(naive(p.year, p.month + addMonths, 1), tz);
}

export function startOfLocalYear(unix: number, tz: string, addYears = 0): number {
  const p = localParts(unix, tz);
  return wallToUnix(naive(p.year + addYears, 1, 1), tz);
}

/** Every real instant (ascending) whose wall clock in `tz` equals `naiveSec`: two in the repeated DST hour, one normally, one for a gap. */
export function wallToUnixAll(naiveSec: number, tz: string): number[] {
  const offs = new Set([tzOffsetSec(naiveSec - 86400, tz), tzOffsetSec(naiveSec + 86400, tz)]);
  const valid: number[] = [];
  for (const o of offs) { const c = naiveSec - o; if (tzOffsetSec(c, tz) === o) valid.push(c); }
  if (valid.length) return valid.sort((a, b) => a - b);
  return [naiveSec - tzOffsetSec(naiveSec - 86400, tz)];
}

/** V1 statistics timestamp (seconds since 2009 on the Miniserver's wall clock) to real unix time (first occurrence). */
export function loxLocalToUnix(ts: number, tz: string): number {
  return wallToUnix(ts + LOX_EPOCH, tz);
}

export function loxLocalToUnixCandidates(ts: number, tz: string): number[] {
  return wallToUnixAll(ts + LOX_EPOCH, tz);
}

/** Wall-clock seconds since 2009 for a real unix time (what the Miniserver writes into V1 records / "until" values). */
export function unixToLoxLocalSeconds(unix: number, tz: string): number {
  return Math.floor(unix) + tzOffsetSec(unix, tz);
}

/** Real unix time to seconds since 2009 on the Miniserver's wall clock (for "until" values). */
export function unixToLoxLocal(unix: number, tz: string): number {
  return unixToLoxLocalSeconds(unix, tz) - LOX_EPOCH;
}

/** "YYYYMM" strings of the local months touched by [from, to]. */
export function localMonthsBetween(from: number, to: number, tz: string): string[] {
  const a = localParts(from, tz), b = localParts(to, tz);
  const out: string[] = [];
  let y = a.year, m = a.month;
  while (y < b.year || (y === b.year && m <= b.month)) {
    out.push(`${y}${String(m).padStart(2, '0')}`);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}
