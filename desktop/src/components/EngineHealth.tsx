import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Entry } from '../library';
import { bankPairs, healthOf, metricsSeen, ticks, trend, type TrendPoint, type Weather } from '../health';
import type { Units } from '../units';
import { prefs } from '../platform';
import type { TripHealth } from '@core/domain/health/analyze';
import { alertRegimes, becauseText, compareTags, GUARD_STATE, guardrailName, heatLines, learningText, LEVEL_LABEL, levelCounts, metricText, replayHealth, shownGuardrails, sigmaText, TREND_ARROW, type HealthLevel, type Verdict } from '@core/domain/health/evaluate';
import { METRIC_BY_ID, type MetricDef } from '@core/domain/health/metrics';
import { REGIME_LABEL, REGIMES, type Regime } from '@core/domain/health/regime';
import { CHANNEL_IDS, CHANNELS, DOMAIN_LABEL, DOMAINS, healthText, type ChannelId } from '@core/domain/health/schema';

/** validated on #0d1117: dataviz validate_palette (CVD ΔE 26.8, contrast ≥ 3:1) */
const B1 = '#3987e5', B2 = '#d95926';
const LEVEL_COLOR: Record<HealthLevel, string> = { ok: '#3ddc97', watch: '#FFB020', inspect: '#ff5c61' };
const LEVEL_MARK: Record<HealthLevel, string> = { ok: '●', watch: '◆', inspect: '▲' };
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const when = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const cache = new Map<string, TripHealth | null>();
/** Records for every real trip; older trips are analysed one per tick so the tab opens at once. */
function useRecords(entries: Entry[]) {
  const [, bump] = useState(0);
  const jobs = useMemo(() => entries.filter((e) => e.origin !== 'demo' && !e.conflict).map((e) => ({ k: `${e.bundle.tripUuid}:${e.bundle.checksum.value}`, b: e.bundle })), [entries]);
  const left = jobs.filter((j) => !cache.has(j.k));
  const next = left[0];
  useEffect(() => {
    if (!next) return;
    const h = setTimeout(() => {
      const until = performance.now() + 40;
      for (const j of left) { try { cache.set(j.k, healthOf(j.b)); } catch { cache.set(j.k, null); } if (performance.now() > until) break; }
      bump((n) => n + 1);
    }, 0);
    return () => clearTimeout(h);
  }, [next?.k]); // eslint-disable-line react-hooks/exhaustive-deps
  const sig = left.length ? null : jobs.map((j) => j.k).join();
  const done = useMemo(() => {
    if (sig == null) return null;
    const recs = jobs.map((j) => cache.get(j.k)).filter((x): x is TripHealth => !!x).sort((a, b) => a.at - b.at);
    const { state, verdicts } = replayHealth(recs);
    return { state, trips: recs.map((trip, i) => ({ trip, verdict: verdicts[i] })) };
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  return { done, progress: { done: jobs.length - left.length, of: jobs.length } };
}

function useSaved<T>(key: string, init: T): [T, (v: T) => void] {
  const [v, set] = useState<T>(() => prefs.get(`health.${key}`, init));
  return [v, (x) => { set(x); prefs.set(`health.${key}`, x); }];
}

export function EngineHealth({ entries, units, openTrip }: { entries: Entry[]; units: Units; openTrip: (id: string) => void }) {
  const imp = units === 'us';
  const { done, progress } = useRecords(entries);
  const [regime, setRegime] = useSaved<Regime>('regime', 'CRUISE');
  const [metric, setMetric] = useSaved('metric', 'ltft_b1_vs_b2');
  const [pair, setPair] = useSaved('pair', 'ltft_b1_vs_b2');
  const [adjusted, setAdjusted] = useSaved('adjusted', true);
  const [weather, setWeather] = useState<Weather>('ALL');
  const [tag, setTag] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  if (!done) return <div className="empty"><p>Reading trips: {progress.done} of {progress.of}</p></div>;
  const { state, trips } = done;
  if (!trips.length) return (
    <div className="empty eh-empty">
      <p>No drives through the adapter yet</p>
      <p className="muted small">Engine Health fills in as real drives sync from the phone. Demo trips are left out, because they would teach a baseline that isn't your car.</p>
    </div>
  );
  const recs = trips.map((t) => t.trip), seen = metricsSeen(recs), pairs = bankPairs(recs);
  const m = seen.find((x) => x.id === metric) ?? seen[0], bp = pairs.find((x) => x.id === pair) ?? pairs[0];
  const tags = Object.keys(state.tags).sort((a, b) => state.tags[a].first_at - state.tags[b].first_at);
  const scope = { adjusted, tags: tag ? [tag] : null, weather };
  const cur = trips.find((t) => t.trip.trip_id === picked) ?? trips.find((t) => t.trip.trip_id === state.latest?.trip_id) ?? trips[trips.length - 1];
  const latest = state.latest, tagNow = trips[trips.length - 1].trip.mod_tag;
  const pts = m ? trend(trips, m.id, regime, scope) : [];
  return (
    <div className="scroll eh">
      <div className="eh-top">
        <div>
          <div className="eh-status"><i style={{ background: LEVEL_COLOR[latest?.level ?? 'ok'] }} />{latest ? levelCounts(latest.alerts) : 'No verdict yet'}</div>
          <div className="muted">{learningText({ trips: Math.min(15, state.tags[tagNow]?.trips ?? 0), of: 15 })} · {tagNow} · {trips.length} {trips.length === 1 ? 'drive' : 'drives'}</div>
        </div>
      </div>
      <div className="eh-filters" role="toolbar" aria-label="Filters">
        <label>Setup <select value={tag} onChange={(e) => setTag(e.target.value)}><option value="">All setups</option>{tags.map((t) => <option key={t} value={t}>{t} ({state.tags[t].trips})</option>)}</select></label>
        <label>Weather <select value={weather} onChange={(e) => setWeather(e.target.value as Weather)}><option value="ALL">Any weather</option><option value="DRY">Dry</option><option value="HUMID">Humid</option><option value="WET">Wet</option></select></label>
        <div className="seg glass" role="group" aria-label="Operating regime">{REGIMES.map((r) => <button key={r} className={regime === r ? 'on' : ''} aria-pressed={regime === r} onClick={() => setRegime(r)}>{REGIME_LABEL[r]}</button>)}</div>
        <label className="eh-check" title="Moves each reading to average conditions, using what your own drives taught about outside temperature, air pressure, boost, speed and grade"><input type="checkbox" checked={adjusted} onChange={(e) => setAdjusted(e.target.checked)} /> Adjust for weather and driving</label>
      </div>

      <div className="eh-grid"><div className="eh-col">
        <section className="panel">
          <header className="eh-h"><h4>TREND OVER DRIVES</h4>
            <select aria-label="Sensor" value={m?.id} onChange={(e) => setMetric(e.target.value)}>{groupByDomain(seen).map(([d, xs]) => <optgroup key={d} label={d}>{xs.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</optgroup>)}</select>
          </header>
          {m && <Chart name={m.label} imp={imp} metric={m} series={[{ name: m.label, color: B1, pts }]} band picked={String(cur.trip.trip_id)} onPick={setPicked} empty={`${m.label} has no ${REGIME_LABEL[regime].toLowerCase()} readings with these filters.`} />}
          <p className="muted small">Shaded band: learned normal ±2σ, known before each drive. A setup change starts a new baseline.</p>
          {m && pts.length > 0 && <TrendTable m={m} pts={pts} imp={imp} />}
        </section>

        <section className="panel">
          <header className="eh-h"><h4>BANK 1 VS BANK 2</h4>
            {pairs.length > 0 && <select aria-label="Sensor pair" value={bp.id} onChange={(e) => setPair(e.target.value)}>{pairs.map((x) => <option key={x.id} value={x.id}>{x.label.replace(' B1 − B2', '')}</option>)}</select>}
          </header>
          {bp ? <Banks def={bp} trips={trips} regime={regime} scope={scope} imp={imp} picked={String(cur.trip.trip_id)} onPick={setPicked} /> : <p className="muted">The car hasn't reported any sensor on both banks yet.</p>}
        </section>

        </div><div className="eh-col">
        <Debrief {...cur} imp={imp} openTrip={() => openTrip(String(cur.trip.trip_id))} newest={cur === trips[trips.length - 1]} />
        <Compare state={state} tags={tags} regime={regime} imp={imp} />
      </div></div>
      <Coverage recs={recs} />
    </div>
  );
}

const groupByDomain = (ms: MetricDef[]): [string, MetricDef[]][] =>
  DOMAINS.map((d) => [DOMAIN_LABEL[d], ms.filter((m) => CHANNELS[m.from[0]].domain === d)] as [string, MetricDef[]]).filter(([, x]) => x.length);

type Series = { name: string; color: string; pts: TrendPoint[] };
/** Lines over drives (evenly spaced, oldest left). One value axis; hover or arrow keys read a drive, click opens it. */
function Chart({ name, metric, series, imp, band, picked, onPick, empty, h = 230 }: { name: string; metric: MetricDef; series: Series[]; imp: boolean; band?: boolean; picked: string; onPick: (id: string) => void; empty?: string; h?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hov, setHov] = useState<number | null>(null);
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(() => setW(Math.max(260, el.clientWidth))); o.observe(el); return () => o.disconnect(); }, []);
  // every series shares one list of drives, so a drive missing on one bank leaves a gap instead of shifting the rest
  const drives = useMemo(() => { const seen = new Map<string, TrendPoint>(); for (const s of series) for (const p of s.pts) if (!seen.has(String(p.trip.trip_id))) seen.set(String(p.trip.trip_id), p); return [...seen.values()].sort((a, b) => a.trip.at - b.trip.at); }, [series]);
  const n = drives.length, L = 62, R = 14, T = 18, B = 24;
  const txt = (v: number) => metricText(metric.id, metric.unit, v, imp);
  let body: ReactNode = null;
  if (n) {
    const x = (i: number) => (n === 1 ? (L + w - R) / 2 : L + (i * (w - L - R)) / (n - 1));
    const at = new Map(drives.map((d, i) => [String(d.trip.trip_id), i]));
    const bands = band ? drives.map((d) => (d.e.mean == null || d.e.sd == null ? null : [d.e.mean - 2 * d.e.sd, d.e.mean + 2 * d.e.sd] as const)) : [];
    const ys = [...series.flatMap((s) => s.pts.map((p) => p.y)), ...bands.flatMap((b) => (b ? [...b] : []))];
    const lo0 = Math.min(...ys), hi0 = Math.max(...ys), pad = (hi0 - lo0 || Math.abs(hi0) * 0.1 || 1) * 0.08;
    const tk = ticks(lo0 - pad, hi0 + pad), lo = tk[0], hi = tk[tk.length - 1];
    const y = (v: number) => T + ((hi - v) / (hi - lo)) * (h - T - B);
    // the band breaks where a new setup starts learning
    const runs: number[][] = []; bands.forEach((b, i) => { if (!b) return; const last = runs[runs.length - 1]; if (last && last[last.length - 1] === i - 1 && drives[i].trip.mod_tag === drives[i - 1].trip.mod_tag) last.push(i); else runs.push([i]); });
    const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((w - L) / 80))));
    const changes = drives.map((d, i) => i).filter((i) => i > 0 && drives[i].trip.mod_tag !== drives[i - 1].trip.mod_tag);
    const move = (cx: number) => { const r = box.current!.getBoundingClientRect(); setHov(Math.max(0, Math.min(n - 1, Math.round(((cx - r.left - L) / Math.max(1, w - L - R)) * (n - 1))))); };
    const hd = hov != null ? drives[Math.min(hov, n - 1)] : null;
    body = <>
      <svg width={w} height={h} role="img" aria-label={`${name} over ${n} drives`} tabIndex={0} onMouseMove={(e) => move(e.clientX)} onMouseLeave={() => setHov(null)} onBlur={() => setHov(null)}
        onClick={() => { if (hd) onPick(String(hd.trip.trip_id)); }}
        onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); setHov((k) => Math.max(0, Math.min(n - 1, (k ?? n - 1) + (e.key === 'ArrowLeft' ? -1 : 1)))); } if (e.key === 'Enter' && hd) onPick(String(hd.trip.trip_id)); }}>
        {tk.map((v) => <g key={v}><line x1={L} x2={w - R} y1={y(v)} y2={y(v)} className="eh-gridl" /><text x={L - 8} y={y(v) + 3.5} textAnchor="end" className="eh-ax">{txt(v)}</text></g>)}
        {drives.map((d, i) => ((n - 1 - i) % every === 0 ? <text key={i} x={x(i)} y={h - 6} textAnchor={i === n - 1 ? 'end' : i === 0 ? 'start' : 'middle'} className="eh-ax">{day(d.trip.at)}</text> : null))}
        {runs.map((r, k) => <path key={k} className="eh-band" d={`M${r.map((i) => `${x(i)},${y(bands[i]![1])}`).join('L')}L${[...r].reverse().map((i) => `${x(i)},${y(bands[i]![0])}`).join('L')}Z`} />)}
        {changes.map((i) => { const cx = (x(i) + x(i - 1)) / 2, right = cx > w * 0.6; return <g key={i}><line x1={cx} x2={cx} y1={T - 6} y2={h - B} className="eh-change" /><text x={cx + (right ? -5 : 5)} y={T - 6} textAnchor={right ? 'end' : 'start'} className="eh-ax">{drives[i].trip.mod_tag}</text></g>; })}
        {hd && <line x1={x(drives.indexOf(hd))} x2={x(drives.indexOf(hd))} y1={T} y2={h - B} className="eh-cross" />}
        {series.map((s) => {
          const q = s.pts.map((p) => ({ p, i: at.get(String(p.trip.trip_id))! }));
          return <g key={s.name}>
            <path d={q.map(({ p, i }, k) => `${k && q[k - 1].i === i - 1 && q[k - 1].p.trip.mod_tag === p.trip.mod_tag ? 'L' : 'M'}${x(i)},${y(p.y)}`).join('')} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {q.map(({ p, i }) => <circle key={i} cx={x(i)} cy={y(p.y)} r={String(p.trip.trip_id) === picked ? 6 : n > 60 ? 2.5 : 4} fill={s.color} className="eh-pt" />)}
          </g>;
        })}
        {band && series[0].pts.map((p) => { const a = p.verdict.alerts.find((q) => q.metric === metric.id && (q.regime === p.e.regime || q.also.includes(p.e.regime))); const i = at.get(String(p.trip.trip_id))!; return a ? <text key={`a${i}`} x={x(i)} y={y(p.y) - 9} textAnchor="middle" fontSize={11} fill={LEVEL_COLOR[a.level]} stroke="#0d1117" strokeWidth={3} paintOrder="stroke">{LEVEL_MARK[a.level]}<title>{LEVEL_LABEL[a.level]}</title></text> : null; })}
      </svg>
      {hd && <div className="tip eh-tip" style={{ top: 8, ...(x(drives.indexOf(hd)) > w / 2 ? { right: w - x(drives.indexOf(hd)) + 12 } : { left: x(drives.indexOf(hd)) + 12 }) }}>
        <b>{when(hd.trip.at)}</b>
        {series.map((s) => { const p = s.pts.find((q) => q.trip.trip_id === hd.trip.trip_id); return <div key={s.name}><i style={{ background: s.color }} />{series.length > 1 ? `${s.name} ` : ''}{p ? txt(p.y) : 'no reading'}{p && p.y !== p.e.value ? ` (read ${txt(p.e.value)})` : ''}</div>; })}
        {band && hd.e.mean != null && <div>normal {txt(hd.e.mean)} ± {sigmaText(metric.unit, hd.e.sd, imp)}{hd.e.z != null ? ` · ${hd.e.z.toFixed(1)}σ` : ''}</div>}
        <div className="muted">{condText(hd.trip, imp)}</div><div className="muted">{hd.trip.mod_tag}</div>
      </div>}
    </>;
  }
  return <div ref={box} className="eh-chart" style={{ minHeight: n ? h : undefined }}>{body ?? <p className="muted">{empty ?? 'No readings with these filters.'}</p>}</div>;
}
const condText = (t: TripHealth, imp: boolean) => {
  const c = t.conditions;
  return [c.ambient_f != null && healthText(c.ambient_f, '°F', imp), c.precip?.toLowerCase(), c.baro_mbar != null && `${Math.round(c.baro_mbar)} mbar`, c.density_alt_ft != null && `DA ${Math.round(imp ? c.density_alt_ft : c.density_alt_ft * 0.3048).toLocaleString()} ${imp ? 'ft' : 'm'}`].filter(Boolean).join(' · ') || 'no weather data';
};

