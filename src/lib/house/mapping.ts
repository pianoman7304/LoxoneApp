/**
 * Pure fuzzy matcher: model rooms (rooms.json) <-> Loxone rooms (LoxAPP3.json). Framework-free.
 * Spec: review/2026-10-19-review-01.md section 4.6.
 */
import type { Level, ModelRoom } from './rooms';

export interface Normalised { text: string; level?: Level }

const LEVEL_TOKEN: Record<string, Level> = { eg: 'EG', og: 'OG', ug: 'UG', dg: 'OG' };

/** lower-case, umlauts to ae/oe/ue/ss, diacritics stripped, `& / - _` to space, level prefix/suffix split off as a hint */
export function normalise(s: string): Normalised {
  let t = s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
  t = t.normalize('NFD').replace(/[̀-ͯ]/g, '');
  t = t.replace(/[&/\-_.,:()]/g, ' ').replace(/\s+/g, ' ').trim();
  let level: Level | undefined;
  const toks = t.split(' ').filter(Boolean);
  if (toks.length > 1 && LEVEL_TOKEN[toks[0]]) { level = LEVEL_TOKEN[toks[0]]; toks.shift(); }
  else if (toks.length > 1 && LEVEL_TOKEN[toks[toks.length - 1]]) { level = LEVEL_TOKEN[toks[toks.length - 1]]; toks.pop(); }
  return { text: toks.join(' '), level };
}

// ------------------------------------------------------------------ string similarity

export function jaro(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am = new Array<boolean>(a.length).fill(false), bm = new Array<boolean>(b.length).fill(false);
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - range); j < Math.min(b.length, i + range + 1); j++) {
      if (bm[j] || a[i] !== b[j]) continue;
      am[i] = bm[j] = true; m++; break;
    }
  }
  if (!m) return 0;
  let t = 0, k = 0;
  for (let i = 0; i < a.length; i++) { if (!am[i]) continue; while (!bm[k]) k++; if (a[i] !== b[k]) t++; k++; }
  return (m / a.length + m / b.length + (m - t / 2) / m) / 3;
}

export function jaroWinkler(a: string, b: string): number {
  const j = jaro(a, b);
  let l = 0;
  while (l < 4 && l < a.length && l < b.length && a[l] === b[l]) l++;
  return j + l * 0.1 * (1 - j);
}

const trigrams = (s: string) => { const p = `  ${s} `; const out = new Map<string, number>(); for (let i = 0; i + 3 <= p.length; i++) { const g = p.slice(i, i + 3); out.set(g, (out.get(g) ?? 0) + 1); } return out; };

/** Sorensen-Dice coefficient over character trigrams */
export function diceTrigram(a: string, b: string): number {
  if (a === b) return 1;
  const x = trigrams(a), y = trigrams(b);
  let inter = 0, nx = 0, ny = 0;
  for (const [g, c] of x) { nx += c; inter += Math.min(c, y.get(g) ?? 0); }
  for (const c of y.values()) ny += c;
  return nx + ny === 0 ? 0 : (2 * inter) / (nx + ny);
}

// ------------------------------------------------------------------ synonyms

/** Equivalence pairs on normalised text; `w` is the score granted on a hit. */
const SYNONYMS: { a: string; b: string; w: number }[] = [
  { a: 'wohnzimmer', b: 'wohnen', w: 0.95 }, { a: 'esszimmer', b: 'essen', w: 0.95 }, { a: 'schlafzimmer', b: 'eltern', w: 0.95 },
  { a: 'bad', b: 'bad wc', w: 0.95 }, { a: 'dusche', b: 'du wc', w: 0.95 }, { a: 'buero', b: 'office', w: 0.95 }, { a: 'keller', b: 'velo keller', w: 0.95 },
  { a: 'waschkueche', b: 'waschen', w: 0.95 }, { a: 'treppe', b: 'treppenhaus', w: 0.95 }, { a: 'entree', b: 'eingang', w: 0.95 },
  { a: 'garage', b: 'bestehende garage', w: 0.7 }, { a: 'glas schieberanlage', b: 'wintergarten', w: 0.95 },
];

