/**
 * Setup A/B + Virtual Dyno. The headline is the same-gear acceleration window time (the most honest
 * number a street car can produce), with pull count, spread, setup tags, road grade and starting charge-air
 * temp next to it. Dyno curves come in two clearly separate charts: Raw (as measured) and Weather-Adjusted
 * (SAE J1349). All maths are telemetry-core's, the same the phone runs.
 */
import { compareSetups, type ABResult, type ABRow, type PullAB, type Stat } from '@core/abtest';
import type { Pull } from '@core/dyno';
import type { Trip } from '../analysis';
import { XYChart, type XYSeries } from './XYChart';
import { compareChecks } from '../compare';
import { conv, convRise, unitOf, type Units } from '../units';
import { ordinal } from '../workspace';

const A_COL = '#338ced', B_COL = '#e76624';

const f = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(d));
const dg = (unit: string) => (unit === 'rpm' || unit === 'whp' ? 0 : 1);
/** A row's value in the chosen units: the rise is a temperature difference, the start is a temperature. */
const cell = (r: ABRow, v: number | undefined, u: Units) => (v == null || r.unit !== '°C' ? v : r.key === 'catRise' ? convRise(u, v) : conv(u, 'temp', v));
const spread = (s: Stat) => (s ? s.max - s.min : null);

/** Mean curve over the pulls of one gear (250-rpm bins). */
function meanCurve(pulls: Pull[], key: 'whp' | 'tq') {
  const m = new Map<number, { s: number; n: number }>();
  for (const p of pulls) for (const c of p.curve) { const e = m.get(c.rpm) ?? { s: 0, n: 0 }; e.s += c[key]; e.n++; m.set(c.rpm, e); }
  // only bins most pulls reached, so one long pull doesn't make a fake tail
  const need = Math.max(1, Math.ceil(pulls.length / 2));
  return [...m.entries()].filter(([, e]) => e.n >= need).sort((a, b) => a[0] - b[0]).map(([rpm, e]) => [rpm, e.s / e.n] as [number, number]);
}

function Side({ name, tr, pulls, stat, color, gear, units }: { name: string; tr: Trip; pulls: PullAB[]; stat: Stat; color: string; gear: number | null; units: Units }) {
  const slope = pulls.map((p) => p.slopePct).filter((x): x is number => x != null);
  const cat = pulls.map((p) => p.catStart).filter((x): x is number => x != null);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  return (
    <div className="side" style={{ borderColor: color }}>
      <div className="sname"><i style={{ background: color }} />{name} · {tr.b.trip.title}</div>
      <div className="big mono">{f(stat?.median)} <small>s</small></div>
      <div className="facts">
        <span><b>{stat?.n ?? 0}</b> pull{stat?.n === 1 ? '' : 's'}{gear ? ` in ${ordinal(gear)}` : ''}</span>
        <span>spread <b>{f(spread(stat))} s</b></span>
        <span>grade <b>{slope.length ? `${f(avg(slope), 1)} %` : 'no altitude'}</b></span>
        <span>start IAT <b>{cat.length ? `${f(conv(units, 'temp', avg(cat)!), 1)} ${unitOf(units, 'temp')}` : '—'}</b></span>
      </div>
      <div className="tags">{tr.b.trip.setupTags.map((t) => <span key={t} className="pill">{t}</span>)}{tr.b.trip.source === 'sim' && <span className="pill ok">SIMULATED</span>}</div>
    </div>
  );
}

