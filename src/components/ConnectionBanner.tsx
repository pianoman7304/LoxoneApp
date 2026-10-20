import { useEffect, useRef, useState } from 'react';
import { connection } from '../app/connection';
import { useApp } from '../app/appStore';
import { Link } from 'react-router-dom';

export function ago(ms: number | undefined, now: number): string {
  if (!ms) return 'never';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

function useNow(everyMs = 5000): number {
  const [n, setN] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setN(Date.now()), everyMs); return () => clearInterval(t); }, [everyMs]);
  return n;
}

const TEXT: Record<string, string> = {
  idle: 'Not connected',
  connecting: 'Connecting…',
  authenticating: 'Signing in…',
  loading: 'Loading your home…',
  degraded: 'Connection is unstable',
  offline: 'Offline',
  'needs-login': 'Sign-in required',
  blocked: 'Access blocked',
};

/** Truthful connection state: nothing is shown while healthy, otherwise what is wrong and how old the data is. */
export function ConnectionBanner() {
  const conn = useApp((s) => s.conn);
  const stale = useApp((s) => s.stale);
  const snapshotAt = useApp((s) => s.snapshotAt);
  const now = useNow();
  const ref = useRef<HTMLDivElement>(null);
  const visible = !(conn.phase === 'connected' && !stale);
  // the sticky page header sits below the banner: publish its height as --banner-h
  useEffect(() => {
    const root = document.documentElement;
    const el = ref.current;
    if (!visible || !el) { root.style.setProperty('--banner-h', '0px'); return; }
    const set = () => root.style.setProperty('--banner-h', `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => { ro.disconnect(); root.style.setProperty('--banner-h', '0px'); };
  }, [visible]);
  if (!visible) return null;
  const last = conn.lastUpdate ?? (stale ? snapshotAt ?? undefined : undefined);
  const retry = conn.reconnectInMs ? ` · retrying in ${Math.ceil(conn.reconnectInMs / 1000)} s` : '';
  return (
    <div className="banner" ref={ref} data-phase={conn.phase} role="status" data-testid="connection-banner">
      <span className="dot" />
      <span className="grow">
        <b>{TEXT[conn.phase] ?? conn.phase}</b>
        {conn.detail && conn.phase !== 'connecting' ? ` – ${conn.detail}` : ''}
        {stale || conn.phase !== 'connected' ? <> · {last ? `showing data from ${ago(last, now)}` : 'no data yet'}{retry}</> : null}
      </span>
      {conn.phase === 'needs-login' ? <Link to="/login" className="btn" style={{ minHeight: 44 }}>Sign in</Link>
        : conn.phase === 'offline' || conn.phase === 'degraded' ? <button onClick={() => connection.reconnect()}>Retry</button> : null}
    </div>
  );
}

export function ConnectionChip() {
  const conn = useApp((s) => s.conn);
  const now = useNow();
  const label = conn.phase === 'connected' ? (conn.rttMs ? `Live · ${conn.rttMs} ms` : 'Live') : (TEXT[conn.phase] ?? conn.phase);
  void now;
  return <span className="conn-chip" data-phase={conn.phase} data-testid="conn-chip"><span className="dot" />{label}</span>;
}
