import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { connection } from '../app/connection';
import { useControlSummary } from '../app/hooks';
import { useHouseMapping } from '../app/house';
import { makeReader } from '../app/reader';
import { stateStore } from '../app/stateStore';
import { Icon } from '../components/Icon';
import { PageHead } from '../components/PageHead';
import { moodsOf } from '@bramasole/core/loxone/controls';
import { searchModel } from '@bramasole/core/loxone/search';
import type { LoxControl } from '@bramasole/core/loxone/structure';

const QUICK = [['Lights', 'licht'], ['Blinds', 'beschattung'], ['Temperature', 'temperatur'], ['Windows', 'fenster'], ['Energy', 'strom']] as const;

function Result({ control, kind }: { control: LoxControl; kind: string }) {
  const s = useControlSummary(control);
  return (
    <Link to={`/device/${control.uuidAction}`} className="row" data-testid="search-result" data-kind={kind}>
      <span className="card-icon search-icon" data-tone={s.tone}><Icon name={s.icon} size={20} /></span>
      <span className="grow"><span className="title">{control.name}</span><br /><span className="meta">{kind}</span></span>
      <span className="chip" data-tone={s.tone === 'on' ? 'on' : undefined}>{s.primary.length > 14 ? s.primary.slice(0, 13) + '…' : s.primary}</span>
    </Link>
  );
}

export function Search() {
  const model = useApp((s) => s.model)!;
  const overrides = useApp((s) => s.settings.floorOverrides);
  const { levels } = useHouseMapping();
  const [q, setQ] = useState('');
  const query = q.trim();
  const res = useMemo(() => (query ? searchModel(model, query, { overrides, levels, moods: (c) => moodsOf(c, makeReader(model, stateStore)) }) : null), [model, query, overrides, levels]);

  return (
    <>
      <PageHead title="Search" />
      <div className="search-box">
        <Icon name="search" />
        <input className="input" type="search" placeholder="Search devices, rooms and scenes" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search devices, rooms and scenes" data-testid="search-input" />
      </div>
      {!res && (
        <section className="section">
          <header><h2>Browse</h2></header>
          <div className="chips-scroll">{QUICK.map(([l, t]) => <button key={l} className="pill-btn" onClick={() => setQ(t)}>{l}</button>)}</div>
          <p className="note" style={{ marginTop: 'var(--s-4)' }}>{model.topLevelControls.length} devices in {model.rooms.length} rooms.</p>
        </section>
      )}
      {res && res.rooms.length > 0 && (
        <section className="section" data-testid="search-rooms"><header><h2>Rooms</h2><span className="note">{res.rooms.length}</span></header>
          <div className="list">{res.rooms.map((r) => <Link key={r.room.uuid} to={`/rooms/${r.room.uuid}`} className="row"><span className="grow"><span className="title" lang="de">{r.label}</span>{r.floor && <><br /><span className="meta">{r.floor}</span></>}</span><Icon name="chevron" size={18} /></Link>)}</div>
        </section>
      )}
      {res && res.scenes.length > 0 && (
        <section className="section" data-testid="search-scenes"><header><h2>Scenes</h2><span className="note">{res.scenes.length}</span></header>
          <div className="list">{res.scenes.map((s) => (
            <button key={s.id} className="row" data-testid="search-scene" onClick={() => void connection.send(s.control, s.command, { guard: true })}>
              <span className="card-icon search-icon"><Icon name="bulb" size={20} /></span>
              <span className="grow"><span className="title">{s.label}</span><br /><span className="meta">{s.room ? `Scene · ${s.room}` : 'Scene'}</span></span>
              <span className="chip">Run</span>
            </button>
          ))}</div>
        </section>
      )}
      {res && (
        res.groups.length ? (
          <div data-testid="search-results">
            {res.groups.map((g) => (
              <section className="section" key={g.roomUuid ?? '_'} data-testid="search-group" data-room={g.label}>
                <header><h2>{g.roomUuid ? <Link to={`/rooms/${g.roomUuid}`} lang="de">{g.label}</Link> : g.label}{g.floor && <span className="note"> · {g.floor}</span>}</h2><span className="note">{g.items.length}</span></header>
                <div className="list">{g.items.map((h) => <Result key={h.control.uuidAction} control={h.control} kind={h.kind} />)}</div>
              </section>
            ))}
          </div>
        ) : res.rooms.length === 0 && res.scenes.length === 0 ? <div className="empty"><h3>No matches</h3><p>Try a room name or a kind of device ("light", "blind").</p></div> : null
      )}
    </>
  );
}
