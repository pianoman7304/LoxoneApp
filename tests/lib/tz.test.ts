import { describe, expect, it } from 'vitest';
import { LOX_EPOCH } from '@bramasole/core/loxone/auth';
import { addLocalDays, loxLocalToUnix, loxLocalToUnixCandidates, localMonthsBetween, startOfLocalDay, startOfLocalMonth, startOfLocalYear, tzOffsetSec, unixToLoxLocal, wallToUnixAll } from '@bramasole/core/loxone/tz';

const ZRH = 'Europe/Zurich';
const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi) / 1000;
const naive = utc; // wall clock encoded as UTC

describe('time zone helpers (Europe/Zurich, DST 2026: 29 Mar 02:00->03:00, 25 Oct 03:00->02:00)', () => {
  it('knows the offset in winter and summer', () => {
    expect(tzOffsetSec(utc(2026, 1, 15, 12), ZRH)).toBe(3600);
    expect(tzOffsetSec(utc(2026, 7, 15, 12), ZRH)).toBe(7200);
  });
  it('local midnight is 22:00 UTC in summer and 23:00 UTC in winter', () => {
    expect(startOfLocalDay(utc(2026, 7, 15, 12), ZRH)).toBe(utc(2026, 7, 14, 22));
    expect(startOfLocalDay(utc(2026, 1, 15, 12), ZRH)).toBe(utc(2026, 1, 14, 23));
    // 00:30 local on 15 July is still the 15th, although it is the 14th in UTC
    expect(startOfLocalDay(utc(2026, 7, 14, 22, 30), ZRH)).toBe(utc(2026, 7, 14, 22));
  });
  it('days around the DST changes are 23 h and 25 h long', () => {
    const spring = startOfLocalDay(utc(2026, 3, 29, 12), ZRH);
    expect(addLocalDays(spring, 1, ZRH) - spring).toBe(23 * 3600);
    const autumn = startOfLocalDay(utc(2026, 10, 25, 12), ZRH);
    expect(addLocalDays(autumn, 1, ZRH) - autumn).toBe(25 * 3600);
    const normal = startOfLocalDay(utc(2026, 5, 5, 12), ZRH);
    expect(addLocalDays(normal, 1, ZRH) - normal).toBe(24 * 3600);
  });
  it('month and year starts are local', () => {
    expect(startOfLocalMonth(utc(2026, 7, 15), ZRH)).toBe(utc(2026, 6, 30, 22));
    expect(startOfLocalMonth(utc(2026, 7, 15), ZRH, 1)).toBe(utc(2026, 7, 31, 22));
    expect(startOfLocalYear(utc(2026, 7, 15), ZRH)).toBe(utc(2025, 12, 31, 23));
  });
  it('resolves ambiguous and non-existent wall-clock times', () => {
    const repeated = wallToUnixAll(naive(2026, 10, 25, 2, 30), ZRH);
    expect(repeated).toHaveLength(2);
    expect(repeated[1] - repeated[0]).toBe(3600);
    expect(wallToUnixAll(naive(2026, 3, 29, 2, 30), ZRH)).toHaveLength(1); // the gap
    expect(wallToUnixAll(naive(2026, 7, 1, 12), ZRH)).toEqual([utc(2026, 7, 1, 10)]);
  });
  it('converts Miniserver wall-clock seconds since 2009 both ways', () => {
    const t = utc(2026, 7, 1, 10); // 12:00 local
    const lox = unixToLoxLocal(t, ZRH);
    expect(lox + LOX_EPOCH).toBe(utc(2026, 7, 1, 12));
    expect(loxLocalToUnix(lox, ZRH)).toBe(t);
    expect(loxLocalToUnixCandidates(lox, ZRH)).toEqual([t]);
  });
  it('lists local months', () => {
    expect(localMonthsBetween(utc(2026, 6, 30, 23), utc(2026, 7, 1, 1), ZRH)).toEqual(['202607']); // already July locally
    expect(localMonthsBetween(utc(2026, 11, 20), utc(2027, 2, 3), ZRH)).toEqual(['202611', '202612', '202701', '202702']);
  });
});
