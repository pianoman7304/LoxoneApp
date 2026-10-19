import { useNavigate } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { connection } from '../app/connection';
import { PageHead } from '../components/PageHead';
import { validUntilToDate } from '../lib/loxone/auth';
import { FLOOR_DEFS, type FloorId, guessFloor } from '../lib/loxone/floors';

export function Settings() {
  const { profile, settings, bridge, conn, model } = useApp();
  const nav = useNavigate();
  const forced = !!bridge?.readOnly;
  const theme = settings.theme;
  const setTheme = (t: typeof theme) => {
    useApp.getState().setSettings({ theme: t });
    if (t === 'system') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
  };
  return (
    <>
      <PageHead title="Settings" avatar={false} back={{ to: '/', label: 'Home' }} />
      <div className="panel">
        <h3>Connection</h3>
        <dl className="kv" data-testid="conn-info">
          <dt>Miniserver</dt><dd>{profile ? `${profile.host}:${profile.port}${profile.tls ? ' (TLS)' : ''}` : '–'}</dd>
          <dt>User</dt><dd>{profile?.user ?? '–'}</dd>
          <dt>State</dt><dd>{conn.phase}{conn.rttMs ? ` · ${conn.rttMs} ms` : ''}</dd>
          <dt>Transport</dt><dd>{connection.transportName}</dd>
          <dt>Token valid until</dt><dd>{profile?.auth ? validUntilToDate(profile.auth.validUntil).toLocaleDateString() : '–'}</dd>
        </dl>
        <div className="btn-row" style={{ marginTop: 'var(--s-3)' }}>
          <button className="btn" onClick={() => connection.reconnect()}>Reconnect</button>
          <button className="btn danger" onClick={() => { void connection.logout(); nav('/login'); }} data-testid="sign-out">Sign out</button>
        </div>
      </div>
      <div className="panel">
        <h3>Safety</h3>
        <label className="row" style={{ padding: 0, minHeight: 'var(--tap)' }}>
          <span className="grow"><span className="title">Read-only mode</span><br /><span className="meta">{forced ? 'Enforced by the dev bridge' : 'Refuse every device command; charts and states keep working'}</span></span>
          <button role="switch" className="switch" aria-checked={forced || settings.readOnly} aria-label="Read-only mode" disabled={forced} onClick={() => connection.setReadOnly(!settings.readOnly)} data-testid="readonly-switch" />
        </label>
      </div>
      <div className="panel">
        <h3>Appearance</h3>
        <div className="seg" role="group" aria-label="Theme">
          {(['system', 'light', 'dark'] as const).map((t) => <button key={t} aria-pressed={theme === t} onClick={() => setTheme(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
        </div>
      </div>
      {model && (
        <div className="panel">
          <h3>Floors</h3>
          <p className="note" style={{ marginBottom: 'var(--s-3)' }}>The Miniserver has no floors. Rooms are assigned automatically from their names; change them here.</p>
          <div className="stack">
            {model.rooms.map((r) => (
              <div className="row" key={r.uuid} style={{ padding: 0, minHeight: 48 }}>
                <span className="grow">{r.name}</span>
                <select className="input" style={{ width: 130 }} aria-label={`Floor for ${r.name}`} value={settings.floorOverrides[r.uuid] ?? guessFloor(r.name)}
                  onChange={(e) => useApp.getState().setSettings({ floorOverrides: { ...settings.floorOverrides, [r.uuid]: e.target.value as FloorId } })}>
                  {FLOOR_DEFS.map((f) => <option key={f.id} value={f.id}>{f.short} {f.name}</option>)}
                </select>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="panel"><h3>Data</h3>
        <div className="btn-row"><button className="btn" onClick={() => useApp.getState().setSettings({ favourites: null, pinnedRooms: null })}>Reset Home layout</button></div>
      </div>
    </>
  );
}
