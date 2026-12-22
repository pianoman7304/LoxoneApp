import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { acceptSuggestions, computeMapping, diceTrigram, effectiveLoxFor, jaroWinkler, loxLevels, mappingSummary, normalise, rankCandidates, scorePair, synonymScore, unmappedLoxRooms, type LoxRoomRef } from '@bramasole/core/house/mapping';
import { parseRooms } from '@bramasole/core/house/rooms';

const model = parseRooms(JSON.parse(fs.readFileSync('public/models/bramasole/rooms.json', 'utf8')));
const names = ['EG Wohnen ', 'Küche', 'Essen', 'Büro/Geräte', 'Eltern', 'Zimmer 1', 'Zimmer 2', 'Bad', 'DU/WC', 'Hallenbad', 'Sauna', 'Technik', 'Garage', 'Waschen', 'Hobbyraum 1', 'Terrasse'];
const lox: LoxRoomRef[] = names.map((name, i) => ({ uuid: `u${i}`, name }));
const entryFor = (id: string, map = computeMapping(model, lox)) => map.find((e) => e.modelId === id)!;

describe('normalise', () => {
  it('lower-cases, folds umlauts and diacritics, and treats separators as spaces', () => {
    expect(normalise('Küche').text).toBe('kueche');
    expect(normalise('Büro/Geräte').text).toBe('buero geraete');
    expect(normalise('Entrée').text).toBe('entree');
    expect(normalise('Straße').text).toBe('strasse');
    expect(normalise('  DU / WC  ').text).toBe('du wc');
    expect(normalise('Velo-Keller_2').text).toBe('velo keller 2');
    expect(normalise('A & B').text).toBe('a b');
  });
  it('splits level prefixes and suffixes off as a hint (dg is og)', () => {
    expect(normalise('EG Wohnen ')).toEqual({ text: 'wohnen', level: 'EG' });
    expect(normalise('Bad OG')).toEqual({ text: 'bad', level: 'OG' });
    expect(normalise('DG Zimmer 1')).toEqual({ text: 'zimmer 1', level: 'OG' });
    expect(normalise('UG: Technik')).toEqual({ text: 'technik', level: 'UG' });
    expect(normalise('Og').text).toBe('og'); // a lone token is a name, not a hint
  });
});

describe('similarity', () => {
  it('jaro-winkler and trigram dice behave', () => {
    expect(jaroWinkler('buero', 'buero')).toBe(1);
    expect(jaroWinkler('martha', 'marhta')).toBeCloseTo(0.961, 2);
    expect(jaroWinkler('abc', 'xyz')).toBe(0);
    expect(diceTrigram('kueche', 'kueche')).toBe(1);
    expect(diceTrigram('kueche', 'bad')).toBeLessThan(0.2);
  });
  it('synonyms work in both directions', () => {
    expect(synonymScore('wohnzimmer', 'wohnen')).toBeGreaterThanOrEqual(0.95);
    expect(synonymScore('wohnen', 'wohnzimmer')).toBeGreaterThanOrEqual(0.95);
    expect(synonymScore('kinderzimmer 1', 'zimmer 1')).toBeGreaterThanOrEqual(0.95);
    expect(synonymScore('schlafzimmer', 'eltern')).toBeGreaterThanOrEqual(0.95);
    expect(synonymScore('garage', 'bestehende garage')).toBeLessThan(0.85);
    expect(synonymScore('kueche', 'bad')).toBe(0);
  });
  it('a number mismatch crushes the score, the level hint nudges it', () => {
    const s1 = scorePair({ name: 'Zimmer 1', level: 'OG' }, 'Zimmer 2');
    const s2 = scorePair({ name: 'Zimmer 1', level: 'OG' }, 'Zimmer 1');
    expect(s2).toBe(1);
    expect(s1).toBeLessThan(0.4);
    expect(scorePair({ name: 'Technik', level: 'UG' }, 'UG Technik')).toBe(1);
    expect(scorePair({ name: 'Bad', level: 'OG' }, 'EG Bad')).toBeLessThan(scorePair({ name: 'Bad', level: 'OG' }, 'OG Bad'));
  });
});

