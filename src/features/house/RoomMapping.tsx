import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApp } from '../../app/appStore';
import { useHouseMapping } from '../../app/house';
import { Confirm } from '../../components/Confirm';
import { PageHead } from '../../components/PageHead';
import { SUGGEST_THRESHOLD, acceptSuggestions, mappingSummary, scorePair, unmappedLoxRooms, type MappingEntry, type MappingStatus } from '../../lib/house/mapping';
import { displayRoomName } from '../../lib/house/names';
import type { ModelRoom } from '../../lib/house/rooms';
import { LinkRoomSheet } from './LinkRoomSheet';
import { MiniPlan } from './MiniPlan';
import { linkModelRoom, markNotLoxone } from './mapActions';

const STATUS_LABEL: Record<MappingStatus, string> = { auto: 'Auto', suggested: 'Suggested', manual: 'Linked', none: 'Unmapped', excluded: 'Not a Loxone room' };
const STATUS_TONE: Record<MappingStatus, string | undefined> = { auto: 'on', suggested: 'warn', manual: 'on', none: undefined, excluded: undefined };

/**
 * Mapping screen (/house/map) v2 (P1-6): what needs attention first (suggested and unmapped rooms), what was linked
 * automatically and the rooms marked "not a Loxone room" collapsed behind their counts. A row opens the same bottom sheet as
 * the plan does; the Loxone rooms without a 3D room sit at the top with a suggestion where there is one.
 */
