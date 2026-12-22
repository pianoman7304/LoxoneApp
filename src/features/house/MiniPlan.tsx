import { useMemo } from 'react';
import { type Level, type ModelRoom, levelViewBox, polygonPath } from '@bramasole/core/house/rooms';

/** A plan of one level with a room filled: the thumbnail of the mapping rows and the large plan of the link sheet. */
export function MiniPlan({ rooms, level, selectedId, large }: { rooms: ModelRoom[]; level: Level; selectedId: string; large?: boolean }) {
  const vb = useMemo(() => levelViewBox(rooms, level, 0.5), [rooms, level]);
  return (
    <svg className={large ? 'mini-plan large' : 'mini-plan'} viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} aria-hidden="true" focusable="false">
      {rooms.filter((r) => r.level === level).map((r) => (
        <path key={r.id} d={polygonPath(r.polygon)} fill={r.id === selectedId ? 'var(--accent)' : 'var(--surface-3)'} stroke="var(--plan-line)" strokeWidth={large ? 0.08 : 0.12} />
      ))}
    </svg>
  );
}
