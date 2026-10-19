import { Link } from 'react-router-dom';
import { PageHead } from '../components/PageHead';
import { Icon } from '../components/Icon';

/** Placeholder: the 3D model (public/models/bramasole/*.glb + rooms mapping) is produced separately. */
export function House() {
  return (
    <>
      <PageHead title="House" sub="Interactive 3D view" />
      <div className="house-stage" data-testid="house-placeholder">
        <div>
          <Icon name="house" size={44} />
          <h2>3D house coming soon</h2>
          <p>Tap a room in 3D to open it, peel floors apart and see lights, climate and shading at a glance. Until then the room list works as your map.</p>
          <p style={{ marginTop: 'var(--s-4)' }}><Link to="/rooms" className="btn primary">Browse rooms</Link></p>
        </div>
      </div>
    </>
  );
}
