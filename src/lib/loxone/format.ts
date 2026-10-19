/** printf-style formatting for Loxone `details.format` strings (e.g. "%.1f°", "%d%%", "%.0f ppm"). */
export interface Formatted { text: string; value: number | null; unit: string; digits: number }

const SPEC = /%([-+ 0#]*)(\d+)?(?:\.(\d+))?([dfisgeEouxXc])?/;

function pad(s: string, width: number, left: boolean, zero: boolean): string {
  if (s.length >= width) return s;
  if (left) return s + ' '.repeat(width - s.length);
  if (zero) {
    const neg = s.startsWith('-') || s.startsWith('+');
    return (neg ? s[0] : '') + '0'.repeat(width - s.length) + (neg ? s.slice(1) : s);
  }
  return ' '.repeat(width - s.length) + s;
}

/** Number of decimals requested by a format (used for chart axes). */
export function formatDigits(format?: string): number {
  if (!format) return 1;
  const m = SPEC.exec(format.replace(/%%/g, ''));
  if (m && m[3] !== undefined) return parseInt(m[3], 10);
  const v = /<v\.(\d+)>/.exec(format);
  if (v) return parseInt(v[1], 10);
  return m && (m[4] === 'd' || m[4] === 'i') ? 0 : 1;
}

export function formatValue(value: number | string | null | undefined, format?: string): Formatted {
  if (value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value))) {
    return { text: '–', value: null, unit: unitOf(format), digits: formatDigits(format) };
  }
  const num = typeof value === 'number' ? value : Number(value);
  const isNum = typeof value === 'number' || (value !== '' && Number.isFinite(num));
  const digits = formatDigits(format);
  if (!format) {
    const text = isNum ? trimFloat(num, digits) : String(value);
    return { text, value: isNum ? num : null, unit: '', digits };
  }
  // Loxone's own placeholder syntax: <v>, <v.1>
  if (/<v(\.\d+)?>/.test(format)) {
    const text = format.replace(/<v(?:\.(\d+))?>/g, (_m, d) => (isNum ? num.toFixed(d ? parseInt(d, 10) : 0) : String(value)));
    return { text, value: isNum ? num : null, unit: unitOf(format), digits };
  }
  let used = false;
  const text = format.replace(/%%|%([-+ 0#]*)(\d+)?(?:\.(\d+))?([dfisgeEouxXc])?/g, (m, flags = '', width, prec, conv) => {
    if (m === '%%') return '%';
    if (used) return m;
    used = true;
    const c = conv ?? 'f';
    let s: string;
    if (c === 's') s = String(value);
    else if (!isNum) s = String(value);
    else if (c === 'd' || c === 'i' || c === 'u') s = String(Math.round(num));
    else if (c === 'e' || c === 'E') s = num.toExponential(prec !== undefined ? parseInt(prec, 10) : 6);
    else if (c === 'g') s = String(Number(num.toPrecision(prec !== undefined ? Math.max(1, parseInt(prec, 10)) : 6)));
    else if (c === 'x') s = Math.round(num).toString(16);
    else if (c === 'X') s = Math.round(num).toString(16).toUpperCase();
    else s = num.toFixed(prec !== undefined ? parseInt(prec, 10) : 6);
    if (isNum && flags.includes('+') && num >= 0) s = '+' + s;
    return pad(s, width ? parseInt(width, 10) : 0, flags.includes('-'), flags.includes('0'));
  });
  return { text, value: isNum ? num : null, unit: unitOf(format), digits };
}

function trimFloat(n: number, digits: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(digits);
}

/** The literal suffix after the number spec, e.g. "°C", "%", "ppm", "kWh". */
export function unitOf(format?: string): string {
  if (!format) return '';
  const f = format.replace(/<v(\.\d+)?>/g, '%f').replace(/%%/g, '\u0000');
  const m = SPEC.exec(f);
  if (!m) return '';
  const after = f.slice((m.index ?? 0) + m[0].length).replace(/\u0000/g, '%').trim();
  return after;
}