describe('computeMapping with the real house names (fixture)', () => {
  const map = computeMapping(model, lox);
  it('maps the real rooms to the right model rooms', () => {
    const want: Record<string, string> = {
      Room_EG_wohnen: 'EG Wohnen ', Room_EG_kueche: 'Küche', Room_EG_essen: 'Essen', Room_EG_buero: 'Büro/Geräte', Room_OG_eltern: 'Eltern',
      Room_OG_zimmer_1: 'Zimmer 1', Room_OG_zimmer_2: 'Zimmer 2', Room_OG_bad_wc: 'Bad', Room_OG_du_wc: 'DU/WC', Room_UG_hallenbad: 'Hallenbad',
      Room_UG_sauna: 'Sauna', Room_UG_technik: 'Technik', Room_UG_garage: 'Garage', Room_OG_waschen: 'Waschen', Room_UG_hobbyraum_1: 'Hobbyraum 1',
    };
    for (const [id, name] of Object.entries(want)) {
      const e = entryFor(id, map);
      expect(e.lox?.name, id).toBe(name);
      expect(['auto', 'suggested']).toContain(e.status);
    }
  });
  it('Garage is the new garage, not "Bestehende Garage"; Technik is not Lüftung / Technik', () => {
    expect(entryFor('Room_UG_garage', map).lox?.name).toBe('Garage');
    expect(entryFor('Room_UG_garage_bestehend', map).lox).toBeNull();
    expect(entryFor('Room_UG_lueftung_technik', map).lox).toBeNull();
  });
  it('is one-to-one: "Büro/Geräte" goes to Büro, Geräte stays unmapped (many-to-one is manual only)', () => {
    expect(entryFor('Room_EG_geraete', map).lox).toBeNull();
    const used = map.filter((e) => e.lox).map((e) => e.lox!.uuid);
    expect(new Set(used).size).toBe(used.length);
  });
  it('the clear matches are auto, Terrasse has no geometry and shows up in the reverse panel', () => {
    expect(entryFor('Room_EG_kueche', map).status).toBe('auto');
    expect(entryFor('Room_UG_sauna', map).status).toBe('auto');
    expect(unmappedLoxRooms(map, lox).map((r) => r.name)).toEqual(['Terrasse']);
    const s = mappingSummary(map);
    expect(s.total).toBe(32);
    expect(s.mapped).toBeGreaterThanOrEqual(12);
  });
  it('clean names work too', () => {
    const clean = lox.map((r) => (r.name === 'EG Wohnen ' ? { ...r, name: 'Wohnen' } : r.name === 'Büro/Geräte' ? { ...r, name: 'Büro' } : r));
    const m = computeMapping(model, clean);
    expect(entryFor('Room_EG_wohnen', m).lox?.name).toBe('Wohnen');
    expect(entryFor('Room_EG_buero', m).lox?.name).toBe('Büro');
  });
  it('old-style names (Wohnzimmer, Kinderzimmer 1, Schlafzimmer) match through synonyms', () => {
    const old: LoxRoomRef[] = ['Wohnzimmer', 'Kinderzimmer 1', 'Kinderzimmer 2', 'Schlafzimmer', 'Esszimmer'].map((name, i) => ({ uuid: `o${i}`, name }));
    const m = computeMapping(model, old);
    expect(entryFor('Room_EG_wohnen', m).lox?.name).toBe('Wohnzimmer');
    expect(entryFor('Room_OG_zimmer_1', m).lox?.name).toBe('Kinderzimmer 1');
    expect(entryFor('Room_OG_zimmer_2', m).lox?.name).toBe('Kinderzimmer 2');
    expect(entryFor('Room_OG_eltern', m).lox?.name).toBe('Schlafzimmer');
    expect(entryFor('Room_EG_essen', m).lox?.name).toBe('Esszimmer');
  });
});

describe('persisted choices', () => {
  it('manual entries win, excluded stay excluded, many-to-one is possible', () => {
    const persisted = {
      Room_EG_geraete: { uuid: 'u3', name: 'Büro/Geräte' },
      Room_EG_buero: { uuid: 'u3', name: 'Büro/Geräte' },
      Room_UG_hallenbad: null,
    };
    const m = computeMapping(model, lox, persisted);
    expect(entryFor('Room_EG_geraete', m)).toMatchObject({ status: 'manual', lox: { name: 'Büro/Geräte' } });
    expect(entryFor('Room_EG_buero', m).status).toBe('manual');
    expect(entryFor('Room_UG_hallenbad', m)).toMatchObject({ status: 'excluded', lox: null });
    // the Loxone room used manually is not offered to anybody else
    expect(m.filter((e) => e.lox?.uuid === 'u3').map((e) => e.modelId).sort()).toEqual(['Room_EG_buero', 'Room_EG_geraete']);
  });
  it('re-binds by name when the uuid changed (Config re-import) and falls back when the room vanished', () => {
    const renamed = lox.map((r) => (r.name === 'Sauna' ? { ...r, uuid: 'NEW' } : r));
    const m = computeMapping(model, renamed, { Room_UG_sauna: { uuid: 'old-uuid', name: 'Sauna' } });
    expect(entryFor('Room_UG_sauna', m)).toMatchObject({ status: 'manual', lox: { uuid: 'NEW' } });
    const gone = computeMapping(model, lox.filter((r) => r.name !== 'Sauna'), { Room_UG_sauna: { uuid: 'x', name: 'Sauna' } });
    expect(entryFor('Room_UG_sauna', gone).lox).toBeNull();
  });
  it('acceptSuggestions persists suggested and auto entries', () => {
    const m = computeMapping(model, lox, { Room_UG_hallenbad: null });
    const next = acceptSuggestions(m, { Room_UG_hallenbad: null });
    expect(next.Room_UG_hallenbad).toBeNull();
    expect(next.Room_EG_kueche).toMatchObject({ name: 'Küche' });
    const m2 = computeMapping(model, lox, next);
    expect(mappingSummary(m2).suggested).toBe(0);
  });
  it('rankCandidates sorts the picker by similarity', () => {
    const r = rankCandidates(model.find((x) => x.id === 'Room_EG_kueche')!, lox);
    expect(r[0].lox.name).toBe('Küche');
  });
});

describe('levels of Loxone rooms', () => {
  it('derives a level per Loxone room from the model rooms that point to it', () => {
    const m = computeMapping(model, lox);
    const levels = loxLevels(model, effectiveLoxFor(m));
    const lv = (name: string) => levels.get(lox.find((r) => r.name === name)!.uuid);
    expect(lv('Hallenbad')).toBe('UG');
    expect(lv('Küche')).toBe('EG');
    expect(lv('Eltern')).toBe('OG');
    expect(lv('Terrasse')).toBeUndefined();
  });
});
