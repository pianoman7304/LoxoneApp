import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { ConnectionBanner } from './ConnectionBanner';
import { ConfirmHost } from './Confirm';
import { EdgeSwipeBack } from './EdgeSwipeBack';
import { VisuPasswordSheet } from './VisuPasswordSheet';
import { Icon, type UiIcon } from './Icon';

export const TABS: { to: string; label: string; icon: UiIcon; end?: boolean }[] = [
  { to: '/', label: 'Home', icon: 'home', end: true },
  { to: '/rooms', label: 'Rooms', icon: 'rooms' },
  { to: '/insights', label: 'Insights', icon: 'insights' },
  { to: '/house', label: 'House', icon: 'house' },
  { to: '/search', label: 'Search', icon: 'search' },
];

export function Shell() {
  const toasts = useApp((s) => s.toasts);
  const statesReady = useApp((s) => s.statesReady); // review shots wait for it (R4-18)
  const loc = useLocation();
  void loc;
  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Main">
        <div className="brand"><span className="brand-mark"><Icon name="home" /></span>Loxone Home</div>
        <nav className="stack" aria-label="Sections">
          {TABS.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.end} replace className="side-link"><Icon name={t.icon} />{t.label}</NavLink>
          ))}
        </nav>
        <div className="spacer" />
        <NavLink to="/settings" className="side-link"><Icon name="settings" />Settings</NavLink>
      </aside>
      <main className="main" id="main" data-states={statesReady ? 'ready' : 'waiting'}>
        <ConnectionBanner />
        <Outlet />
      </main>
      <nav className="tabbar" aria-label="Sections">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} replace className="tab" aria-label={t.label}><Icon name={t.icon} /><span>{t.label}</span></NavLink>
        ))}
      </nav>
      <EdgeSwipeBack />
      <VisuPasswordSheet />
      <ConfirmHost />
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className="toast" data-kind={t.kind} role="status">{t.text}</div>)}
      </div>
    </div>
  );
}
