/** Text measurement for fitting labels (P1-3). A canvas measures the real font; without a DOM a per-character estimate is used. */
let ctx: CanvasRenderingContext2D | null | undefined;
const cache = new Map<string, number>();

function context(): CanvasRenderingContext2D | null {
  if (ctx !== undefined) return ctx;
  try { ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d'); } catch { ctx = null; }
  return ctx;
}

/** Width in px of `text` set in `font` (a CSS font shorthand, e.g. `600 12px system-ui`), cached per string. */
export function measureText(text: string, font: string): number {
  const key = `${font}|${text}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const c = context();
  let w: number;
  if (c) { c.font = font; w = c.measureText(text).width; } else { const px = parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? '12'); w = text.length * px * 0.56; }
  cache.set(key, w);
  return w;
}

export type Measure = (text: string) => number;
