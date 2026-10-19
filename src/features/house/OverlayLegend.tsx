import { type HouseMode, legendFor } from '../../lib/house/overlay';
import { TINT_VAR } from './useHouse';

/** Legend below the plan / canvas: every swatch has text, nothing relies on colour alone. */
export function OverlayLegend({ mode }: { mode: HouseMode }) {
  const l = legendFor(mode);
  return (
    <div className="legend" role="group" aria-label={`Legend: ${l.title}`} data-testid="legend">
      <span className="legend-title">{l.title}</span>
      {l.items.map((i) => (
        <span key={`${i.token}-${i.label}`} className="legend-item">
          <span className="swatch" data-none={i.token === 'none' ? 'true' : undefined} style={i.token === 'none' ? undefined : { background: `var(${TINT_VAR[i.token]})` }} aria-hidden="true" />
          {i.label}
        </span>
      ))}
    </div>
  );
}
