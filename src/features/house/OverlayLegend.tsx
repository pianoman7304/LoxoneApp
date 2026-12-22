import { type HouseMode, legendFor } from '@bramasole/core/house/overlay';
import { TINT_VAR } from './useHouse';

/** Legend inside the stage (a one-line chip row at the bottom): every swatch has text, nothing relies on colour alone. */
export function OverlayLegend({ mode, legendRef }: { mode: HouseMode; legendRef?: React.Ref<HTMLDivElement> }) {
  const l = legendFor(mode);
  return (
    <div className="legend stage-legend chips-scroll" ref={legendRef} role="group" aria-label={`Legend: ${l.title}`} title={l.note} data-testid="legend">
      <span className="legend-title">{l.title}</span>
      {l.items.map((i) => i.kind === 'heading'
        ? <span key={`h-${i.label}`} className="legend-title legend-sub">{i.label}</span>
        : (
          <span key={`${i.token}-${i.label}`} className="legend-item" data-kind={i.kind ?? 'fill'}>
            <span className="swatch" data-none={i.token === 'none' ? 'true' : undefined} data-outline={i.kind === 'outline' ? 'true' : undefined}
              style={i.token === 'none' ? undefined : i.kind === 'outline' ? { borderColor: `var(${TINT_VAR[i.token]})` } : { background: `var(${TINT_VAR[i.token]})` }} aria-hidden="true" />
            {i.label}
          </span>
        ))}
    </div>
  );
}
