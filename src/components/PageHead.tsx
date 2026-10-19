import { Link } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { ConnectionChip } from './ConnectionBanner';
import { Icon } from './Icon';

/**
 * Top-level pages get a large title. Detail pages (`back`) get a compact sticky header with the back link and
 * the title, so the way back is always on screen (F11); `sub` moves to a line under it.
 */
export function PageHead({ title, sub, back, avatar = true }: { title: string; sub?: React.ReactNode; back?: { to: string; label: string }; avatar?: boolean }) {
  const user = useApp((s) => s.profile?.user ?? '?');
  if (back) {
    return (
      <>
        <header className="page-head compact" data-testid="page-head">
          <Link to={back.to} className="back" aria-label={`Back to ${back.label}`}><Icon name="back" /><span className="back-label">{back.label}</span></Link>
          <h1>{title}</h1>
          <span className="head-spacer" aria-hidden="true" />
        </header>
        {sub && <div className="head-sub">{sub}</div>}
      </>
    );
  }
  return (
    <header className="page-head" data-testid="page-head">
      <h1>{title}{sub && <span className="sub">{sub}</span>}</h1>
      <span className="hide-sm"><ConnectionChip /></span>
      {avatar && <Link to="/settings" className="icon-btn" aria-label="Settings"><span className="avatar">{user.slice(0, 1).toUpperCase()}</span></Link>}
    </header>
  );
}