export function RoomMapping() {
  const { modelRooms, lox, entries } = useHouseMapping();
  const map = useApp((s) => s.settings.house.map);
  const setHouse = useApp((s) => s.setHouse);
  const [sp] = useSearchParams();
  const target = sp.get('room');
  const [sheet, setSheet] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmRest, setConfirmRest] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const summary = mappingSummary(entries);
  const byId = useMemo(() => new Map(entries.map((e) => [e.modelId, e])), [entries]);
  const reverse = useMemo(() => unmappedLoxRooms(entries, lox, false), [entries, lox]);

  useEffect(() => { if (target && modelRooms?.some((r) => r.id === target)) { rowRef.current?.scrollIntoView({ block: 'center' }); setSheet(target); } }, [target, modelRooms]);

  const groups = useMemo(() => {
    const rooms = modelRooms ?? [];
    const pick = (f: (e: MappingEntry) => boolean) => rooms.filter((r) => f(byId.get(r.id)!));
    const attention = [...pick((e) => e.status === 'suggested'), ...pick((e) => e.status === 'none')];
    return { attention, linked: pick((e) => e.status === 'auto' || e.status === 'manual'), excluded: pick((e) => e.status === 'excluded') };
  }, [modelRooms, byId]);
  /** a Loxone room that has no 3D room yet, and the unmapped 3D room it most resembles (if at all) */
  const reverseHints = useMemo(() => reverse.map((l) => {
    const best = groups.attention.filter((m) => byId.get(m.id)?.status === 'none').map((m) => ({ m, s: scorePair({ name: m.displayName, level: m.level }, l.name) })).sort((a, b) => b.s - a.s)[0];
    return { lox: l, match: best && best.s >= SUGGEST_THRESHOLD - 0.1 ? best.m : null };
  }), [reverse, groups.attention, byId]);

  if (!modelRooms) return <><PageHead title="Map rooms" back={{ to: '/house', label: 'House' }} /><div className="skeleton house-skeleton" /></>;

  const unmappedNone = groups.attention.filter((m) => byId.get(m.id)?.status === 'none');
  const row = (m: ModelRoom) => {
    const e = byId.get(m.id)!;
    return (
      <button className="row map-row" data-testid={`map-row-${m.id}`} data-status={e.status} data-target={m.id === target ? 'true' : undefined} onClick={() => setSheet(m.id)} aria-label={`${displayRoomName(m.displayName)}: ${STATUS_LABEL[e.status]}. Change link`}>
        <MiniPlan rooms={modelRooms} level={m.level} selectedId={m.id} />
        <span className="grow">
          <span className="title" lang="de">{displayRoomName(m.displayName)}</span>
          <span className="meta"> {m.level} · {m.areaM2.toFixed(0)} m²</span><br />
          <span className="chip" data-tone={STATUS_TONE[e.status]} data-testid="map-status">{STATUS_LABEL[e.status]}</span>
          {e.lox && (e.status === 'auto' || e.status === 'manual' || e.status === 'suggested') && <span className="meta"> → {displayRoomName(e.lox.name)}</span>}
        </span>
        <span className="chevron-inline" aria-hidden="true">›</span>
      </button>
    );
  };
  const sheetRoom = sheet ? modelRooms.find((r) => r.id === sheet) : undefined;
  const targetGroup = target ? (groups.attention.some((m) => m.id === target) ? 'a' : groups.linked.some((m) => m.id === target) ? 'l' : 'x') : null;

  return (
    <>
      <PageHead title="Map rooms" sub={<span data-testid="map-summary">{summary.mapped} of {summary.total} rooms linked{summary.suggested ? ` · ${summary.suggested} to check` : ''}{groups.excluded.length ? ` · ${groups.excluded.length} not Loxone rooms` : ''}</span>} back={{ to: '/house', label: 'House' }} />
      <div className="btn-row" style={{ margin: 'var(--s-2) 0 var(--s-3)', flexWrap: 'wrap' }}>
        <button className="btn primary" disabled={summary.suggested === 0} onClick={() => setHouse({ map: acceptSuggestions(entries, map) })} data-testid="accept-suggestions">{summary.suggested ? `Accept ${summary.suggested} ${summary.suggested === 1 ? 'suggestion' : 'suggestions'}` : 'Accept suggestions'}</button>
        <button className="btn" disabled={unmappedNone.length === 0} onClick={() => setConfirmRest(true)} data-testid="mark-rest">Mark the other {unmappedNone.length} as not Loxone rooms</button>
        <button className="btn" onClick={() => setConfirmReset(true)} disabled={Object.keys(map).length === 0}>Reset</button>
      </div>

      <section className="section" data-testid="map-reverse">
        <header><h2>Loxone rooms without a 3D room</h2><span className="note">{reverse.length}</span></header>
        {reverse.length === 0 ? <p className="note">Every Loxone room is linked.</p> : (
          <div className="reverse-list">
            {reverseHints.map(({ lox: l, match }) => (
              <div key={l.uuid} className="reverse-row">
                <span className="grow">{displayRoomName(l.name)}</span>
                {match ? <button className="btn sm" onClick={() => linkModelRoom(match.id, l)} data-testid="reverse-link">Link to {displayRoomName(match.displayName)}?</button> : <span className="meta">no 3D room</span>}
              </div>
            ))}
          </div>
        )}
        <p className="note" style={{ marginTop: 'var(--s-2)' }}>Rooms without geometry (a terrace, for example) stay reachable from the Rooms tab.</p>
      </section>

      <section className="section" data-testid="map-attention">
        <header><h2>Needs attention</h2><span className="note">{groups.attention.length}</span></header>
        {groups.attention.length === 0 ? <p className="note">Nothing to check.</p> : <div className="list">{groups.attention.map((m) => <div key={m.id} ref={m.id === target ? rowRef : undefined}>{row(m)}</div>)}</div>}
      </section>
      <details className="section map-group" data-testid="map-linked" open={targetGroup === 'l'}>
        <summary><h2>Linked automatically or by you</h2><span className="note">{groups.linked.length}</span></summary>
        <div className="list">{groups.linked.map((m) => <div key={m.id} ref={m.id === target ? rowRef : undefined}>{row(m)}</div>)}</div>
      </details>
      <details className="section map-group" data-testid="map-excluded" open={targetGroup === 'x'}>
        <summary><h2>Not Loxone rooms</h2><span className="note">{groups.excluded.length}</span></summary>
        <div className="list">{groups.excluded.map((m) => <div key={m.id} ref={m.id === target ? rowRef : undefined}>{row(m)}</div>)}</div>
      </details>

      {sheetRoom && <LinkRoomSheet room={sheetRoom} modelRooms={modelRooms} onClose={() => setSheet(null)} />}
      {confirmReset && <Confirm title="Reset the room mapping?" body="Your manual choices are removed. Automatic matching starts over." confirmLabel="Reset" danger onCancel={() => setConfirmReset(false)} onConfirm={() => { setHouse({ map: {} }); setConfirmReset(false); }} />}
      {confirmRest && <Confirm title="Mark the others as not Loxone rooms?" body={`${unmappedNone.length} rooms without a match (${unmappedNone.slice(0, 5).map((m) => displayRoomName(m.displayName)).join(', ')}${unmappedNone.length > 5 ? ', …' : ''}) will stop asking to be linked. You can link any of them later.`} confirmLabel="Mark them" onCancel={() => setConfirmRest(false)} onConfirm={() => { markNotLoxone(unmappedNone.map((m) => m.id)); setConfirmRest(false); }} />}
    </>
  );
}
