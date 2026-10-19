import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApp } from '../../app/appStore';
import { useHouseMapping } from '../../app/house';
import { Confirm } from '../../components/Confirm';
import { PageHead } from '../../components/PageHead';
import { acceptSuggestions, mappingSummary, rankCandidates, unmappedLoxRooms, type MappingEntry, type MappingStatus } from '../../lib/house/mapping';
import { LEVELS, LEVEL_NAMES, type Level, type ModelRoom, levelViewBox, polygonPath } from '../../lib/house/rooms';

const STATUS_LABEL: Record<MappingStatus, string> = { auto: 'Auto', suggested: 'Suggested', manual: 'Linked', none: 'Unmapped', excluded: 'Not a Loxone room' };
const STATUS_TONE: Record<MappingStatus, string | undefined> = { auto: 'on', suggested: 'warn', manual: 'on', none: undefined, excluded: undefined };
const AUTO = '__auto';
const NONE = '__none';

/** Small plan of a level with one room filled. */
function MiniPlan({ rooms, level, selectedId }: { rooms: ModelRoom[]; level: Level; selectedId: string }) {
  const vb = useMemo(() => levelViewBox(rooms, level, 0.5), [rooms, level]);
  return (
    <svg className="mini-plan" viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} aria-hidden="true" focusable="false">
      {rooms.filter((r) => r.level === level).map((r) => (
        <path key={r.id} d={polygonPath(r.polygon)} fill={r.id === selectedId ? 'var(--accent)' : 'var(--surface-3)'} stroke="var(--plan-line)" strokeWidth={0.12} />
      ))}
    </svg>
  );
}

/**
 * Manual mapping screen (/house/map): one section per level; each model room shows its confidence and a picker
 * of Loxone rooms sorted by similarity, with "Not a Loxone room" at the bottom. Choices are persisted by
 * room uuid + name so they survive a Config re-import that changes uuids.
 */
export function RoomMapping() {
  const { modelRooms, lox, entries } = useHouseMapping();
  const map = useApp((s) => s.settings.house.map);
  const setHouse = useApp((s) => s.setHouse);
  const [sp] = useSearchParams();
  const target = sp.get('room');
  const [confirmReset, setConfirmReset] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const summary = mappingSummary(entries);
  const byId = useMemo(() => new Map(entries.map((e) => [e.modelId, e])), [entries]);
  const reverse = useMemo(() => unmappedLoxRooms(entries, lox, false), [entries, lox]);

  useEffect(() => { if (target && modelRooms) { rowRef.current?.scrollIntoView({ block: 'center' }); rowRef.current?.querySelector('select')?.focus({ preventScroll: true }); } }, [target, modelRooms]);

  if (!modelRooms) return <><PageHead title="Map rooms" back={{ to: '/house', label: 'House' }} /><div className="skeleton house-skeleton" /></>;

  const choose = (m: ModelRoom, value: string) => {
    const next = { ...map };
    if (value === AUTO) delete next[m.id];
    else if (value === NONE) next[m.id] = null;
    else { const l = lox.find((x) => x.uuid === value); if (l) next[m.id] = { uuid: l.uuid, name: l.name }; }
    setHouse({ map: next });
  };
  const valueOf = (e: MappingEntry): string => (e.status === 'manual' && e.lox ? e.lox.uuid : e.status === 'excluded' ? NONE : AUTO);

  return (
    <>
      <PageHead title="Map rooms" sub={<span data-testid="map-summary">{summary.mapped} of {summary.total} rooms linked{summary.suggested ? ` · ${summary.suggested} suggested` : ''}</span>} back={{ to: '/house', label: 'House' }} />
      <p className="note">Each room of the 3D model can open one Loxone room. Automatic matches are used straight away; check the suggestions.</p>
      <div className="btn-row" style={{ margin: 'var(--s-3) 0' }}>
        <button className="btn primary" disabled={summary.suggested === 0} onClick={() => setHouse({ map: acceptSuggestions(entries, map) })} data-testid="accept-suggestions">Accept all suggestions</button>
        <button className="btn" onClick={() => setConfirmReset(true)} disabled={Object.keys(map).length === 0}>Reset</button>
      </div>
      {[...LEVELS].reverse().map((level) => (
        <section key={level} className="section" data-testid={`map-level-${level}`}>
          <header><h2>{level} · {LEVEL_NAMES[level]}</h2><span className="note">{modelRooms.filter((r) => r.level === level).length} rooms</span></header>
          <div className="list">
            {modelRooms.filter((r) => r.level === level).map((m) => {
              const e = byId.get(m.id)!;
              const sorted = rankCandidates(m, lox);
              return (
                <div key={m.id} className="row map-row" data-testid={`map-row-${m.id}`} data-status={e.status} ref={m.id === target ? rowRef : undefined} data-target={m.id === target ? 'true' : undefined}>
                  <MiniPlan rooms={modelRooms} level={level} selectedId={m.id} />
                  <span className="grow">
                    <span className="title" lang="de">{m.displayName}</span>
                    <span className="meta"> {m.areaM2.toFixed(0)} m²</span><br />
                    <span className="chip" data-tone={STATUS_TONE[e.status]} data-testid="map-status">{STATUS_LABEL[e.status]}</span>
                  </span>
                  <select className="input map-select" aria-label={`Loxone room for ${m.displayName}`} value={valueOf(e)} onChange={(ev) => choose(m, ev.target.value)}>
                    <option value={AUTO}>{e.status === 'auto' || e.status === 'suggested' ? `Automatic: ${e.lox!.name.trim()}` : 'Automatic: no match'}</option>
                    {sorted.map((c) => <option key={c.lox.uuid} value={c.lox.uuid}>{c.lox.name.trim()}</option>)}
                    <option value={NONE}>Not a Loxone room</option>
                  </select>
                </div>
              );
            })}
          </div>
        </section>
      ))}
      <section className="section" data-testid="map-reverse">
        <header><h2>Loxone rooms without a 3D room</h2><span className="note">{reverse.length}</span></header>
        {reverse.length === 0 ? <p className="note">Every Loxone room is linked.</p> : <div className="chips-scroll" style={{ flexWrap: 'wrap', overflow: 'visible' }}>{reverse.map((r) => <span key={r.uuid} className="chip">{r.name.trim()}</span>)}</div>}
        <p className="note" style={{ marginTop: 'var(--s-2)' }}>Rooms without geometry (a terrace, for example) stay reachable from the Rooms tab.</p>
      </section>
      {confirmReset && <Confirm title="Reset the room mapping?" body="Your manual choices are removed. Automatic matching starts over." confirmLabel="Reset" danger onCancel={() => setConfirmReset(false)} onConfirm={() => { setHouse({ map: {} }); setConfirmReset(false); }} />}
    </>
  );
}