/** Variants of `t` reachable through the synonym table (whole-string and whole-word), with the weight of the best path. */
function variants(t: string): Map<string, number> {
  const out = new Map<string, number>([[t, 1]]);
  const num = /^(kinderzimmer|zimmer) (\d+)$/.exec(t);
  if (num) { out.set(`zimmer ${num[2]}`, 0.95); out.set(`kinderzimmer ${num[2]}`, 0.95); }
  const padded = ` ${t} `;
  for (const { a, b, w } of SYNONYMS) {
    for (const [from, to] of [[a, b], [b, a]] as const) {
      if (t === from) out.set(to, Math.max(out.get(to) ?? 0, w));
      else if (padded.includes(` ${from} `)) { const r = padded.replace(` ${from} `, ` ${to} `).trim(); if (!out.has(r)) out.set(r, w); }
    }
  }
  return out;
}

export function synonymScore(a: string, b: string): number {
  const va = variants(a), vb = variants(b);
  let best = 0;
  for (const [x, wx] of va) for (const [y, wy] of vb) if (x === y && (x !== a || y !== b)) best = Math.max(best, Math.min(wx, wy));
  return best;
}

// ------------------------------------------------------------------ scoring

const digits = (s: string) => (s.match(/\d+/g) ?? []).join(',');

export function scorePair(model: { name: string; level: Level }, lox: string): number {
  const m = normalise(model.name), l = normalise(lox);
  if (!m.text || !l.text) return 0;
  const dice = diceTrigram(m.text, l.text);
  const jw = jaroWinkler(m.text, l.text);
  // Jaro-Winkler alone is too generous on short, unrelated words ("geraete" vs "terrasse" = 0.69): damp it
  // unless the strings are nearly identical, and let the trigram overlap carry the rest.
  const jwDamped = jw >= 0.93 ? jw : jw * (0.5 + 0.5 * dice);
  let s = Math.max(jwDamped, dice, synonymScore(m.text, l.text));
  const dm = digits(m.text), dl = digits(l.text);
  if (dm && dl && dm !== dl) s *= 0.3;
  if (l.level) s += l.level === model.level ? 0.05 : -0.25;
  if (m.level) s += m.level === l.level ? 0.05 : l.level ? -0.25 : 0;
  return Math.max(0, Math.min(1, s));
}

export const AUTO_THRESHOLD = 0.85;
export const SUGGEST_THRESHOLD = 0.6;

export type MappingStatus = 'auto' | 'suggested' | 'manual' | 'none' | 'excluded';
export interface LoxRoomRef { uuid: string; name: string }
export interface MappingEntry { modelId: string; lox: LoxRoomRef | null; score: number; status: MappingStatus }

/** Persisted manual choices: modelRoomId -> Loxone room (uuid + name), or null = explicitly "not a Loxone room". */
export type PersistedMap = Record<string, LoxRoomRef | null>;

/**
 * Greedy one-to-one assignment on the sorted score matrix. Persisted entries win and are reported as
 * `manual` / `excluded`; their Loxone rooms are not offered to other model rooms (many model rooms to one
 * Loxone room is possible only through the persisted map, i.e. the manual screen). The persisted entry is
 * re-bound by uuid first, then by exact name (stable-name binding survives a Config re-import).
 */
