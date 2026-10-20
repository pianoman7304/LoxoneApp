import { describe, expect, it } from 'vitest';
import { appLocale, axisTimeLabels, fmtDate, fmtDayMonth, fmtDayTime, fmtTime, fmtWeekdayTime } from '../../src/lib/format/locale';

const TZ = 'Europe/Zurich';
const t = Date.UTC(2026, 9, 19, 21, 5) / 1000; // Mon 19 Oct 2026, 23:05 in Zurich (CEST)

describe('locale formatting (P1-5)', () => {
  it('24-hour times and dd.MM. dates, never 12 am/pm or 10/19/26', () => {
    const o = { locale: 'de-CH', tz: TZ };
    expect(fmtTime(t, o)).toBe('23:05');
    expect(fmtDate(t, o)).toBe('19.10.2026');
    expect(fmtDayMonth(t, o)).toBe('19.10.');
    expect(fmtWeekdayTime(t, o)).toBe('Mo 23:05');
    expect(fmtDayTime(t, o)).toBe('Mo, 19.10. 23:05');
    // an en-US locale handed in explicitly still never produces am/pm (hourCycle h23)
    expect(fmtTime(t, { locale: 'en-US', tz: TZ })).toBe('23:05');
    expect(fmtTime(Date.UTC(2026, 9, 19, 22, 0) / 1000, { locale: 'en-US', tz: TZ })).toBe('00:00');
  });
  it('a 12-hour device locale falls back to de-CH; a 24-hour one is used', () => {
    expect(appLocale({ language: 'en-US', languages: ['en-US'] })).toBe('de-CH');
    expect(appLocale({ language: 'fr-CH', languages: ['fr-CH', 'en-US'] })).toBe('fr-CH');
    expect(appLocale({ language: 'en-GB', languages: ['en-GB'] })).toBe('en-GB');
    expect(appLocale({ language: '', languages: [] })).toBe('de-CH');
  });
  it('axis labels follow the tick spacing', () => {
    const o = { locale: 'de-CH', tz: TZ };
    const h = (hr: number) => Date.UTC(2026, 9, 19, hr - 2, 0) / 1000; // Zurich hour `hr`
    expect(axisTimeLabels([h(6), h(12), h(18), h(24)], o)).toEqual(['06:00', '12:00', '18:00', '20.10.']);
    const d = (day: number) => Date.UTC(2026, 9, day, 0, 0) / 1000 - 7200;
    expect(axisTimeLabels([d(19), d(20), d(21)], o)).toEqual(['19.10.', '20.10.', '21.10.']);
    const m = (mo: number) => Date.UTC(2026, mo, 1) / 1000 - 3600;
    expect(axisTimeLabels([m(7), m(8), m(9)], o).every((s) => /\d\d$/.test(s))).toBe(true);
    expect(axisTimeLabels([], o)).toEqual([]);
    for (const s of axisTimeLabels([h(6), h(12)], o)) expect(s).not.toMatch(/am|pm/i);
  });
});
