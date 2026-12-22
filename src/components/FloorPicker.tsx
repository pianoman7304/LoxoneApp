import { FLOOR_DEFS, type FloorId } from '@bramasole/core/loxone/floors';

const OPTIONS = FLOOR_DEFS.filter((f) => f.id !== 'OTHER');

/** Segmented floor choice, full width (replaces the native <select>, which truncated on phones). */
export function FloorPicker({ value, label, onChange }: { value: FloorId | null; label: string; onChange(f: FloorId): void }) {
  return (
    <div className="seg seg-full" role="group" aria-label={label}>
      {OPTIONS.map((f) => (
        <button key={f.id} aria-pressed={value === f.id} onClick={() => onChange(f.id)} title={f.name}>{f.short}</button>
      ))}
    </div>
  );
}
