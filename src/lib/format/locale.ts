/**
 * One place for dates and times (P1-5, R3-11): `Intl` with the device locale, 24-hour clock, `dd.MM.` dates. A device in a 12-hour
 * locale (en-US ...) still gets de-CH formatting: this is an app for a Swiss house, and "12am 6pm 10/19/26" was the complaint.
 */
export const FALLBACK_LOCALE = 'de-CH';

function uses24h(locale: string): boolean {
  try {
    const hc = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hourCycle;
    return hc === 'h23' || hc === 'h24';
  } catch { return false; }
}

let cached: string | null = null;
/** the locale all formatting uses; `navigator.language` when it is a 24-hour locale, else de-CH */
export function appLocale(nav: Pick<Navigator, 'language' | 'languages'> | undefined = typeof navigator === 'undefined' ? undefined : navigator): string {
  if (cached && nav === (typeof navigator === 'undefined' ? undefined : navigator)) return cached;
  const cand = [...(nav?.languages ?? []), nav?.language].find((l): l is string => !!l && uses24h(l));
  const loc = cand ?? FALLBACK_LOCALE;
  if (nav === (typeof navigator === 'undefined' ? undefined : navigator)) cached = loc;
  return loc;
}

const fmts = new Map<string, Intl.DateTimeFormat>();
function dtf(locale: string, key: string, o: Intl.DateTimeFormatOptions, tz?: string): Intl.DateTimeFormat {
  const k = `${locale}|${key}|${tz ?? ''}`;
  let f = fmts.get(k);
  if (!f) { f = new Intl.DateTimeFormat(locale, { ...o, hourCycle: 'h23', timeZone: tz }); fmts.set(k, f); }
  return f;
}
const ms = (unix: number) => unix * 1000;

export interface FmtOpts { locale?: string; tz?: string }

/** "14:05" */
export const fmtTime = (unix: number, o: FmtOpts = {}): string => dtf(o.locale ?? appLocale(), 'time', { hour: '2-digit', minute: '2-digit' }, o.tz).format(ms(unix));
/** "19.10.2026" */
export const fmtDate = (unix: number, o: FmtOpts = {}): string => dtf(o.locale ?? appLocale(), 'date', { day: '2-digit', month: '2-digit', year: 'numeric' }, o.tz).format(ms(unix));
/** "19.10." */
export const fmtDayMonth = (unix: number, o: FmtOpts = {}): string => dtf(o.locale ?? appLocale(), 'dm', { day: '2-digit', month: '2-digit' }, o.tz).format(ms(unix)).replace(/\.?$/, '.');
/** "Mo 14:05" */
export const fmtWeekdayTime = (unix: number, o: FmtOpts = {}): string => `${fmtWeekday(unix, o)} ${fmtTime(unix, o)}`;
/** "Mo" */
export const fmtWeekday = (unix: number, o: FmtOpts = {}): string => dtf(o.locale ?? appLocale(), 'wd', { weekday: 'short' }, o.tz).format(ms(unix)).replace(/\.$/, '');
/** "Mo, 19.10. 14:05" (chart readouts) */
export const fmtDayTime = (unix: number, o: FmtOpts = {}): string => `${fmtWeekday(unix, o)}, ${fmtDayMonth(unix, o)} ${fmtTime(unix, o)}`;

/**
 * x axis labels of a time chart from the tick positions: the format follows the spacing (hours: "14:00", days: "19.10.",
 * months: "Okt 26"), and a day boundary between hour ticks is labelled with its date.
 */
export function axisTimeLabels(splits: number[], o: FmtOpts = {}): string[] {
  if (splits.length === 0) return [];
  const step = splits.length > 1 ? splits[1] - splits[0] : 3600;
  const loc = o.locale ?? appLocale();
  const day = 86400;
  return splits.map((t) => {
    if (step >= 27 * day) return dtf(loc, 'my', { month: 'short', year: '2-digit' }, o.tz).format(ms(t));
    if (step >= day - 1) return fmtDayMonth(t, o);
    const midnight = fmtTime(t, o) === '00:00';
    return midnight && step >= 3600 ? fmtDayMonth(t, o) : fmtTime(t, o);
  });
}