function Banks({ def, trips, regime, scope, imp, picked, onPick }: { def: MetricDef; trips: { trip: TripHealth; verdict: Verdict }[]; regime: Regime; scope: Parameters<typeof trend>[3]; imp: boolean; picked: string; onPick: (id: string) => void }) {
  const [a, b] = def.from as [ChannelId, ChannelId];
  const s1 = trend(trips, a, regime, scope), s2 = trend(trips, b, regime, scope), diff = trend(trips, def.id, regime, scope);
  if (!s1.length && !s2.length) return <p className="muted">No {REGIME_LABEL[regime].toLowerCase()} readings of this pair with these filters.</p>;
  return (
    <>
      <div className="eh-legend"><span><i style={{ background: B1 }} />Bank 1</span><span><i style={{ background: B2 }} />Bank 2</span></div>
      <Chart name={def.label} metric={METRIC_BY_ID.get(a)!} series={[{ name: 'Bank 1', color: B1, pts: s1 }, { name: 'Bank 2', color: B2, pts: s2 }]} imp={imp} picked={picked} onPick={onPick} h={190} />
      <div className="label eh-sub">DIFFERENCE, BANK 1 MINUS BANK 2</div>
      <Chart name={def.label} metric={def} series={[{ name: def.label, color: '#9aa5b5', pts: diff }]} band imp={imp} picked={picked} onPick={onPick} h={150} />
    </>
  );
}

