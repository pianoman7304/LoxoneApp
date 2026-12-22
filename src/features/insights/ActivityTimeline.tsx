import { useEffect, useMemo, useRef, useState } from 'react';
import { useSeries } from '../../components/ChartCard';
import type { RangeKey } from '../../app/stats/repository';
import type { Series } from '@bramasole/core/loxone/rollup';
import { type ActivityLane, type ActivityRoom, isEmptySeries } from '@bramasole/core/loxone/insights';
import { fmtDayMonth, fmtTime, fmtWeekday } from '../../lib/format/locale';

export interface Segment { x0: number; x1: number; a: number }

/** On/active segments of a step series between from and to, as fractions 0..1 of the window. Gaps (null) draw nothing. */
export function laneSegments(s: Series, from: number, to: number, scale: number): Segment[] {
  const out: Segment[] = [];
  const span = to - from || 1;
  for (let i = 0; i < s.t.length; i++) {
    const v = s.v[i];
    if (v === null || !(v > 0)) continue;
    const t0 = Math.max(from, s.t[i]);
    const t1 = Math.min(to, i + 1 < s.t.length ? s.t[i + 1] : to);
    if (t1 <= t0) continue;
    // a null point after this one ends the segment where the gap begins (withGaps put it there)
    out.push({ x0: (t0 - from) / span, x1: (t1 - from) / span, a: Math.max(0.25, Math.min(1, v / scale)) });
  }
  return out;
}

function tickLabels(range: RangeKey, from: number, to: number): { x: number; text: string }[] {
  const n = range === '1H' ? 4 : range === '24H' ? 4 : 4;
  return Array.from({ length: n + 1 }, (_, k) => {
    const t = from + ((to - from) * k) / n;
    const d = new Date(t * 1000);
    const text = range === '1H' || range === '24H' ? fmtTime(d.getTime() / 1000) : range === '7D' ? fmtWeekday(d.getTime() / 1000) : fmtDayMonth(d.getTime() / 1000);
    return { x: k / n, text };
  });
}

function Lane({ lane, range, enabled, onData }: { lane: ActivityLane; range: RangeKey; enabled: boolean; onData(key: string, hasData: boolean, win: { from: number; to: number } | null): void }) {
  const { result } = useSeries(lane.desc, range, enabled);
  const cb = useRef(onData);
  cb.current = onData;
  const empty = !!result && (result.source === 'none' || isEmptySeries(result.series));
  useEffect(() => { if (result) cb.current(lane.desc.key, !empty, { from: result.from, to: result.to }); }, [result, empty, lane.desc.key]);
  if (!result || empty) return null;
  const segs = laneSegments(result.series, result.from, result.to, lane.desc.fixedRange ? lane.desc.fixedRange[1] : 1);
  return (
    <div className="lane" data-testid="lane">
      <span className="lane-label">{lane.label}</span>
      <svg className="lane-track" viewBox="0 0 1000 14" preserveAspectRatio="none" role="img" aria-label={`${lane.label}: ${segs.length ? `${segs.length} active ${segs.length === 1 ? 'period' : 'periods'}` : 'no activity'}`}>
        <rect x="0" y="0" width="1000" height="14" rx="3" fill="var(--surface-2)" />
        {segs.map((s, i) => <rect key={i} x={s.x0 * 1000} y="0" width={Math.max(3, (s.x1 - s.x0) * 1000)} height="14" rx="3" fill="var(--chart-1)" opacity={s.a} />)}
      </svg>
    </div>
  );
}

/** One card per room with a lane per activity series (lights, windows, blinds, motion, alarm): timelines, not 37 charts (P1-1d). */
export function ActivityTimeline({ room, range, onEmpty, hidden }: { room: ActivityRoom; range: RangeKey; onEmpty(roomId: string, empty: boolean): void; hidden: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [data, setData] = useState<Record<string, boolean>>({});
  const [win, setWin] = useState<{ from: number; to: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setVisible(true); io.disconnect(); } }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const lanes = room.lanes;
  const known = lanes.every((l) => l.desc.key in data);
  const any = lanes.some((l) => data[l.desc.key]);
  useEffect(() => { if (known) onEmpty(room.id, !any); }, [known, any, room.id, onEmpty]);
  const ticks = useMemo(() => (win ? tickLabels(range, win.from, win.to) : []), [win, range]);
  return (
    <div className="chart-card timeline-card" ref={ref} data-testid="timeline-card" data-room={room.title} hidden={hidden}>
      <header><div><span className="t">{room.title}</span></div></header>
      <div className="lanes">
        {lanes.map((l) => <Lane key={l.desc.key} lane={l} range={range} enabled={visible} onData={(k, has, w) => { setData((d) => (d[k] === has ? d : { ...d, [k]: has })); if (w) setWin((cur) => cur ?? w); }} />)}
      </div>
      {win && any && <div className="lane lane-axis-row" aria-hidden="true"><span /><div className="lane-axis">{ticks.map((t) => <span key={t.x} style={{ left: `${t.x * 100}%` }}>{t.text}</span>)}</div></div>}
    </div>
  );
}
