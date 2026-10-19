import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { connection } from '../app/connection';
import { Icon } from '../components/Icon';

export function Login() {
  const bridge = useApp((s) => s.bridge);
  const loggingIn = useApp((s) => s.loggingIn);
  const error = useApp((s) => s.loginError);
  const profile = useApp((s) => s.profile);
  const nav = useNavigate();
  const [f, setF] = useState({ host: profile?.host ?? '', port: String(profile?.port ?? 80), tls: profile?.tls ?? false, user: profile?.user ?? '', password: '', serial: profile?.serial ?? '' });
  useEffect(() => {
    if (bridge && !profile) setF((x) => ({ ...x, host: x.host || bridge.host, port: x.host ? x.port : String(bridge.port), tls: x.host ? x.tls : bridge.tls, user: x.user || bridge.user, serial: x.serial || bridge.serial }));
  }, [bridge, profile]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    await connection.login({ host: f.host.trim(), port: Number(f.port) || 80, tls: f.tls, user: f.user.trim(), password: f.password, serial: f.serial.trim() || undefined });
    if (useApp.getState().conn.phase === 'connected') nav('/', { replace: true });
  };

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit} data-testid="login-form">
        <span className="brand-mark" style={{ width: 48, height: 48, borderRadius: 14, background: 'var(--accent)', color: '#fff', display: 'grid', placeItems: 'center' }}><Icon name="home" size={28} /></span>
        <div><h1>Connect to your home</h1><p className="lead">Sign in to your Loxone Miniserver. Your password is only used to get an access token and is never stored.</p></div>
        <div className="field"><label htmlFor="host">Miniserver address</label><input id="host" className="input" value={f.host} onChange={set('host')} placeholder="192.168.1.10" autoCapitalize="none" autoCorrect="off" required /></div>
        <div style={{ display: 'flex', gap: 'var(--s-3)', alignItems: 'flex-end' }}>
          <div className="field" style={{ flex: 1 }}><label htmlFor="port">Port</label><input id="port" className="input" inputMode="numeric" value={f.port} onChange={set('port')} /></div>
          <label className="hit" style={{ gap: 8 }}><input type="checkbox" checked={f.tls} onChange={set('tls')} /> Use TLS (wss)</label>
        </div>
        <div className="field"><label htmlFor="user">User</label><input id="user" className="input" value={f.user} onChange={set('user')} autoCapitalize="none" autoCorrect="off" autoComplete="username" required /></div>
        <div className="field"><label htmlFor="password">Password</label><input id="password" className="input" type="password" value={f.password} onChange={set('password')} autoComplete="current-password" required /></div>
        {error && <p className="error-text" role="alert" data-testid="login-error">{error}</p>}
        <button className="btn primary" type="submit" disabled={loggingIn} data-testid="login-submit">{loggingIn ? 'Connecting…' : 'Connect'}</button>
        {bridge?.mock && <button type="button" className="btn" onClick={() => setF({ ...f, host: '127.0.0.1', port: String(bridge.port), tls: false, user: 'demo', password: 'demo' })} data-testid="use-demo">Use demo Miniserver</button>}
        {bridge?.readOnly && <p className="note">Dev bridge is in read-only mode: device commands are blocked.</p>}
      </form>
    </div>
  );
}
