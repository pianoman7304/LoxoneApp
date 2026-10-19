import { type HouseMode, legendFor } from '../../lib/house/overlay';
import { TINT_VAR } from './useHouse';

/** Legend inside the stage (a one-line chip row at the bottom): every swatch has text, nothing relies on colour alone. */
export function OverlayLegend({ mode, legendRef }: { mode: HouseMode; legendRef?: React.Ref<HTMLDivElement> }) {
  const l = legendFor(mode);
  return (
    <div className="legend stage-legend chips-scroll" ref={legendRef} role="group" aria-label={`Legend: ${l.title}`} title={l.note} data-testid="legend">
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
