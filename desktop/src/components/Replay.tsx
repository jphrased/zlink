/**
 * Replay workspace: map + readout on top, synchronized charts below, all driven by the playback clock's
 * sample index. Readouts show the value the car last reported and, for slow channels, how old that reading
 * is; inside a recording gap they say NO DATA instead of holding a stale number.
 */
import { useMemo, useState } from 'react';
import type { Trip } from '../analysis';
import { COLORS, type Lane } from '../channels';
import { inGap, readingAt } from '../playback';
import { ReplayMap } from './ReplayMap';
import { Workbench, type View } from './Workbench';

type Win = 60 | 300 | 0; // seconds shown; 0 = whole trip

const tempCol = (tr: Trip, ...keys: string[]) => keys.find((k) => tr.b.columns[k]?.some((v) => v != null)) ?? keys[0];

function lanesFor(tr: Trip): Lane[] {
  const iat = tempCol(tr, 'v.iat', 'v.iatSensor', 'v.iatSensor2');
  const thr = tr.b.columns['v.pedal'] ? 'v.pedal' : 'throttle';
  return [
    { id: 'speed', label: 'Speed', unit: 'km/h', keys: [{ col: 'speed', label: 'Speed', color: COLORS.speed }], digits: 0 },
    { id: 'rpm', label: 'RPM', unit: 'rpm', keys: [{ col: 'rpm', label: 'RPM', color: COLORS.rpm }], fixed: [0, 7500], digits: 0 },
    { id: 'boost', label: 'Boost', unit: 'kPa', keys: [{ col: 'boost', label: 'Boost', color: COLORS.boost }], digits: 0 },
    { id: 'thr', label: thr === 'v.pedal' ? 'Pedal' : 'Throttle', unit: '%', keys: [{ col: thr, label: thr === 'v.pedal' ? 'Pedal' : 'Throttle', color: COLORS.throttle }], fixed: [0, 100], digits: 0 },
    { id: 'gear', label: 'Gear', unit: '', keys: [{ col: 'gear', label: 'Gear', color: COLORS.gear }], fixed: [0, 6.5], integer: true, digits: 0 },
    { id: 'temps', label: 'Coolant / Oil / IAT', unit: '°C', keys: [{ col: 'v.coolant', label: 'Coolant', color: COLORS.coolant }, { col: 'v.oil', label: 'Oil', color: COLORS.oil }, { col: iat, label: 'IAT', color: COLORS.iat }], digits: 0 },
  ];
}

export function Replay({ tr, idx, elapsedMs, playing, seekIdx }: { tr: Trip; idx: number; elapsedMs: number; playing: boolean; seekIdx: (i: number) => void }) {
  const lanes = useMemo(() => lanesFor(tr), [tr]);
  const [win, setWin] = useState<Win>(300);
  const [custom, setCustom] = useState<View | null>(null);
  const dur = Math.max(0.001, tr.sec[tr.sec.length - 1] ?? 0.001);
  const full: View = { x0: 0, x1: dur };
  const sec = elapsedMs / 1000;
  const view: View = custom ?? (win === 0 || win >= dur ? full : (() => {
    // the cursor rides at 75% of the window while playing, so you see what's coming
    const x0 = Math.max(0, Math.min(dur - win, sec - win * (playing ? 0.75 : 0.5)));
    return { x0, x1: x0 + win };
  })());

  return (
    <div className="replay">
      <div className="rtop">
        <ReplayMap tr={tr} idx={idx} onSeek={seekIdx} />
        <Readout tr={tr} idx={idx} elapsedMs={elapsedMs} />
      </div>
      <div className="wbhead">
        <span className="label">CHARTS</span>
        <div className="seg">
          {([[60, '1 min'], [300, '5 min'], [0, 'Whole trip']] as [Win, string][]).map(([w, l]) => <button key={w} className={!custom && win === w ? 'on' : ''} onClick={() => { setWin(w); setCustom(null); }}>{l}</button>)}
        </div>
        <span className="muted small">click or drag = seek · scroll = zoom · shift + drag = pan · hatched = recording gap · steps = slow sensor (no interpolation)</span>
      </div>
      <Workbench trips={[tr]} lanes={lanes} xMode="time" view={view} setView={(v) => setCustom(v)} fullView={full} rpmRanges={[null]} cursor={idx} setCursor={(i) => { if (i != null) seekIdx(i); }} scrub />
    </div>
  );
}

const F = (c: number) => c * 9 / 5 + 32;
type Row = { label: string; key: string; fmt: (v: number) => string; sub?: (v: number) => string; slow?: boolean };

function Readout({ tr, idx, elapsedMs }: { tr: Trip; idx: number; elapsedMs: number }) {
  const t = tr.b.columns.t as number[];
  const gap = inGap(t, tr.t0, elapsedMs);
  const iat = tempCol(tr, 'v.iat', 'v.iatSensor', 'v.iatSensor2');
  const rows: Row[] = [
    { label: 'Speed', key: 'speed', fmt: (v) => `${Math.round(v * 0.621371)} mph`, sub: (v) => `${Math.round(v)} km/h` },
    { label: 'Gear', key: 'gear', fmt: (v) => (v ? String(Math.round(v)) : 'N') },
    { label: 'RPM', key: 'rpm', fmt: (v) => `${Math.round(v)}` },
    { label: 'Boost', key: 'boost', fmt: (v) => `${(v * 0.145038).toFixed(1)} psi`, sub: (v) => `${Math.round(v)} kPa` },
    { label: tr.b.columns['v.pedal'] ? 'Pedal' : 'Throttle', key: tr.b.columns['v.pedal'] ? 'v.pedal' : 'throttle', fmt: (v) => `${Math.round(v)} %` },
    { label: 'Oil', key: 'v.oil', fmt: (v) => `${Math.round(F(v))} °F`, sub: (v) => `${Math.round(v)} °C`, slow: true },
    { label: 'Coolant', key: 'v.coolant', fmt: (v) => `${Math.round(F(v))} °F`, sub: (v) => `${Math.round(v)} °C`, slow: true },
    { label: 'Intake air', key: iat, fmt: (v) => `${Math.round(F(v))} °F`, sub: (v) => `${Math.round(v)} °C`, slow: true },
  ];
  return (
    <div className="readout">
      <div className="label">AT CURSOR</div>
      {gap && <div className="gapnote">NO DATA · recording gap</div>}
      {rows.map((r) => {
        const col = tr.b.columns[r.key];
        const { v, ageMs } = readingAt(col, tr.fresh[r.key], t, idx);
        const missing = !col || col.every((x) => x == null);
        const stale = ageMs != null && ageMs > (r.slow ? 12_000 : 2_000);
        return (
          <div key={r.label} className={`rrow ${gap || v == null ? 'na' : ''}`}>
            <span className="rl">{r.label}</span>
            <span className="rv mono">{gap ? '—' : v == null ? '—' : r.fmt(v)}</span>
            <span className="rs muted small">
              {missing ? 'not recorded this trip' : gap ? 'no data' : v == null ? 'no reading' : stale ? `${Math.round(ageMs! / 1000)} s old` : r.sub ? r.sub(v) : ''}
            </span>
          </div>
        );
      })}
      <p className="muted small">Temps are polled every ~5 s on the RZ34: the age shows how old the last real reading is.</p>
    </div>
  );
}
