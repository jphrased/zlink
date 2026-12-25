/**
 * Readings shared by the replay workspace: one honest value per channel at the cursor (measured / stale / gap /
 * not recorded), where each value comes from, and the panels that list them (live diagnostics accordions,
 * shifts, recording details). Moved out of Replay.tsx when the workspace was split into panes.
 */
import type { Trip } from '../analysis';
import { COLORS } from '../channels';
import { readingAt, fmtClock } from '../playback';
import { boostText, gearKnown, type StudioShift } from '../shifts';
import { fmtU, type Units } from '../units';

export const ACCENTS: { id: string; label: string; color: string }[] = [
  { id: 'zYellow', label: 'Z-Yellow', color: '#F5C400' }, { id: 'nismoRed', label: 'NISMO Red', color: '#E8203A' },
  { id: 'cyan', label: 'Electric Cyan', color: '#1FD2E8' }, { id: 'amber', label: 'Amber', color: '#FF9E1B' }, { id: 'white', label: 'White', color: '#EDEEF0' },
];
export const SEM = { ok: '#3DDC97', warn: '#FFB020', crit: '#FF4D4F', boost: '#1FD2E8' };

export const tempCol = (tr: Trip, ...keys: string[]) => keys.find((k) => tr.b.columns[k]?.some((v) => v != null)) ?? keys[0];
export const pedalKey = (tr: Trip) => (tr.b.columns['v.pedal'] ? 'v.pedal' : 'throttle');
export const has = (tr: Trip, k: string) => !!tr.b.columns[k]?.some((v) => v != null);

export type Reading = { v: number | null; state: 'measured' | 'stale' | 'gap' | 'none' | 'missing'; ageMs: number | null };
export function read(tr: Trip, key: string, idx: number, gap: boolean, staleMs: number): Reading {
  const col = tr.b.columns[key];
  if (!col || col.every((x) => x == null)) return { v: null, state: 'missing', ageMs: null };
  if (gap) return { v: null, state: 'gap', ageMs: null };
  const { v, ageMs } = readingAt(col, tr.fresh[key], tr.b.columns.t as number[], idx);
  if (v == null) return { v: null, state: 'none', ageMs: null };
  return { v, ageMs, state: ageMs != null && ageMs > staleMs ? 'stale' : 'measured' };
}
export const stateText = (r: Reading, sub?: string) =>
  r.state === 'missing' ? 'not recorded' : r.state === 'gap' ? 'no data · gap' : r.state === 'none' ? 'no reading' : r.state === 'stale' ? `stale · ${Math.round((r.ageMs ?? 0) / 1000)} s old` : sub ?? '';

/** Where each primary value comes from: shown as a tooltip and in Diagnostics, never on the card. */
export function provenance(tr: Trip): Record<string, string> {
  return {
    speed: 'Vehicle speed, OBD PID 0D. If the car sends 2 km/h steps, the rounding is corrected',
    rpm: 'Engine speed, OBD PID 0C',
    boost: has(tr, 'v.baroRef') ? 'Manifold pressure (PID 0B) minus air pressure (phone barometer lined up with the car, else PID 33): gauge boost' : has(tr, 'v.baro') ? 'Manifold pressure (PID 0B) minus barometric pressure (PID 33): gauge boost' : 'Manifold pressure (PID 0B) minus a standard atmosphere: gauge boost',
    pedal: pedalKey(tr) === 'v.pedal' ? 'Accelerator pedal, PID 49, rescaled for the RZ34 (12.9 % at rest → 0, 91 % floored → 100)' : 'Throttle plate, PID 11 (tops out near 82 % on the RZ34)',
    gear: 'Derived from the speed/rpm ratio against the FS6R31A ratios (6MT); no gear sensor on the bus',
    oil: 'Engine oil temperature, PID 5C (polled about every 5 s)',
    coolant: 'Coolant temperature, PID 05 (polled about every 5 s)',
    intake: 'Intake air temperature, PID 0F/68 sensor 1. Not charge-air: charge-air is unverified on the RZ34',
    gLon: 'From how fast the speed changes (drives before 2026-12-25: phone accelerometer)',
    gLat: 'Phone gyro turn rate x speed (drives before 2026-12-25: phone accelerometer)',
  };
}