export function computeMapping(model: ModelRoom[], lox: LoxRoomRef[], persisted: PersistedMap = {}): MappingEntry[] {
  const out = new Map<string, MappingEntry>();
  const usedLox = new Set<string>();
  const byUuid = new Map(lox.map((r) => [r.uuid, r]));
  const byName = new Map(lox.map((r) => [r.name, r]));
  for (const m of model) {
    if (!(m.id in persisted)) continue;
    const p = persisted[m.id];
    if (p === null) { out.set(m.id, { modelId: m.id, lox: null, score: 0, status: 'excluded' }); continue; }
    const found = byUuid.get(p.uuid) ?? byName.get(p.name);
    if (!found) continue; // the Loxone room vanished: fall back to automatic matching
    out.set(m.id, { modelId: m.id, lox: found, score: 1, status: 'manual' });
    usedLox.add(found.uuid);
  }
  const pairs: { m: ModelRoom; l: LoxRoomRef; s: number }[] = [];
  for (const m of model) {
    if (out.has(m.id)) continue;
    for (const l of lox) if (!usedLox.has(l.uuid)) { const s = scorePair({ name: m.displayName, level: m.level }, l.name); if (s >= SUGGEST_THRESHOLD) pairs.push({ m, l, s }); }
  }
  pairs.sort((a, b) => b.s - a.s || a.m.id.localeCompare(b.m.id) || a.l.name.localeCompare(b.l.name));
  const usedModel = new Set<string>();
  for (const { m, l, s } of pairs) {
    if (usedModel.has(m.id) || usedLox.has(l.uuid)) continue;
    usedModel.add(m.id); usedLox.add(l.uuid);
    out.set(m.id, { modelId: m.id, lox: l, score: s, status: s >= AUTO_THRESHOLD ? 'auto' : 'suggested' });
  }
  return model.map((m) => out.get(m.id) ?? { modelId: m.id, lox: null, score: 0, status: 'none' as const });
}

/** Loxone rooms sorted by similarity to a model room (for the manual picker). */
export function rankCandidates(m: ModelRoom, lox: LoxRoomRef[]): { lox: LoxRoomRef; score: number }[] {
  return lox.map((l) => ({ lox: l, score: scorePair({ name: m.displayName, level: m.level }, l.name) })).sort((a, b) => b.score - a.score || a.lox.name.localeCompare(b.lox.name));
}

/** Loxone rooms that no model room points to (the "reverse panel", e.g. Terrasse). */
export function unmappedLoxRooms(entries: MappingEntry[], lox: LoxRoomRef[], includeSuggested = true): LoxRoomRef[] {
  const used = new Set(entries.filter((e) => e.lox && (e.status === 'auto' || e.status === 'manual' || (includeSuggested && e.status === 'suggested'))).map((e) => e.lox!.uuid));
  return lox.filter((l) => !used.has(l.uuid));
}

export function mappingSummary(entries: MappingEntry[]): { mapped: number; suggested: number; total: number } {
  return { mapped: entries.filter((e) => e.status === 'auto' || e.status === 'manual').length, suggested: entries.filter((e) => e.status === 'suggested').length, total: entries.length };
}

/**
 * Effective mapping used by the app: auto + manual always count; `suggested` counts only after the user
 * accepted it (which writes it into the persisted map).
 */
export function effectiveLoxFor(entries: MappingEntry[]): Map<string, LoxRoomRef> {
  const m = new Map<string, LoxRoomRef>();
  for (const e of entries) if (e.lox && (e.status === 'auto' || e.status === 'manual')) m.set(e.modelId, e.lox);
  return m;
}

/** Accept every suggestion: returns the persisted map extended by all `suggested` and `auto` entries. */
export function acceptSuggestions(entries: MappingEntry[], persisted: PersistedMap): PersistedMap {
  const next = { ...persisted };
  for (const e of entries) if (e.lox && (e.status === 'suggested' || e.status === 'auto')) next[e.modelId] = { uuid: e.lox.uuid, name: e.lox.name };
  return next;
}

/** Level of each Loxone room derived from the model rooms that point to it (lowest level wins on a tie, EG preferred for stairwells). */
export function loxLevels(model: ModelRoom[], effective: Map<string, LoxRoomRef>): Map<string, Level> {
  const counts = new Map<string, Map<Level, number>>();
  for (const m of model) {
    const l = effective.get(m.id);
    if (!l) continue;
    const c = counts.get(l.uuid) ?? new Map<Level, number>();
    c.set(m.level, (c.get(m.level) ?? 0) + 1);
    counts.set(l.uuid, c);
  }
  const pref: Level[] = ['EG', 'OG', 'UG'];
  const out = new Map<string, Level>();
  for (const [uuid, c] of counts) {
    out.set(uuid, [...c.entries()].sort((a, b) => b[1] - a[1] || pref.indexOf(a[0]) - pref.indexOf(b[0]))[0][0]);
  }
  return out;
}
