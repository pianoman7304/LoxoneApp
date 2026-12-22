/**
 * Room names shared by Rooms, the headers, Insights and the House labels (P1-3, R2-09). Pure.
 * Loxone room names are free text from Config and often dirty ("EG Wohnen ", "Büro/Geräte"): they are trimmed and lose
 * their level prefix, because the floor is shown by the grouping around them.
 */
const LEVEL_WORD = /^(EG|OG|UG|DG|KG)$/i;

export function displayRoomName(raw: string | undefined | null): string {
  const t = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const words = t.split(' ');
  if (words.length > 1 && LEVEL_WORD.test(words[0])) return words.slice(1).join(' ');
  if (words.length > 1 && LEVEL_WORD.test(words[words.length - 1])) return words.slice(0, -1).join(' ');
  return t;
}

/** Short names for narrow rooms on the plan; keys are lower-case display names. */
const SHORT: Record<string, string> = {
  treppenhaus: 'Treppe',
  garderobe: 'Gard.',
  dampfdusche: 'Dampf',
  'lüftung / technik': 'Lüftung',
  'velo/keller': 'Velo',
  'velo-keller': 'Velo',
  'glas-schieberanlage': 'Wintergarten',
  'glas-schiebeanlage': 'Wintergarten',
  'bestehende garage': 'Alte Garage',
  weinkeller: 'Wein',
  'wc / treppe': 'WC',
  'hobbyraum 1': 'Hobby 1',
  'hobbyraum 2': 'Hobby 2',
  hallenbad: 'Bad',
  abstellraum: 'Abstell.',
};

/** The short form of a name, or the name itself when there is none. */
export function shortRoomName(display: string): string {
  return SHORT[display.trim().toLowerCase()] ?? display;
}

/**
 * The name a compact 3D chip keeps (P1-7d): the plan's short form, else the first word of a long name, else the name. A chip may
 * be dropped when it does not fit, but it never loses its name ("Essen 20.6°", not a bare "20.6°").
 */
export function chipName(display: string): string {
  const name = display.trim();
  const short = shortRoomName(name);
  if (short !== name) return short;
  const first = name.split(/[\s/]+/)[0];
  return name.length > 9 && first.length >= 3 ? first : name;
}

export function hasShortName(display: string): boolean {
  return display.trim().toLowerCase() in SHORT;
}