export function ABDyno({ A, B, units }: { A: Trip; B: Trip | null; units: Units }) {
  if (!B) return <ABSingle A={A} />;
  const power: ABResult = compareSetups(A.pullAB, B.pullAB, 'power');
  const cooling: ABResult = compareSetups(A.pullAB, B.pullAB, 'cooling');
  const unit = (r: ABRow) => (r.unit === '°C' ? unitOf(units, 'temp') : r.unit);
  const w = power.rows[0];
  const gear = power.gear;
  const inGear = (xs: PullAB[]) => xs.filter((p) => gear == null || p.gear === gear);
  const d = w.a && w.b ? w.b.median - w.a.median : null;
  const pullsA = (adj: boolean) => (adj ? A.pullsAdj : A.pullsRaw).filter((p) => gear == null || p.gear === gear);
  const pullsB = (adj: boolean) => (adj ? B.pullsAdj : B.pullsRaw).filter((p) => gear == null || p.gear === gear);
  const dyno = (adj: boolean): XYSeries[] => [
    { label: 'A whp', color: A_COL, points: meanCurve(pullsA(adj), 'whp') },
    { label: 'B whp', color: B_COL, dash: [7, 4], points: meanCurve(pullsB(adj), 'whp') },
  ];
  const noAdj = !A.pullsAdj.length || !B.pullsAdj.length;
  const checks = compareChecks(
    { id: String(A.b.tripUuid), title: A.b.trip.title ?? 'A', simulated: A.b.trip.source === 'sim', pulls: A.pullAB },
    { id: String(B.b.tripUuid), title: B.b.trip.title ?? 'B', simulated: B.b.trip.source === 'sim', pulls: B.pullAB }, power, units);
  const unsuitable = checks.some((c) => c.level === 'stop');

  // IAT rise from the start of each pull, 0 → 30 s (the pull plus the recovery that follows)
  const rise = (tr: Trip, pulls: Pull[], name: string, color: string, dash?: number[]): XYSeries[] => pulls.slice(0, 4).map((p, k) => {
    const s = tr.s, i0 = p.startIdx, c0 = s[i0].v.iat ?? s[i0].v.cact;
    const pts: [number, number | null][] = [];
    for (let i = i0; i < s.length && s[i].t - s[i0].t <= 30000; i += 2) {
      const c = s[i].v.iat ?? s[i].v.cact;
      pts.push([(s[i].t - s[i0].t) / 1000, c == null || c0 == null ? null : convRise(units, c - c0)]);
    }
    return { label: `${name} pull ${k + 1}`, color, dash, points: pts };
  });
  const rises = [...rise(A, pullsA(false), 'A', A_COL), ...rise(B, pullsB(false), 'B', B_COL, [7, 4])];
  const boostDots = (tr: Trip, color: string, off: number): XYSeries => ({
    label: tr === A ? 'A' : 'B', color, dots: true,
    points: tr.boost.map((r, k) => [r.from + off + (k % 3) * 0.04, r.ms] as [number, number]),
  });

  return (
    <div className="ab scroll">
      <div className="headline-card">
        <div className="hl-title">MATCHED RUNS · {w.label}{gear ? `, ${ordinal(gear)} gear` : ''} <span className="muted">median of comparable pulls (flat road, similar ambient)</span></div>
        <div className="sides">
          <Side name="A" tr={A} pulls={inGear(A.pullAB)} stat={w.a} color={A_COL} gear={gear} units={units} />
          <div className={`delta ${unsuitable ? 'unsuitable' : ''}`}>
            <div className={`dv mono ${d != null && d < 0 ? 'good' : d != null && d > 0 ? 'warn' : ''}`}>{d == null ? '—' : `${d > 0 ? '+' : ''}${d.toFixed(2)} s`}</div>
            <div className="muted">{d == null ? 'not enough pulls' : `${((d / w.a!.median) * 100).toFixed(1)} % · ${d < 0 ? 'B quicker' : d > 0 ? 'B slower' : 'same'}`}</div>
            {w.a && w.b && Math.abs(d!) < Math.max(spread(w.a) ?? 0, spread(w.b) ?? 0) && <div className="muted small">Smaller than the run-to-run spread: not a proven difference yet.</div>}
          </div>
          <Side name="B" tr={B} pulls={inGear(B.pullAB)} stat={w.b} color={B_COL} gear={gear} units={units} />
        </div>
        {unsuitable && <p className="note">Not a suitable comparison yet. The difference above is not a result.</p>}
        {checks.length > 0 && <div className="cmpchecks">{checks.map((c, i) => <div key={i} className={`chk ${c.level}`}>{c.text}</div>)}</div>}
      </div>

      <table className="abtable">
        <thead><tr><th>Metric</th><th>A median</th><th>B median</th><th>Better</th><th>A range</th><th>B range</th></tr></thead>
        <tbody>
          {[...power.rows.slice(1), ...cooling.rows].filter((r) => r.a || r.b).map((r) => (
            <tr key={r.key}><td>{r.label}</td><td className="mono">{f(cell(r, r.a?.median, units), dg(r.unit))} {unit(r)}</td><td className="mono">{f(cell(r, r.b?.median, units), dg(r.unit))} {unit(r)}</td><td>{r.better === 'lower' ? 'lower' : 'higher'}</td>
              <td className="mono muted">{r.a ? `${f(cell(r, r.a.min, units), dg(r.unit))}–${f(cell(r, r.a.max, units), dg(r.unit))}` : '—'}</td><td className="mono muted">{r.b ? `${f(cell(r, r.b.min, units), dg(r.unit))}–${f(cell(r, r.b.max, units), dg(r.unit))}` : '—'}</td></tr>
          ))}
        </tbody>
      </table>

      <div className="grid2">
        <div className="panel">
          <h4>VIRTUAL DYNO (ESTIMATED) · RAW <span className="muted">as measured, no weather correction</span></h4>
          <XYChart series={dyno(false)} xLabel="rpm" yLabel="whp" />
        </div>
        <div className="panel">
          <h4>VIRTUAL DYNO (ESTIMATED) · WEATHER-ADJUSTED <span className="muted">SAE J1349 · A ×{f(A.sae, 3)} · B ×{f(B.sae, 3)}</span></h4>
          {noAdj ? <p className="muted">No barometric pressure / ambient temperature in {!A.pullsAdj.length ? 'A' : 'B'}, so there is no weather-adjusted curve. The raw chart is still valid for same-day comparisons.</p>
            : <XYChart series={dyno(true)} xLabel="rpm" yLabel="whp (corrected)" />}
        </div>
        {/* needs a charge-air sensor reading; without one there is no chart */}
        {rises.some((r) => r.points.some((p) => p[1] != null)) && <div className="panel">
          <h4>CHARGE-AIR (IAT) RISE <span className="muted">{unitOf(units, 'temp')} above the pull's start, 30 s from the start of each pull</span></h4>
          <XYChart series={rises} xLabel="s" yLabel={`Δ ${unitOf(units, 'temp')}`} xFmt={(x) => x.toFixed(0)} zeroLine />
        </div>}
        <div className="panel">
          <h4>POST-SHIFT BOOST RECOVERY <span className="muted">ms from lift until boost is back to 90 %</span></h4>
          {A.boost.length + B.boost.length ? <XYChart series={[boostDots(A, A_COL, -0.15), boostDots(B, B_COL, 0.15)]} xLabel="upshift" yLabel="ms" xFmt={(x) => { const g = Math.round(x); return g >= 1 && g <= 5 ? `${g}→${g + 1}` : ''; }} yFmt={(y) => String(Math.round(y))} />
            : <p className="muted">No upshifts under boost in these trips (needs a 2→3 or 3→4 at full throttle).</p>}
        </div>
      </div>
      <p className="muted small">Pull detection, SAE J1349, window times and boost recovery all come from the shared telemetry-core code the phone uses, so these numbers match the phone's Setup A/B. Virtual dyno = estimated wheel horsepower from acceleration, mass, rolling and aero drag; compare like with like, not with a roller dyno sheet.</p>
    </div>
  );
}