function Debrief({ trip, verdict: v, imp, openTrip, newest }: { trip: TripHealth; verdict: Verdict; imp: boolean; openTrip: () => void; newest: boolean }) {
  const codes = trip.dtc ? [...trip.dtc.active, ...trip.dtc.pending.map((c) => `${c} (pending)`)] : null;
  return (
    <section className="panel eh-deb">
      <header className="eh-h"><h4>{newest ? 'LAST DRIVE' : 'SELECTED DRIVE'} <span className="muted">{when(trip.at)}</span></h4><button className="mini" onClick={openTrip}>Open replay</button></header>
      <p className="muted small">{condText(trip, imp)} · {trip.mod_tag}{trip.conditions.fuel_station_tag ? ` · gas: ${trip.conditions.fuel_station_tag}` : ''}</p>
      {!v.alerts.length && <p>{!v.valid ? `Not used for learning: ${v.invalid_reason}.` : v.learning.trips < v.learning.of ? 'Within the fixed limits. Still learning what is normal.' : 'Nothing unusual for these conditions.'}</p>}
      {v.alerts.map((a) => (
        <article key={a.id} className="eh-alert" style={{ borderColor: LEVEL_COLOR[a.level] }}>
          <div><b>{a.title}</b> <span className="muted">{alertRegimes(a)}</span><span className="eh-lvl"><span style={{ color: LEVEL_COLOR[a.level] }}>{LEVEL_MARK[a.level]}</span> {LEVEL_LABEL[a.level]}</span></div>
          {a.value != null && <div className="mono">{metricText(a.metric, a.unit, a.value, imp)}{a.mean != null && <> {TREND_ARROW[a.trend]} <span className="muted">normal {metricText(a.metric, a.unit, a.mean, imp)} ± {sigmaText(a.unit, a.sd, imp)}</span></>}</div>}
          <p>{a.why} {a.cause}{a.note ? ` ${a.note}` : ''}</p>
        </article>
      ))}
      <dl className="eh-dl">
        {shownGuardrails(trip.guardrails).map((g) => <div key={g.id}><dt>{guardrailName(g.id)}</dt><dd>{GUARD_STATE[g.state]}{g.value != null ? ` · ${healthText(g.value, g.id === 'coolant_cruise' ? '°F' : 'psi', imp)}` : ''}</dd></div>)}
        {heatLines(trip).map((x) => <div key={x.id}><dt>{x.label}</dt><dd>{x.text}</dd></div>)}
        <div><dt>Trouble codes</dt><dd>{codes ? codes.join(', ') || 'None' : 'Not scanned on this trip'}</dd></div>
      </dl>
    </section>
  );
}

