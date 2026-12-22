import { useNavigate } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { connection } from '../app/connection';
import { PageHead } from '../components/PageHead';
import { validUntilToDate } from '@bramasole/core/loxone/auth';
import { useHouseMapping, setFloor } from '../app/house';
import { FloorPicker } from '../components/FloorPicker';
import { resolveFloor } from '@bramasole/core/loxone/floors';
import { isValidTimeZone } from '@bramasole/core/loxone/tz';
import { fencFallbackAllowed } from '@bramasole/core/loxone/session';
import { fmtDate } from '../lib/format/locale';
import { displayRoomName } from '@bramasole/core/house/names';

const TOKEN_EXCHANGE = {
  encrypted: 'encrypted',
  'not-encrypted': 'not encrypted (approved by you, the Miniserver did not do fenc)',
  tls: 'over TLS',
  unknown: 'none in this session (stored token in use)',
} as const;

export function Settings() {
  const { profile, settings, bridge, conn, model } = useApp();
  const nav = useNavigate();
  const { levels } = useHouseMapping();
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
          <dt>Token exchange</dt><dd data-testid="token-exchange">{TOKEN_EXCHANGE[conn.tokenExchange ?? 'unknown']}</dd>
          <dt>Unencrypted fallback</dt>
          <dd data-testid="fenc-fallback">
            {!profile ? '–' : profile.tls || !fencFallbackAllowed(profile) ? 'Not available (only plain ws:// on a private address)'
              : settings.fencFallback?.[profile.host] === 'approved' ? 'Approved for this Miniserver'
                : settings.fencFallback?.[profile.host] === 'declined' ? 'Declined for this Miniserver' : 'Not needed so far (you are asked if fenc fails)'}
            {profile && settings.fencFallback?.[profile.host] && <> <button className="btn" style={{ minHeight: 32, padding: '0 var(--s-3)' }} onClick={() => connection.setFencFallback(profile.host, null)} data-testid="fenc-revoke">{settings.fencFallback[profile.host] === 'approved' ? 'Revoke' : 'Ask again'}</button></>}
          </dd>
          <dt>Token valid until</dt><dd>{profile?.auth ? fmtDate(validUntilToDate(profile.auth.validUntil).getTime() / 1000) : '–'}</dd>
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
        <h3>Advanced</h3>
        <label className="row" style={{ padding: 0, minHeight: 'var(--tap)' }}>
          <span className="grow"><span className="title">Expert details</span><br /><span className="meta">Show control types and raw states on device pages</span></span>
          <button role="switch" className="switch" aria-checked={!!settings.expertDetails} aria-label="Expert details" onClick={() => useApp.getState().setSettings({ expertDetails: !settings.expertDetails })} data-testid="expert-switch" />
        </label>
      </div>
      <div className="panel">
        <h3>Miniserver clock</h3>
        <p className="note" style={{ marginBottom: 'var(--s-3)' }}>Statistics are stamped with the Miniserver's local time and daily totals start at its midnight. Use the time zone set in Loxone Config.</p>
        <div className="field">
          <label htmlFor="tz">Time zone (IANA)</label>
          <input id="tz" className="input" list="tz-list" defaultValue={settings.miniserverTz} autoCapitalize="none" autoCorrect="off" spellCheck={false}
            aria-invalid={!isValidTimeZone(settings.miniserverTz)} data-testid="tz-input"
            onChange={(e) => { const v = e.target.value.trim(); if (isValidTimeZone(v)) useApp.getState().setSettings({ miniserverTz: v }); }} />
          <datalist id="tz-list">{['Europe/Zurich', 'Europe/Berlin', 'Europe/Vienna', 'Europe/Rome', 'Europe/Paris', 'Europe/London', 'UTC'].map((z) => <option key={z} value={z} />)}</datalist>
          <span className="note">Default Europe/Zurich. Changes apply to the next chart load.</span>
        </div>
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
          <p className="note" style={{ marginBottom: 'var(--s-3)' }}>The Miniserver has no floors. They come from your choice here, otherwise from the House model, otherwise from the room name.</p>
          <div className="stack">
            {model.rooms.map((r) => {
              const res = resolveFloor(r, { overrides: settings.floorOverrides, levels });
              return (
                <div className="assign-row" key={r.uuid}>
                  <span className="title" lang="de">{displayRoomName(r.name)}<span className="meta"> · {res.source === 'override' ? 'your choice' : res.source === 'model' ? 'from house model' : res.source === 'hint' ? 'from name' : 'not assigned'}</span></span>
                  <FloorPicker value={res.source === 'none' ? null : res.id} label={`Floor for ${displayRoomName(r.name)}`} onChange={(f) => setFloor(r.uuid, f)} />
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div className="panel"><h3>Data</h3>
        <div className="btn-row"><button className="btn" onClick={() => useApp.getState().setSettings({ favourites: null, pinnedRooms: null })}>Reset Home layout</button></div>
      </div>
    </>
  );
}
