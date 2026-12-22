import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { connection } from '../app/connection';
import { makeReader, stateUuidsOf } from '../app/reader';
import { useStateVersion } from '../app/stateStore';
import { type RangeKey, type SeriesResult } from '../app/stats/repository';
import { formatValue } from '@bramasole/core/loxone/format';
import { type SeriesDescriptor, gapThresholdSec, localValue, referenceBands } from '@bramasole/core/loxone/statistics';
import { type ChartLine, chartSummary, coverageSec, isCollecting } from '../lib/chart/chartData';
import { digitalWords, fmtSpan, nowView } from '../lib/chart/readout';
import { Chart, readoutAt } from './Chart';
import { fmtDate, fmtTime } from '../lib/format/locale';
import { quantityLabel } from '@bramasole/core/loxone/insights';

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

/** a card that is still collecting draws a compact strip, not 300 pt of empty grid (P1-1e) */
const COLLECTING_STRIP = 64;
const COLORS = ['chart-1', 'chart-2', 'chart-3'] as const;

export { fmtSpan };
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
  const phase = useApp((st) => st.conn.phase);
  const stale = useApp((st) => st.stale);
  const words = useMemo(() => digitalWords(desc.label), [desc.label]);
  // ONE "now" per card (P0-2): the live value when the link is live (connected, not a cached snapshot), else the last point with its own time.
  // The header and the summary sentence both print this NowView, so they cannot disagree.
  const isLive = (phase === 'connected' || phase === 'degraded') && !stale;
  const nv = useMemo(() => (result ? nowView({ series: result.series, live: liveNow, isLive, format: desc.format, digital: !!result.series.digital, words, clock: fmtClock }) : null), [result, liveNow, isLive, desc.format, words]);
  const roScrub = result && scrub !== null ? readoutAt(result.series, scrub, desc.format, words) : null;
  const unit = formatValue(0, desc.format).unit;
  const name = title ?? desc.controlName;
  // the setpoint (P1-2, R4-05): the Miniserver's own target series when it covers real time, otherwise the CURRENT target as a horizontal dashed
  // reference line across the window ("Target 21.5°": honest, it is the current target and not history). It is part of the y range.
  const collecting = !!result && isCollecting(result.source, result.series, { from: result.from, to: result.to });
  const targetNow = useLiveValue(target ?? desc);
  const tgtCollecting = !tgt.result || isCollecting(tgt.result.source, tgt.result.series, { from: tgt.result.from, to: tgt.result.to });
  const targetLine = useMemo<{ series: SeriesResult['series']; current: number | undefined; history: boolean } | null>(() => {
    if (!target || !result || collecting) return null; // a collecting card is a compact strip: no reference line
    if (tgt.result && tgt.result.series.t.length > 1 && !tgtCollecting) return { series: tgt.result.series, current: targetNow, history: true };
    if (targetNow === undefined || !Number.isFinite(targetNow)) return null;
    return { series: { t: [result.from, result.to], v: [targetNow, targetNow], step: true }, current: targetNow, history: false };
  }, [target, result, collecting, tgt.result, tgtCollecting, targetNow]);
  // the target is always on the axis, also on a shared scale (P1-2)
  const effYRange = useMemo<[number, number] | null | undefined>(() => (yRange && targetLine?.current !== undefined ? [Math.min(yRange[0], targetLine.current - 0.2), Math.max(yRange[1], targetLine.current + 0.2)] : yRange), [yRange, targetLine]);
  const lines = useMemo<ChartLine[] | null>(() => {
    if (!result) return null;
    const out: ChartLine[] = [{ series: result.series, label: `${name} ${desc.label}`, color: colorVar ?? COLORS[colorIndex % 3], gapSec: gapThresholdSec(desc), hold: desc.stepAfter }];
    if (target && targetLine) out.push({ series: targetLine.series, label: target.label, color: 'chart-2', dashed: true, hold: true, gapSec: targetLine.history ? gapThresholdSec(target) : Number.MAX_SAFE_INTEGER });
    return out;
  }, [result, targetLine, target, desc, name, colorIndex, colorVar]);
  // spoken/printed once and in one language: "Bad Temperature", never "Bad Temperatur" or "Temperature Temperatur"
  const qName = quantityLabel(desc);
  const summaryName = name === qName || desc.label === '' || name === desc.label ? name : `${name} ${qName}`;
  const noPoints = !!result && result.series.t.length === 0;
  const summary = useMemo(() => (result ? chartSummary(result.series, summaryName, range, desc.format, { now: nv, words, collecting: collecting ? { since: result.localSince ? fmtClock(result.localSince) : undefined } : null }).text : ''), [result, summaryName, range, desc.format, nv, words, collecting]);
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
        {(roScrub ?? nv) && <div className="readout" aria-live="off"><b data-testid="readout-value">{roScrub ? roScrub.value : nv!.value}</b><span data-testid="readout-stamp">{roScrub ? roScrub.time : nv!.stamp}</span></div>}
      </header>
      {target && targetLine && !collecting && lines && lines.length > 1 && <div className="legend-chips" data-testid="chart-legend"><span><span className="lg-line" style={{ background: 'var(--chart-' + (colorIndex % 3 + 1) + ')' }} />{quantityLabel(desc)}</span><span data-testid="target-label"><span className="lg-dash" />{targetLine.history ? 'Target' : 'Target now'}{targetLine.current !== undefined ? ` ${formatValue(targetLine.current, target.format).text}` : ''}</span></div>}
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
          <Chart lines={lines} range={{ from: result.from, to: result.to }} format={desc.format} height={collecting ? Math.min(height, COLLECTING_STRIP) : height} onScrub={setScrub} label={`${name} ${desc.label}`.trim()}
          yRange={effYRange} fixedRange={desc.fixedRange} bands={referenceBands(desc)} describedBy={sumId} />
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
