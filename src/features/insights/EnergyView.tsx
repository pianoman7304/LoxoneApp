import { useEffect, useMemo, useState } from 'react';
import { connection } from '../../app/connection';
import { useApp } from '../../app/appStore';
import type { RangeKey, SeriesResult } from '../../app/stats/repository';
import { Chart } from '../../components/Chart';
import { ChartCard } from '../../components/ChartCard';
import { fmtTime } from '../../lib/format/locale';
import type { ChartLine } from '../../lib/chart/chartData';
import { energyMeters, kwhFormat, lastBucketOpen, selfSufficiency, sumSeries, sumSince } from '@bramasole/core/loxone/energy';
import { formatValue } from '@bramasole/core/loxone/format';
import type { SeriesDescriptor } from '@bramasole/core/loxone/statistics';
import { addLocalDays, startOfLocalDay, startOfLocalMonth } from '@bramasole/core/loxone/tz';

/** Loads the series of several descriptors for a range (re-loads when the connection comes back). */
function useResults(descs: SeriesDescriptor[], range: RangeKey): (SeriesResult | null)[] {
  const online = useApp((s) => s.conn.phase === 'connected' || s.conn.phase === 'degraded');
  const [res, setRes] = useState<(SeriesResult | null)[]>([]);
  const key = descs.map((d) => d.key).join('|');
  useEffect(() => {
    let off = false;
    void Promise.all(descs.map((d) => connection.stats.getSeries(d, range).catch(() => null))).then((r) => { if (!off) setRes(r); });
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, range, online]);
  return res;
}

/** the Miniserver's German state names, in the UI's language (R4-14): "Leistung" is Power, "Produktion" Production */
const enLabel = (l: string): string => (/^leistung$/i.test(l) ? 'Power' : /^(produktion|erzeugung)$/i.test(l) ? 'Production' : /^verbrauch$/i.test(l) ? 'Consumption' : l);

const series = (r: (SeriesResult | null)[]) => sumSeries(r.flatMap((x) => (x ? [x.series] : [])));
const kwh = (v: number) => formatValue(v, kwhFormat(v)).text;

function Tile({ group, label, value, sub, testId, tone }: { group: string; label: string; value: string; sub?: string; testId: string; tone?: 'pv' | 'cons' | 'grid' }) {
  return <div className="energy-tile" data-tone={tone} data-testid={testId}><span className="grp">{group}</span><span className="lbl">{label}</span><b className="num">{value}</b>{sub && <span className="sub">{sub}</span>}</div>;
}

/**
 * Energy (P1-4): semantic colours (production yellow-green, consumption blue, grid grey), totals of today and this month marked
 * "so far", self-sufficiency, production and consumption on one chart with local-day bars, kWh with decimals.
 */
export function EnergyView({ range }: { range: RangeKey }) {
  const model = useApp((s) => s.model)!;
  const tz = useApp((s) => s.settings.miniserverTz);
  const meters = useMemo(() => energyMeters(model), [model]);
  const cons24 = useResults(meters.consumption, '24H'), prod24 = useResults(meters.production, '24H');
  const cons30 = useResults(meters.consumption, '30D'), prod30 = useResults(meters.production, '30D');
  const consR = useResults(meters.consumption, range), prodR = useResults(meters.production, range);
  const now = Math.floor(Date.now() / 1000);
  const today0 = startOfLocalDay(now, tz), month0 = startOfLocalMonth(now, tz);
  void addLocalDays;
  const c24 = series(cons24), p24 = series(prod24), c30 = series(cons30), p30 = series(prod30), cR = series(consR), pR = series(prodR);
  const todayCons = sumSince(c24, today0), todayProd = sumSince(p24, today0);
  const monthCons = sumSince(c30, month0), monthProd = sumSince(p30, month0);
  const self = selfSufficiency(cR, pR);
  const open = lastBucketOpen(cR.t, now);
  const first = consR.find((r) => r) ?? prodR.find((r) => r);
  const maxV = Math.max(0, ...cR.v, ...pR.v);
  const fmt = kwhFormat(maxV);
  const lines = useMemo<ChartLine[]>(() => {
    const out: ChartLine[] = [];
    if (cR.t.length) out.push({ series: { t: cR.t, v: cR.v, bars: true, open }, label: 'Consumption', color: 'energy-cons', gapSec: 86400 * 400 });
    if (pR.t.length) out.push({ series: { t: pR.t, v: pR.v, bars: true, open }, label: 'Production', color: 'energy-pv', gapSec: 86400 * 400, hold: false });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cR.t.join(), cR.v.join(), pR.t.join(), pR.v.join(), open]);
  // the x window is whole buckets: from the first bucket to the last one (no clipped sliver at the left, no empty slot at the right)
  const bucketTimes = [...cR.t, ...pR.t];
  const span = bucketTimes.length ? { from: Math.min(...bucketTimes), to: Math.max(...bucketTimes) } : null;

  if (!meters.consumption.length && !meters.production.length && !meters.power.length) return <div className="empty"><h3>No energy meters</h3><p>Meters with statistics show up here automatically.</p></div>;
  return (
    <div data-testid="energy">
      <div className="energy-tiles">
        <Tile testId="energy-today" group="Today" label="Consumed so far" tone="cons" value={kwh(todayCons)} sub={meters.production.length ? `${kwh(todayProd)} produced` : undefined} />
        <Tile testId="energy-month" group="This month" label="Consumed so far" tone="cons" value={kwh(monthCons)} sub={meters.production.length ? `${kwh(monthProd)} produced` : undefined} />
        {meters.production.length > 0 && <Tile testId="energy-self" group={`Range ${range}`} label="Self-sufficiency" tone="pv" value={self === null ? '–' : `about ${Math.round(self * 100)} %`} sub={open ? 'in the selected range, incl. the running period' : 'in the selected range'} />}
      </div>
      <div className="chart-card" data-testid="energy-chart" data-open={open ? 'true' : undefined}>
        <header>
          <div><span className="t">Production and consumption</span><div className="s">kWh per {range === '1H' || range === '24H' || range === '7D' ? 'hour' : 'day'}{open ? ` · latest bar is partial (so far, ${fmtTime(now)})` : ''}</div></div>
        </header>
        <div className="legend-chips"><span><span className="lg-line" style={{ background: 'var(--energy-cons)' }} />Consumption</span>{meters.production.length > 0 && <span><span className="lg-line" style={{ background: 'var(--energy-pv)' }} />Production</span>}</div>
        {lines.length && first && span ? <Chart lines={lines} range={span} format={fmt} height={220} label="Production and consumption" /> : <div className="chart-empty" style={{ height: 220 }}>Loading…</div>}
        {open && <p className="chart-summary" data-testid="energy-sofar">The last bar is the running period: so far {kwh(cR.v[cR.v.length - 1] ?? 0)} consumed.</p>}
      </div>
      <h2 className="energy-h">Power now</h2>
      <div className="chart-grid">
        {meters.power.map((d, i) => <ChartCard key={d.key} desc={d} range={range} title={`${d.controlName}`} subtitle={enLabel(d.label)} link={`/device/${d.controlUuid}`} colorVar={/photovolt|solar|pv/i.test(d.controlName) ? 'energy-pv' : 'energy-cons'} colorIndex={i} />)}
      </div>
    </div>
  );
}
