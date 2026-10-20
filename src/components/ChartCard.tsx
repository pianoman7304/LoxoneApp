import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { connection } from '../app/connection';
import { makeReader, stateUuidsOf } from '../app/reader';
import { useStateVersion } from '../app/stateStore';
import { type RangeKey, type SeriesResult } from '../app/stats/repository';
import { formatValue } from '../lib/loxone/format';
import { type SeriesDescriptor, gapThresholdSec, localValue, referenceBands } from '../lib/loxone/statistics';
import { type ChartLine, chartSummary, coverageSec, isCollecting, lastPointLabel } from '../lib/chart/chartData';
import { Chart, readoutAt } from './Chart';
import { fmtDate, fmtTime } from '../lib/format/locale';
import { quantityLabel } from '../lib/loxone/insights';

export const RANGE_KEYS: RangeKey[] = ['1H', '24H', '7D', '30D', '1Y'];

export function RangeSelector({ value, onChange }: { value: RangeKey; onChange(r: RangeKey): void }) {
  return (
    <div className="seg" role="group" aria-label="Time range" data-testid="range">
      {RANGE_KEYS.map((r) => <button key={r} aria-pressed={value === r} onClick={() => onChange(r)}>{r}</button>)}
    </div>
  );
}

/** The control's current value for a series (what the hero number shows): used as the chart's "now" point. */
export function useLiveValue(desc: SeriesDescriptor): number | undefined {
  const model = useApp((s) => s.model);
  const control = model?.controls.get(desc.controlUuid);
  const uuids = useMemo(() => (control ? stateUuidsOf([control]) : []), [control]);
  const v = useStateVersion(uuids);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (model && control ? localValue(control, desc, makeReader(model)) : undefined), [model, control, desc, v]);
}

/** Live value of each series' state (the "now" column and the chart's last point), keyed by series key. */
export function useLiveValues(descs: SeriesDescriptor[]): Map<string, number | undefined> {
  const model = useApp((s) => s.model);
  const controls = useMemo(() => (model ? [...new Set(descs.map((d) => d.controlUuid))].flatMap((u) => { const c = model.controls.get(u); return c ? [c] : []; }) : []), [model, descs]);
  const uuids = useMemo(() => stateUuidsOf(controls), [controls]);
  const v = useStateVersion(uuids);
  return useMemo(() => {
    const m = new Map<string, number | undefined>();
    if (model) { const r = makeReader(model); for (const d of descs) { const c = model.controls.get(d.controlUuid); m.set(d.key, c ? localValue(c, d, r) : undefined); } }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, descs, v]);
}

export function useSeries(desc: SeriesDescriptor, range: RangeKey, enabled = true): { result: SeriesResult | null; loading: boolean } {
  const [result, setResult] = useState<SeriesResult | null>(null);
  const [loading, setLoading] = useState(true);
  const live = useLiveValue(desc);
  const liveRef = useRef(live);
  liveRef.current = live;
  const conn = useApp((s) => s.conn.phase);
  const online = conn === 'connected' || conn === 'degraded';
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setLoading(true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = (attempt: number) => {
      connection.stats.getSeries(desc, range, liveRef.current).then((r) => {
        if (cancelled) return;
        setResult(r); setLoading(false);
        // a series collected on this device may still be empty right after the app started: look again shortly
        if ((r.source === 'none' || (r.source === 'local' && r.sampleCount < 2)) && !r.error && attempt < 12) timer = setTimeout(() => run(attempt + 1), 5000);
      }).catch(() => { if (!cancelled) setLoading(false); });
    };
    run(0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [desc, range, enabled, online]);
  return { result, loading };
}

function useVisible<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [vis, setVis] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') { setVis(true); return; }
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setVis(true); io.disconnect(); } }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, vis];
}

const COLORS = ['chart-1', 'chart-2', 'chart-3'] as const;