function Compare({ state, tags, regime, imp }: { state: ReturnType<typeof replayHealth>['state']; tags: string[]; regime: Regime; imp: boolean }) {
  const [a, setA] = useState<string | null>(null), [b, setB] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const before = a && tags.includes(a) ? a : tags[tags.length - 2], after = b && tags.includes(b) ? b : tags[tags.length - 1];
  const rows = useMemo(() => (before && after && before !== after ? compareTags(state.tags[before], state.tags[after]) : [])
    // a plain temperature says less than its over-ambient twin, which is in the list too
    .filter((r) => r.regime === regime && !(r.unit === '°F' && METRIC_BY_ID.get(r.metric)!.alert == null)), [state, before, after, regime]);
  const pick = (v: string, set: (x: string) => void, label: string) => <label>{label} <select value={v} onChange={(e) => set(e.target.value)}>{tags.map((t) => <option key={t} value={t}>{t}</option>)}</select></label>;
  return (
    <section className="panel">
      <header className="eh-h"><h4>BEFORE AND AFTER A MOD <span className="muted">{REGIME_LABEL[regime]}</span></h4></header>
      {tags.length < 2 ? <p className="muted">Everything so far ran one setup ({tags[0] ?? 'none'}). Log a mod in the phone's Garage and this compares both baselines at the same weather, boost and speed.</p> : <>
        <div className="eh-filters">{pick(before, setA, 'Before')}{pick(after, setB, 'After')}</div>
        {before === after ? <p className="muted">Pick two different setups.</p> : !rows.length ? <p className="muted">Each setup needs at least 3 drives with {REGIME_LABEL[regime].toLowerCase()} readings.</p> : <>
          <table className="abtable"><thead><tr><th>Sensor</th><th>Before</th><th>After</th><th>Change</th><th>Drives</th></tr></thead>
            <tbody>{(all ? rows : rows.slice(0, 8)).map((r) => <tr key={`${r.metric}${r.regime}${r.surface}`}><td>{r.label}{r.surface ? <span className="muted"> {r.surface.toLowerCase()} road</span> : null}</td>
              <td className="mono">{metricText(r.metric, r.unit, r.before, imp)}</td><td className="mono">{metricText(r.metric, r.unit, r.after, imp)}</td>
              <td><span className="mono">{healthText(r.delta, r.unit, imp, true, true)}</span> <span className="muted">{Math.abs(r.sigma) >= 3 ? 'clear' : Math.abs(r.sigma) >= 2 ? 'likely' : 'within noise'}</span></td><td className="mono eh-nw">{r.n[0]} / {r.n[1]}</td></tr>)}</tbody></table>
          {rows.length > 8 && <button className="mini" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
          <p className="muted small">Both sides are estimated at the same outside temperature, air pressure, boost and speed, halfway between the two sets of drives.</p>
        </>}
      </>}
    </section>
  );
}

function TrendTable({ m, pts, imp }: { m: MetricDef; pts: TrendPoint[]; imp: boolean }) {
  const t = (v: number | null) => metricText(m.id, m.unit, v, imp);
  return (
    <details className="eh-table"><summary>Show as a table</summary>
      <table className="abtable"><thead><tr><th>Drive</th><th>Read</th><th>Adjusted</th><th>Normal</th><th>σ away</th><th>Conditions</th><th>Setup</th></tr></thead>
        <tbody>{[...pts].reverse().map((p) => <tr key={String(p.trip.trip_id)}><td>{when(p.trip.at)}</td><td className="mono">{t(p.e.value)}</td><td className="mono">{t(p.e.adjusted)}</td><td className="mono">{p.e.mean == null ? '--' : `${t(p.e.mean)} ± ${sigmaText(m.unit, p.e.sd, imp)}`}</td><td className="mono">{p.e.z?.toFixed(1) ?? '--'}</td><td>{condText(p.trip, imp)}{p.e.because ? ` · ${becauseText(p.e.because)}` : ''}</td><td>{p.trip.mod_tag}</td></tr>)}</tbody></table>
    </details>
  );
}

function Coverage({ recs }: { recs: TripHealth[] }) {
  const have = new Set(recs.flatMap((r) => r.measured));
  const miss = CHANNEL_IDS.filter((id) => !have.has(id));
  return <details className="eh-table"><summary>Channels: {have.size} of {CHANNEL_IDS.length} reported by the car</summary><p className="muted small">Not reported so far, stored as empty and never guessed: {miss.map((id) => CHANNELS[id].label).join(', ')}.</p></details>;
}
