/**
 * Fits a room's name into its polygon (P1-3, R2-16). Chain: one line, two lines, rotated 90 degrees, the short name,
 * then none (the room keeps its aria-label and a tap shows a callout). Nothing is ever truncated with an ellipsis. Pure.
 */
import { type Pt, horizontalChord, poleOfInaccessibility, verticalChord } from './geometry';
import { hasShortName, shortRoomName } from './names';

export interface LabelFit {
  /** lines as drawn (1 or 2) */
  lines: string[];
  /** rotated 90 degrees (reads bottom to top) */
  rotated: boolean;
  /** the short name was used */
  short: boolean;
  /** anchor in model metres (pole of inaccessibility) */
  x: number;
  y: number;
}

export interface FitInput {
  name: string;
  polygon: Pt[];
  /** screen px per model metre */
  px: number;
  fontPx: number;
  measure(text: string): number;
  /** room to leave between text and walls, px */
  pad?: number;
}

/** the best split of a name into two lines (at a space, slash or hyphen), or null for a single word */
export function splitTwoLines(name: string, measure: (t: string) => number): [string, string] | null {
  const cuts: number[] = [];
  for (let i = 1; i < name.length - 1; i++) {
    const c = name[i];
    if (c === ' ') cuts.push(i);
    else if ((c === '/' || c === '-') && i + 1 < name.length) cuts.push(i + 1);
  }
  let best: [string, string] | null = null, bestW = Infinity;
  for (const i of cuts) {
    const a = name.slice(0, i).trim(), b = name.slice(i).trim();
    if (!a || !b) continue;
    const w = Math.max(measure(a), measure(b));
    if (w < bestW) { bestW = w; best = [a.replace(/\/$/, '/'), b]; }
  }
  return best;
}

export function fitLabel({ name, polygon, px, fontPx, measure, pad = 4 }: FitInput): LabelFit | null {
  const pole = poleOfInaccessibility(polygon, 0.05);
  const lh = fontPx * 1.2;
  const chordH = (hPx: number) => Math.min(...[-0.5, 0, 0.5].map((k) => horizontalChord(polygon, pole.x, pole.y + (k * hPx) / px))) * px;
  const chordV = (wPx: number) => Math.min(...[-0.5, 0, 0.5].map((k) => verticalChord(polygon, pole.x + (k * wPx) / px, pole.y))) * px;
  const at = (lines: string[], rotated: boolean, short: boolean): LabelFit => ({ lines, rotated, short, x: pole.x, y: pole.y });

  const tryName = (text: string, short: boolean): LabelFit | null => {
    const w1 = measure(text);
    if (w1 + 2 * pad <= chordH(lh)) return at([text], false, short);
    const two = splitTwoLines(text, measure);
    if (two) {
      const w2 = Math.max(measure(two[0]), measure(two[1]));
      if (w2 + 2 * pad <= chordH(2 * lh) && 2 * lh + 2 * pad <= chordV(w2)) return at(two, false, short);
    }
    // rotated: the text runs along the room's tall axis
    if (w1 + 2 * pad <= chordV(lh) && lh + 2 * pad <= chordH(w1)) return at([text], true, short);
    return null;
  };
  return tryName(name, false) ?? (hasShortName(name) ? tryName(shortRoomName(name), true) : null);
}
