import { Link } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { ConnectionChip } from './ConnectionBanner';
import { Icon } from './Icon';

export function PageHead({ title, sub, back, avatar = true }: { title: string; sub?: React.ReactNode; back?: { to: string; label: string }; avatar?: boolean }) {
  const user = useApp((s) => s.profile?.user ?? '?');
  return (
    <>
      {back && <Link to={back.to} className="back" style={{ marginTop: 'calc(var(--s-3) + env(safe-area-inset-top))' }}><Icon name="back" />{back.label}</Link>}
      <header className="page-head" style={back ? { paddingTop: 0, position: 'static' } : undefined}>
        <h1>{title}{sub && <span className="sub">{sub}</span>}</h1>
        {!back && <span className="hide-sm"><ConnectionChip /></span>}
        {avatar && <Link to="/settings" className="icon-btn" aria-label="Settings"><span className="avatar">{user.slice(0, 1).toUpperCase()}</span></Link>}
      </header>
    </>
  );
}
