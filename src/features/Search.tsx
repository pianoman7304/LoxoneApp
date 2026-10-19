import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { useControlSummary } from '../app/hooks';
import { Icon } from '../components/Icon';
import { PageHead } from '../components/PageHead';
import type { LoxControl } from '../lib/loxone/structure';

const QUICK = [['Lights', 'licht'], ['Blinds', 'beschattung'], ['Temperature', 'temperatur'], ['Windows', 'fenster'], ['Energy', 'strom']] as const;

function Result({ control, room }: { control: LoxControl; room?: string }) {
  const s = useControlSummary(control);
  return (
    <Link to={`/device/${control.uuidAction}`} className="row" data-testid="search-result">
      <span className="card-icon" style={{ background: 'var(--surface-2)', width: 36, height: 36, display: 'grid', placeItems: 'center', borderRadius: 12 }}><Icon name={s.icon} size={20} /></span>
      <span className="grow"><span className="title">{control.name}</span><br /><span className="meta">{room ?? 'No room'} · {control.type}</span></span>
      <span className="chip" data-tone={s.tone === 'on' ? 'on' : undefined}>{s.primary.length > 14 ? s.primary.slice(0, 13) + '…' : s.primary}</span>
    </Link>
  );
}

export function Search() {
  const model = useApp((s) => s.model)!;
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const { devices, rooms } = useMemo(() => {
    if (!query) return { devices: [] as LoxControl[], rooms: [] };
    const terms = query.split(/\s+/);
    const hay = (c: LoxControl) => `${c.name} ${model.roomName(c) ?? ''} ${c.type} ${model.category(c)?.name ?? ''}`.toLowerCase();
    return {
      devices: model.topLevelControls.filter((c) => terms.every((t) => hay(c).includes(t))).slice(0, 60),
      rooms: model.rooms.filter((r) => terms.every((t) => r.name.toLowerCase().includes(t))),
    };
  }, [model, query]);

  return (
    <>
      <PageHead title="Search" />
      <div className="search-box">
        <Icon name="search" />
        <input className="input" type="search" placeholder="Search devices and rooms" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search devices and rooms" data-testid="search-input" />
      </div>
      {!query && (
        <section className="section">
          <header><h2>Browse</h2></header>
          <div className="chips-scroll">{QUICK.map(([l, t]) => <button key={l} className="pill-btn" onClick={() => setQ(t)}>{l}</button>)}</div>
          <p className="note" style={{ marginTop: 'var(--s-4)' }}>{model.topLevelControls.length} devices in {model.rooms.length} rooms.</p>
        </section>
      )}
      {rooms.length > 0 && (
        <section className="section"><header><h2>Rooms</h2></header>
          <div className="list">{rooms.map((r) => <Link key={r.uuid} to={`/rooms/${r.uuid}`} className="row"><span className="grow title">{r.name}</span><Icon name="chevron" size={18} /></Link>)}</div>
        </section>
      )}
      {query && (
        <section className="section"><header><h2>Devices</h2><span className="note">{devices.length}</span></header>
          {devices.length ? <div className="list" data-testid="search-results">{devices.map((c) => <Result key={c.uuidAction} control={c} room={model.roomName(c)} />)}</div>
            : <div className="empty"><h3>No matches</h3><p>Try a room name or a device type.</p></div>}
        </section>
      )}
    </>
  );
}