/** "40 s", "12 min", "3 h 05 min" */
export function fmtSpan(sec: number): string {
  if (sec < 90) return `${Math.max(1, Math.round(sec))} s`;
  const m = Math.round(sec / 60);
  return m < 120 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
const fmtClock = (t: number) => fmtTime(t);

/** The note under a chart: where the data comes from. */
function SourceNote({ result, unit, range, collecting }: { result: SeriesResult; unit: string; range: RangeKey; collecting?: boolean }) {
  void range;
  return (
    <>
      {result.source === 'miniserver' && 'Miniserver statistics'}
      {result.source === 'both' && 'Miniserver statistics + collected on this device'}
      {result.source === 'local' && (collecting ? 'Collected on this device' : `Collected on this device${result.localSince ? ` since ${fmtDate(result.localSince)}` : ''}`)}
      {result.source === 'none' && (result.error ? `No data (${result.error})` : 'No data in this range')}
      {/[a-zA-Z]/.test(unit) ? ` · ${unit}` : ''}
    </>
  );
}

export function ChartCard({ desc, range, title, subtitle, link, height = 160, colorIndex = 0, colorVar, target, yRange, onResult, id, highlight, hidden }: {
  desc: SeriesDescriptor; range: RangeKey; title?: string; /** overrides the line under the title (e.g. the source control of a room sensor) */ subtitle?: string; link?: string; height?: number; colorIndex?: number;
  /** reports every loaded result (extent for the shared Y axis, emptiness for "N without data") */
  onResult?(key: string, r: SeriesResult): void;
  id?: string;
  /** CSS variable name (without --) for the primary line, e.g. the semantic energy colours */
  colorVar?: string;
  highlight?: boolean;
  /** folded away (no data in the range) but kept mounted so it keeps retrying */
  hidden?: boolean;
  /** the setpoint of this measurement: drawn as a dashed step on the same chart (P1-1a) */
  target?: SeriesDescriptor;
  yRange?: [number, number] | null;
}) {
  const [ref, visible] = useVisible<HTMLDivElement>();
  const { result, loading } = useSeries(desc, range, visible);
  const tgt = useSeries(target ?? desc, range, visible && !!target);
  const [scrub, setScrub] = useState<number | null>(null);
  const report = useRef(onResult);
  report.current = onResult;
  useEffect(() => { if (result) report.current?.(desc.key, result); }, [result, desc.key]);
  const liveNow = useLiveValue(desc);
  const roRaw = result ? readoutAt(result.series, scrub, desc.format) : null;
  // "now" is the live value, the same number the overview table shows (one source); scrubbing shows the historic point
  const ro = roRaw && scrub === null && liveNow !== undefined ? { ...roRaw, value: formatValue(liveNow, desc.format).text } : roRaw;
  const unit = formatValue(0, desc.format).unit;
  const name = title ?? desc.controlName;
  const lines = useMemo<ChartLine[] | null>(() => {
    if (!result) return null;
    const out: ChartLine[] = [{ series: result.series, label: `${name} ${desc.label}`, color: colorVar ?? COLORS[colorIndex % 3], gapSec: gapThresholdSec(desc), hold: desc.stepAfter }];
    if (target && tgt.result && tgt.result.series.t.length > 0) out.push({ series: tgt.result.series, label: target.label, color: 'chart-2', dashed: true, hold: true, gapSec: gapThresholdSec(target) });
    return out;
  }, [result, tgt.result, target, desc, name, colorIndex, colorVar]);
  // spoken/printed once and in one language: "Bad Temperature", never "Bad Temperatur" or "Temperature Temperatur"
  const qName = quantityLabel(desc);
  const summaryName = name === qName || desc.label === '' || name === desc.label ? name : `${name} ${qName}`;
  const summary = useMemo(() => (result ? chartSummary(result.series, summaryName, range, desc.format).text : ''), [result, summaryName, range, desc.format]);
  const collecting = !!result && isCollecting(result.source, result.series, { from: result.from, to: result.to });
  const noPoints = !!result && result.series.t.length === 0;
  const sumId = `cs-${desc.key.replace(/[^a-z0-9]/gi, '')}`;
  // device pages pass the control label as the title: show it once
  const qLabel = quantityLabel(desc);
  const showSub = !!subtitle || name !== qLabel;
  return (
    <div className="chart-card" ref={ref} id={id} data-testid="chart-card" data-series={desc.key} data-highlight={highlight ? 'true' : undefined} hidden={hidden}>
      <header>
        <div>
          {link ? <Link to={link} className="t">{name}</Link> : <span className="t">{name}</span>}
          {(showSub || desc.accumulated) && <div className="s">{showSub ? subtitle ?? qLabel : ''}{desc.accumulated ? `${showSub ? ' · ' : ''}per ${range === '1H' || range === '24H' ? 'hour' : 'day'}` : ''}</div>}
        </div>
        {ro && <div className="readout" aria-live="off"><b data-testid="readout-value">{ro.value}</b><span>{scrub === null ? lastPointLabel(ro.t, result!.to, fmtClock) : ro.time}</span></div>}
      </header>
      {target && tgt.result && tgt.result.series.t.length > 0 && !collecting && <div className="legend-chips" data-testid="chart-legend"><span><span className="lg-line" style={{ background: 'var(--chart-' + (colorIndex % 3 + 1) + ')' }} />{quantityLabel(desc)}</span><span><span className="lg-dash" />Target</span></div>}
      {!visible || (loading && !result) ? <div className="skeleton" style={{ height }} />
        : collecting && noPoints ? (
          <div className="chart-empty collecting" style={{ minHeight: 84 }} data-testid="chart-collecting">
            <div><b>Collecting on this device{result!.localSince ? ` since ${fmtClock(result!.localSince)}` : ''}.</b><br />The chart fills in as values change.</div>
          </div>
        )
        : lines && result ? <>
          {collecting && (
            <div className="collecting-note" data-testid="chart-collecting">
              <b>Collecting on this device{result.localSince ? ` since ${fmtClock(result.localSince)}` : ''}.</b> Only {fmtSpan(coverageSec(result.series))} so far; the dot is the latest value.
            </div>
          )}
          <Chart lines={lines} range={{ from: result.from, to: result.to }} format={desc.format} height={height} onScrub={setScrub} label={`${name} ${desc.label}`.trim()}
          yRange={yRange} fixedRange={desc.fixedRange} bands={referenceBands(desc)} describedBy={sumId} />
        </>
        : <div className="chart-empty" style={{ height }}>Could not load data</div>}
      {result && (
        <>
          {!noPoints && <p className="chart-summary" id={sumId} data-testid="chart-summary">{summary}</p>}
          <div className="chart-note" data-testid="chart-source"><SourceNote result={result} unit={unit} range={range} collecting={collecting} /></div>
        </>
      )}
    </div>
  );
}