function ABSingle({ A }: { A: Trip }) {
  const raw = A.pullsRaw, adj = A.pullsAdj;
  return (
    <div className="ab scroll">
      <div className="headline-card">
        <div className="hl-title">Pick trip B (the <b>+ B</b> button in the inbox) to compare two setups.</div>
        <p className="muted">{raw.length} clean pull{raw.length === 1 ? '' : 's'} found in this trip.{raw.length ? ' Dyno for this trip only:' : ' Pulls need full throttle in 3rd or 4th from below 5,000 rpm for at least 1.5 s.'}</p>
      </div>
      {raw.length > 0 && (
        <div className="grid2">
          <div className="panel"><h4>VIRTUAL DYNO (ESTIMATED) · RAW</h4><XYChart series={raw.map((p, k) => ({ label: `pull ${k + 1} (${p.gear})`, color: k ? B_COL : A_COL, dash: k ? [7, 4] : undefined, points: p.curve.map((c) => [c.rpm, c.whp] as [number, number]) })).slice(0, 2)} xLabel="rpm" yLabel="whp" /></div>
          <div className="panel"><h4>VIRTUAL DYNO (ESTIMATED) · WEATHER-ADJUSTED</h4>{adj.length ? <XYChart series={adj.map((p, k) => ({ label: `pull ${k + 1} (${p.gear})`, color: k ? B_COL : A_COL, dash: k ? [7, 4] : undefined, points: p.curve.map((c) => [c.rpm, c.whp] as [number, number]) })).slice(0, 2)} xLabel="rpm" yLabel="whp (corrected)" /> : <p className="muted">No weather in this trip.</p>}</div>
        </div>
      )}
    </div>
  );
}
