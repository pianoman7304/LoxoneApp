import { useEffect, useState } from 'react';
import { useApp } from '../../app/appStore';
import { stateStore, useStateVersion } from '../../app/stateStore';
import type { LoxControl } from '@bramasole/core/loxone/structure';

/** Re-renders every `ms` with the current time (countdowns). */
export function useNow(ms = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

/** A 0..100 slider that shows the live state while idle and the dragged value while dragging; commits on release. */
export function SliderControl({ control, stateName, scale = 1, invert = false, onCommit, label, unit, disabled, hint }: {
  control: LoxControl; stateName: string; scale?: number; invert?: boolean; onCommit(v: number): void; label: string; unit: string; disabled?: boolean; hint?: [string, string];
}) {
  const model = useApp((s) => s.model)!;
  const uuid = model.stateUuid(control, stateName);
  const v = useStateVersion(uuid ? [uuid] : []);
  void v;
  const live = Math.round((stateStore.num(uuid) ?? 0) * scale);
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? live;
  const commit = () => { if (drag !== null) { onCommit(drag); setDrag(null); } };
  return (
    <div className="field">
      <label htmlFor={`sl-${control.uuidAction}-${stateName}`}>{label}: <span className="num">{shown}{unit}</span></label>
      <input id={`sl-${control.uuidAction}-${stateName}`} type="range" min={0} max={100} step={1} value={shown} disabled={disabled} aria-busy={disabled || undefined} data-testid={`slider-${stateName}`}
        style={invert ? undefined : undefined}
        onChange={(e) => setDrag(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} />
      {hint && <div className="slider-hint"><span>{hint[0]}</span><span>{hint[1]}</span></div>}
    </div>
  );
}

/** A horizontal progress bar for a 0..1 position (gate, window). */
export function PositionBar({ value, label, moving, testId }: { value: number; label: string; moving?: boolean; testId?: string }) {
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div className="posbar" data-moving={moving ? 'true' : undefined} data-testid={testId}>
      <div className="posbar-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label}><div className="posbar-fill" style={{ width: `${pct}%` }} /></div>
      <div className="posbar-ends"><span>Closed</span><span className="num">{label}</span><span>Open</span></div>
    </div>
  );
}