export function sourceLabel(tr: Trip): string {
  const src = tr.b.trip.source, hz = tr.b.channels.find((c) => c.key === 'rpm')?.hz;
  const chip = tr.b.diagnostics?.adapter?.chip;
  const rate = hz ? ` · ${hz.toFixed(1)} Hz` : '';
  if (src === 'sim') return 'Demo · simulated';
  if (src === 'obd') return `Recorded via ${chip ? (/STN2/i.test(chip) ? 'OBDLink MX+' : chip) : 'OBD'}${rate}`;
  if (src === 'phone') return 'Recorded on phone sensors only (no OBD)';
  if (src === 'watch') return 'Recorded on the watch only (no OBD)';
  return `Recorded${rate}`;
}


export function spark(tr: Trip, key: string, idx: number, secs = 20): (number | null)[] {
  const c = tr.b.columns[key]; if (!c) return [];
  const t = tr.s[idx]?.t ?? 0, out: (number | null)[] = [];
  for (let i = idx; i >= 0 && t - tr.s[i].t <= secs * 1000; i--) out.push(i > 0 && tr.s[i].t - tr.s[i - 1].t > 1000 ? null : c[i]);
  return out.reverse();
}
export function Spark({ vals, lo, hi, color }: { vals: (number | null)[]; lo: number; hi: number; color: string }) {
  if (vals.length < 2) return <svg className="spark" />;
  const W = 100, H = 18, n = vals.length - 1;
  let d = '', open = false;
  vals.forEach((v, i) => {
    if (v == null) { open = false; return; }
    const x = (i / n) * W, y = H - 1 - (Math.max(0, Math.min(1, (v - lo) / (hi - lo || 1))) * (H - 2));
    d += `${open ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; open = true;
  });
  return <svg className="spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none"><path d={d} fill="none" stroke={color} strokeWidth={1.2} vectorEffect="non-scaling-stroke" /></svg>;
}

/** One contextual message: an observation about a verified reading, never a blanket all-clear. */
export function Advisory({ oil, units }: { oil: Reading; units: Units }) {
  if (oil.v == null || oil.state !== 'measured') return null;
  const warmC = 79.4; // ZLink's oil-warm threshold (175 °F)
  return oil.v >= warmC
    ? <div className="advisory ok">Oil warm · {fmtU(units, 'v.oil', oil.v)} measured</div>
    : <div className="advisory warn">Oil cold · {fmtU(units, 'v.oil', oil.v)}, warming up</div>;
}

export function Tile({ label, r, text, tip, vals, lo, hi, color }: { label: string; r: Reading; text: string; tip?: string; vals?: (number | null)[]; lo?: number; hi?: number; color?: string }) {
  return (
    <div className={`tile ${r.state}`} title={tip}>
      <span className="tl">{label}</span>
      <span className="mono tv">{r.v == null ? '—' : text}</span>
      {vals ? <Spark vals={vals} lo={lo ?? 0} hi={hi ?? 1} color={color ?? '#fff'} /> : null}
      {r.state !== 'measured' && <span className="ts">{stateText(r)}</span>}
    </div>
  );
}

/* ------------------------------------------------------------------ context panel */

export type RowDef = { label: string; key: string; text: (v: number) => string; staleMs?: number; tip?: string; note?: string };
export function Rows({ tr, idx, gap, rows }: { tr: Trip; idx: number; gap: boolean; rows: RowDef[] }) {
  return <>{rows.map((x) => {
    const r = read(tr, x.key, idx, gap, x.staleMs ?? 2000);
    return (
      <div key={x.label} className={`rrow ${r.v == null ? 'na' : ''}`} title={x.tip}>
        <span className="rl">{x.label}</span>
        <span className="rv mono">{r.v == null ? '—' : x.text(r.v)}</span>
        <span className="rs">{stateText(r, x.note)}</span>
      </div>
    );
  })}</>;
}

export function ShiftCard({ w, at }: { w: StudioShift; at: string }) {
  const q = w.quality ?? null;
  // what the derived score could use on this recording, and what it couldn't
  const inputs: [string, boolean][] = [['rev-match', w.rev != null || w.mismatchPct != null], ['clutch slip', w.slip != null], ['shift duration', w.ms != null]];
  return (
    <div className="shiftcard">
      <div className="sch"><b className="mono">{w.from} → {w.to}</b>{q && <span className={`pill ${q === 'smooth' ? 'good' : q === 'rough' ? 'bad' : 'ok'}`}>{q}</span>}<span className="grow" /><span className="mono small dim">lock {at}</span></div>
      <div className="score">
        <span className="mono big">{w.score ?? '—'}</span>
        <span className="small">EVENT SCORE · derived<br /><span className="dim">{inputs.map(([n, ok]) => `${ok ? '✓' : '✕'} ${n}`).join('  ')}</span></span>
      </div>
      <dl>
        <dt>Rev-match</dt><dd>{w.rev ? <span className="mono">◇ {w.rev.target.toLocaleString()} · ● {w.rev.actual.toLocaleString()} <span className="dim">({w.rev.pct > 0 ? '+' : ''}{w.rev.pct} %)</span></span> : <span className="dim">not enough speed/rpm at lock</span>}</dd>
        <dt>Duration</dt><dd className="mono">{w.ms != null ? `${w.ms} ms` : <span className="dim">not in this recording</span>}</dd>
        <dt>Clutch slip</dt><dd>{w.slip == null ? <span className="dim">not in this recording</span> : w.slip ? <span className="bad-text">slip seen</span> : 'none'}</dd>
        <dt>Boost recovery</dt><dd className={w.boost.state === 'notReached' ? 'bad-text' : ''}>{boostText(w.boost)}</dd>
      </dl>
    </div>
  );
}

export function ShiftsPanel({ tr, shifts, pinned, focused, onPick, onFocus, onUnpin }: { tr: Trip; shifts: StudioShift[]; pinned: StudioShift | null; focused: number | null; onPick: (w: StudioShift) => void; onFocus: (w: StudioShift) => void; onUnpin: () => void }) {
  if (!shifts.length) return <p className="muted small">No shifts detected on this trip{gearKnown(tr) ? '' : ' (no gear signal: phone- or watch-only recording)'}.</p>;
  const at = (w: StudioShift) => fmtClock(w.tLock - tr.t0);
  return (
    <div className="shifts">
      {pinned && (
        <div className="pinned">
          <div className="label">PINNED <span className="grow" /><button className="link" onClick={onUnpin}>unpin</button>{focused !== pinned.k && <button className="mini primary" onClick={() => onFocus(pinned)}>Focus Shift</button>}</div>
          <ShiftCard w={pinned} at={at(pinned)} />
        </div>
      )}
      <div className="label">ALL SHIFTS <span className="dim">· {shifts[0].from_ === 'log' ? "phone's shift log" : 'shift events only'}</span></div>
      <div className="slist">
        {shifts.map((w) => (
          <button key={w.k} className={`srow ${pinned?.k === w.k ? 'on' : ''}`} onClick={() => onPick(w)} onDoubleClick={() => onFocus(w)} title="Click to pin · double-click to focus">
            <span className="mono dim">{at(w)}</span><b className="mono">{w.from} → {w.to}</b>
            <span className="mono">{w.score ?? '—'}</span>
            <span className={`small ${w.boost.state === 'notReached' ? 'bad-text' : 'dim'}`}>{w.boost.state === 'ok' ? `boost ${(w.boost.ms / 1000).toFixed(1)} s` : w.boost.state === 'notReached' ? 'not reached' : '—'}</span>
          </button>
        ))}
      </div>
      <p className="muted small">The score is derived (100 minus rev-match error, slip and a slow shift), not measured.</p>
    </div>
  );
}

export function DiagPanel({ tr, shifts, prov, units, setUnits, onSeek }: { tr: Trip; shifts: StudioShift[]; prov: Record<string, string>; units: Units; setUnits: (u: Units) => void; onSeek: (ms: number) => void }) {
  const ad = tr.b.diagnostics?.adapter;
  return (
    <div className="diag">
      <div className="label">UNITS</div>
      <div className="seg"><button className={units === 'us' ? 'on' : ''} onClick={() => setUnits('us')}>mph · psi · °F</button><button className={units === 'metric' ? 'on' : ''} onClick={() => setUnits('metric')}>km/h · kPa · °C</button></div>
      <div className="label">SOURCE</div>
      <p className="small">{sourceLabel(tr)}{ad ? <><br /><span className="dim">{ad.chip} · {ad.protocol} · {ad.batch}-PID batching</span></> : null}<br /><span className="dim">app {tr.b.app.version} · {shifts.length} shift{shifts.length === 1 ? '' : 's'}</span></p>
      <div className="label">HOW EACH VALUE IS MADE</div>
      <dl className="prov">{Object.entries(prov).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <div className="label">RECORDING GAPS</div>
      {tr.gaps.length ? tr.gaps.map((g, i) => (
        <button key={i} className="srow" onClick={() => onSeek(g.fromT - tr.t0)}>
          <span className="mono">{fmtClock(g.fromT - tr.t0)}</span><span className="mono">{((g.toT - g.fromT) / 1000).toFixed(1)} s</span>
          <span className="small dim">{g.explained ? 'OBD link drop' : 'unexplained'}</span>
        </button>
      )) : <p className="muted small">None: every second has samples.</p>}
      <div className="label">CHANNELS</div>
      <table className="chans small"><tbody>
        {tr.b.channels.filter((c) => !['t', 'lat', 'lon', 'alt', 'heading'].includes(c.key) && !c.key.startsWith('u.')).slice(0, 30).map((c) => (
          <tr key={c.key}><td>{c.label}</td><td className="mono">{c.hz == null ? '—' : `${c.hz.toFixed(c.hz < 1 ? 2 : 1)} Hz`}</td><td className="dim">{c.readings}</td></tr>
        ))}
      </tbody></table>
      <p className="muted small">Not recorded on the RZ34 (no verified PID): clutch, steering, brake pressure, ABS/VDC, wheel speeds.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ live diagnostics (accordions) */

export type DiagSection = 'driver' | 'engine' | 'thermals' | 'shifts' | 'recording';
const pct = (v: number) => `${Math.round(v)} %`;

/** Rows for one system at the cursor; rows for channels this trip never recorded are left out. */
function sectionRows(tr: Trip, sec: 'driver' | 'engine' | 'thermals', units: Units, prov: Record<string, string>): RowDef[] {
  const u = (k: string) => (v: number) => fmtU(units, k, v);
  const pk = pedalKey(tr);
  const keep = (rows: (RowDef | false)[]) => rows.filter((r): r is RowDef => !!r && has(tr, r.key));
  if (sec === 'driver') return keep([
    { label: pk === 'v.pedal' ? 'Pedal' : 'Throttle', key: pk, text: pct, tip: prov.pedal },
    { label: 'Gear', key: 'gear', text: (v) => String(Math.round(v)), tip: prov.gear, note: 'derived' },
    { label: 'Speed', key: 'speed', text: u('speed'), tip: prov.speed },
    { label: 'Long G', key: 'gLon', text: (v) => v.toFixed(2), tip: prov.gLon },
    { label: 'Lat G', key: 'gLat', text: (v) => v.toFixed(2), tip: prov.gLat },
    { label: 'Wheel slip', key: 'v.slip', text: (v) => `${v.toFixed(1)} %`, note: 'derived' },
  ]);
  if (sec === 'engine') return keep([
    { label: 'RPM', key: 'rpm', text: (v) => Math.round(v).toLocaleString(), tip: prov.rpm },
    { label: 'Boost', key: 'boost', text: u('boost'), tip: prov.boost },
    { label: 'Throttle', key: 'v.throttle', text: pct, tip: 'Throttle plate, PID 11' },
    { label: 'Load', key: 'v.load', text: pct, tip: 'Calculated engine load, PID 04' },
    { label: 'Abs. load', key: 'v.absLoad', text: pct, tip: 'Absolute load, PID 43' },
    { label: 'Timing', key: 'v.timing', text: (v) => `${v.toFixed(1)}°`, tip: 'Ignition timing advance, PID 0E' },
    { label: 'Knock ret.', key: 'v.knockRet', text: (v) => `${v.toFixed(1)}°` },
    { label: 'Turbo', key: 'v.turboRpm', text: (v) => `${Math.round(v / 1000)}k rpm` },
    { label: 'λ command', key: 'v.lambdaCmd', text: (v) => v.toFixed(3), tip: 'Commanded equivalence ratio, PID 44' },
    { label: 'STFT B1', key: 'v.stft1', text: (v) => `${v.toFixed(1)} %`, tip: 'Short-term fuel trim, bank 1' },
    { label: 'LTFT B1', key: 'v.ltft1', text: (v) => `${v.toFixed(1)} %`, tip: 'Long-term fuel trim, bank 1' },
    { label: 'Manifold', key: 'v.map', text: u('v.map'), tip: 'Manifold absolute pressure, PID 0B' },
    { label: 'Battery', key: 'v.voltage', text: (v) => `${v.toFixed(1)} V`, staleMs: 12_000 },
    { label: 'Fuel', key: 'v.fuel', text: pct, staleMs: 60_000 },
  ]);
  const iat = tempCol(tr, 'v.iat', 'v.iatSensor');
  return keep([
    { label: 'Coolant', key: 'v.coolant', text: u('v.coolant'), staleMs: 12_000, tip: prov.coolant },
    { label: 'Oil', key: 'v.oil', text: u('v.oil'), staleMs: 12_000, tip: prov.oil },
    { label: 'Intake air', key: iat, text: u(iat), staleMs: 12_000, tip: prov.intake },
    { label: 'Intake S2', key: 'v.iatSensor2', text: u('v.iatSensor2'), staleMs: 12_000, note: 'not verified as charge-air' },
    { label: 'Charge-air', key: 'v.cact', text: u('v.cact'), staleMs: 12_000 },
    { label: 'Catalyst B1', key: 'v.catTemp1', text: u('v.catTemp1'), staleMs: 12_000, tip: 'Catalyst temperature, bank 1 (the closest exhaust temperature the ECU reports)' },
    { label: 'Catalyst B2', key: 'v.catTemp2', text: u('v.catTemp2'), staleMs: 12_000 },
    { label: 'Ambient', key: 'v.ambient', text: u('v.ambient'), staleMs: 60_000 },
  ]);
}

/** Header summary while a section is collapsed: its two headline values, so nothing important disappears. */
function summary(tr: Trip, rows: RowDef[], idx: number, gap: boolean): string {
  if (gap) return 'no data · gap';
  const parts = rows.slice(0, 2).map((x) => { const r = read(tr, x.key, idx, gap, x.staleMs ?? 2000); return r.v == null ? null : x.text(r.v); }).filter(Boolean);
  return parts.length ? parts.join(' · ') : rows.length ? 'no reading' : 'not recorded';
}

const SECTIONS: { id: DiagSection; label: string; hint: string }[] = [
  { id: 'driver', label: 'Driver', hint: 'Inputs: pedal, gear, speed, G' },
  { id: 'engine', label: 'Engine', hint: 'RPM, boost, throttle, load, fuel / air' },
  { id: 'thermals', label: 'Thermals', hint: 'Coolant, oil, intake, exhaust' },
  { id: 'shifts', label: 'Shifts', hint: 'Every detected shift, pin and focus' },
  { id: 'recording', label: 'Recording', hint: 'Units, source, how values are made, gaps' },
];

export function LiveDiagnostics({ tr, idx, gap, units, setUnits, open, setOpen, shifts, pinnedK, focused, onPick, onFocus, onUnpin, onSeekMs }: {
  tr: Trip; idx: number; gap: boolean; units: Units; setUnits: (u: Units) => void;
  open: DiagSection[]; setOpen: (o: DiagSection[]) => void;
  shifts: StudioShift[]; pinnedK: number | null; focused: number | null;
  onPick: (w: StudioShift) => void; onFocus: (w: StudioShift) => void; onUnpin: () => void; onSeekMs: (ms: number) => void;
}) {
  const prov = provenance(tr);
  const pinned = pinnedK != null ? shifts.find((s) => s.k === pinnedK) ?? null : null;
  const toggle = (id: DiagSection) => setOpen(open.includes(id) ? open.filter((x) => x !== id) : [...open, id]);
  return (
    <div className="livediag" role="region" aria-label="Live diagnostics">
      {SECTIONS.map(({ id, label, hint }) => {
        const isOpen = open.includes(id);
        const rows = id === 'driver' || id === 'engine' || id === 'thermals' ? sectionRows(tr, id, units, prov) : null;
        const sum = rows ? summary(tr, rows, idx, gap)
          : id === 'shifts' ? (shifts.length ? `${shifts.length} shift${shifts.length === 1 ? '' : 's'}${pinned ? ` · ${pinned.from}→${pinned.to} pinned` : ''}` : 'none')
          : sourceLabel(tr);
        return (
          <section key={id} className={`acc ${isOpen ? 'open' : ''}`}>
            <button className="acchead" aria-expanded={isOpen} onClick={() => toggle(id)} title={hint}>
              <span className="chev" aria-hidden>{isOpen ? '▾' : '▸'}</span>
              <span className="accl">{label}</span>
              <span className="accsum mono">{sum}</span>
            </button>
            {isOpen && (
              <div className="accbody">
                {rows && (gap ? <div className="gapnote">NO DATA · recording gap</div> : null)}
                {rows && (rows.length ? <div className="readout flat"><Rows tr={tr} idx={idx} gap={gap} rows={rows} /></div> : <p className="muted small">Nothing in this group was recorded on this trip.</p>)}
                {id === 'driver' && <p className="muted small">Clutch, brake and steering have no verified PID on the RZ34, so they are not shown.</p>}
                {id === 'thermals' && <p className="muted small">Temps are polled about every 5 s; a stale label shows how old the last real reading is.</p>}
                {id === 'shifts' && <ShiftsPanel tr={tr} shifts={shifts} pinned={pinned} focused={focused} onPick={onPick} onFocus={onFocus} onUnpin={onUnpin} />}
                {id === 'recording' && <DiagPanel tr={tr} shifts={shifts} prov={prov} units={units} setUnits={setUnits} onSeek={onSeekMs} />}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
