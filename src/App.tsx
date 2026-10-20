import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useApp } from './app/appStore';
import { connection } from './app/connection';
import { Shell } from './components/Shell';
import { DevicePage } from './features/DevicePage';
import { Home } from './features/Home';
import { Login } from './features/Login';
import { RoomPage, Rooms } from './features/Rooms';
import { Search } from './features/Search';
import { Settings } from './features/Settings';

// The House tab (plan, mapping, overlays) is loaded on demand; the 3D scene is a further chunk inside it.
// Insights (charts, energy) is loaded on demand too
const Insights = lazy(() => import('./features/Insights').then((m) => ({ default: m.Insights })));
const House = lazy(() => import('./features/house/House').then((m) => ({ default: m.House })));
const RoomMapping = lazy(() => import('./features/house/RoomMapping').then((m) => ({ default: m.RoomMapping })));

function Splash({ text }: { text: string }) {
  return <div className="splash" data-testid="splash"><div><div className="spinner" /><p>{text}</p></div></div>;
}

export function App() {
  const booted = useApp((s) => s.booted);
  const profile = useApp((s) => s.profile);
  const model = useApp((s) => s.model);
  const phase = useApp((s) => s.conn.phase);
  const theme = useApp((s) => s.settings.theme);

  useEffect(() => { void connection.boot(); }, []);
  useEffect(() => { if (theme === 'system') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', theme); }, [theme]);

  if (!booted) return <Splash text="Starting…" />;
  if (!profile) return <Routes><Route path="*" element={<Login />} /></Routes>;
  if (phase === 'needs-login' && !model) return <Routes><Route path="*" element={<Login />} /></Routes>;
  if (!model) return <Splash text={phase === 'offline' ? 'Cannot reach the Miniserver. Retrying…' : 'Connecting to your Miniserver…'} />;
  return (
    <Routes>
      <Route path="/login" element={phase === 'needs-login' ? <Login /> : <Navigate to="/" replace />} />
      <Route element={<Shell />}>
        <Route index element={<Home />} />
        <Route path="rooms" element={<Rooms />} />
        <Route path="rooms/:roomId" element={<RoomPage />} />
        <Route path="device/:id" element={<DevicePage />} />
        <Route path="insights" element={<Suspense fallback={<div className="skeleton house-skeleton" />}><Insights /></Suspense>} />
        <Route path="house" element={<Suspense fallback={<div className="skeleton house-skeleton" />}><House /></Suspense>} />
        <Route path="house/map" element={<Suspense fallback={<div className="skeleton house-skeleton" />}><RoomMapping /></Suspense>} />
        <Route path="search" element={<Search />} />
        <Route path="settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
