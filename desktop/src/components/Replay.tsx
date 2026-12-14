/**
 * Replay workspace (v0.12 instrument-panel layout). One cursor drives everything: the playback clock's
 * sample index feeds the instruments, the RZ34 stage, the route map, the shift event lane, the charts and
 * the context panel, so the gear never reads differently in two places ("4 → 3 · SHIFTING", then "3",
 * or "—" when it isn't known; N and R are never inferred).
 *
 *   ┌ instruments ┐┌ stage: Wireframe | Route Map | Both ┐┌ context: Drive · Shifts · Thermals · Diag ┐
 *   └─────────────┘└──────────────────────────────────────┘└──────────────────────────────────────────┘
 *   shift event lane (pills, rev-match + boost-recovery windows of the pinned shift)
 *   synchronised charts (Workbench)
 *
 * Honest values: every readout says measured / derived / stale / not recorded; recording gaps show NO DATA.
 * A trip without GPS keeps the wireframe, lanes and charts; Both is offered only when the stage is wide
 * enough for the map to stay readable.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Trip } from '../analysis';
import { COLORS, type Lane } from '../channels';
import { inGap, readingAt, fmtClock } from '../playback';
import { prefs } from '../platform';
import { activeShift, canShowBoth, focusRange, gearView, RPM_SCALE_MAX, rpmStrip } from '@core/cockpit/replayModel';
import { boostText, gearKnown, studioShifts, type StudioShift } from '../shifts';
import { hasGps, ReplayMap } from './ReplayMap';
import { RZ34Stage } from './RZ34Stage';
import { LEFT, RIGHT, Workbench, type View } from './Workbench';

type Win = 60 | 300 | 0; // seconds shown; 0 = whole trip
type StageMode = 'wireframe' | 'map' | 'both';
type Ctx = 'drive' | 'shifts' | 'thermals' | 'diag';

export const ACCENTS: { id: string; label: string; color: string }[] = [
  { id: 'zYellow', label: 'Z-Yellow', color: '#F5C400' }, { id: 'nismoRed', label: 'NISMO Red', color: '#E8203A' },
  { id: 'cyan', label: 'Electric Cyan', color: '#1FD2E8' }, { id: 'amber', label: 'Amber', color: '#FF9E1B' }, { id: 'white', label: 'White', color: '#EDEEF0' },
];
const SEM = { ok: '#3DDC97', warn: '#FFB020', crit: '#FF4D4F', boost: '#1FD2E8' };
const F = (c: number) => c * 9 / 5 + 32;
const mph = (kmh: number) => Math.round(kmh * 0.621371);
const psi = (kpa: number) => kpa * 0.145038;

const tempCol = (tr: Trip, ...keys: string[]) => keys.find((k) => tr.b.columns[k]?.some((v) => v != null)) ?? keys[0];
const pedalKey = (tr: Trip) => (tr.b.columns['v.pedal'] ? 'v.pedal' : 'throttle');

function lanesFor(tr: Trip): Lane[] {
  const iat = tempCol(tr, 'v.iat', 'v.iatSensor', 'v.iatSensor2');
  const thr = pedalKey(tr);
  return [
    { id: 'speed', label: 'Speed', unit: 'km/h', keys: [{ col: 'speed', label: 'Speed', color: COLORS.speed }], digits: 0 },
    { id: 'rpm', label: 'RPM', unit: 'rpm', keys: [{ col: 'rpm', label: 'RPM', color: COLORS.rpm }], fixed: [0, RPM_SCALE_MAX], digits: 0 },
    { id: 'boost', label: 'Boost', unit: 'kPa', keys: [{ col: 'boost', label: 'Boost', color: COLORS.boost }], digits: 0 },
    { id: 'thr', label: thr === 'v.pedal' ? 'Pedal' : 'Throttle', unit: '%', keys: [{ col: thr, label: thr === 'v.pedal' ? 'Pedal' : 'Throttle', color: COLORS.throttle }], fixed: [0, 100], digits: 0 },
    { id: 'gear', label: 'Gear', unit: '', keys: [{ col: 'gear', label: 'Gear', color: COLORS.gear }], fixed: [0, 6.5], integer: true, digits: 0 },
    { id: 'temps', label: 'Coolant / Oil / IAT', unit: '°C', keys: [{ col: 'v.coolant', label: 'Coolant', color: COLORS.coolant }, { col: 'v.oil', label: 'Oil', color: COLORS.oil }, { col: iat, label: 'IAT', color: COLORS.iat }], digits: 0 },
  ];
}

/** One reading at the cursor, with its honesty label. */
type Reading = { v: number | null; state: 'measured' | 'stale' | 'gap' | 'none' | 'missing'; ageMs: number | null };
function read(tr: Trip, key: string, idx: number, gap: boolean, staleMs: number): Reading {
  const col = tr.b.columns[key];
  if (!col || col.every((x) => x == null)) return { v: null, state: 'missing', ageMs: null };
  if (gap) return { v: null, state: 'gap', ageMs: null };
  const { v, ageMs } = readingAt(col, tr.fresh[key], tr.b.columns.t as number[], idx);
  if (v == null) return { v: null, state: 'none', ageMs: null };
  return { v, ageMs, state: ageMs != null && ageMs > staleMs ? 'stale' : 'measured' };
}
const stateText = (r: Reading, sub?: string) =>
  r.state === 'missing' ? 'not recorded this trip' : r.state === 'gap' ? 'no data · gap' : r.state === 'none' ? 'no reading' : r.state === 'stale' ? `STALE · ${Math.round((r.ageMs ?? 0) / 1000)} s old` : sub ?? 'measured';

export function Replay({ tr, idx, elapsedMs, playing, seekIdx, pinnedK, setPinnedK }: {
  tr: Trip; idx: number; elapsedMs: number; playing: boolean; seekIdx: (i: number) => void;
  pinnedK: number | null; setPinnedK: (k: number | null) => void;
}) {
  const lanes = useMemo(() => lanesFor(tr), [tr]);
  const shifts = useMemo(() => studioShifts(tr), [tr]);
  const known = useMemo(() => gearKnown(tr), [tr]);
  const gps = hasGps(tr);
  const [win, setWin] = useState<Win>(prefs.get('replayWin', 300));
  const [custom, setCustom] = useState<View | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const [stage, setStage] = useState<StageMode>(prefs.get('replayStage', 'both'));
  const [ctx, setCtx] = useState<Ctx>(prefs.get('replayCtx', 'drive'));
  const [accentId, setAccentId] = useState<string>(prefs.get('accent', 'zYellow'));
  const [pickAccent, setPickAccent] = useState(false);
  const [ctxOpen, setCtxOpen] = useState<boolean>(prefs.get('replayCtxOpen', true));
  const [staticStage, setStaticStage] = useState<boolean>(prefs.get('stageStatic', false));
  const shiftRpm = prefs.get('shiftRpm', 6200);
  useEffect(() => prefs.set('replayWin', win), [win]);
  useEffect(() => prefs.set('replayStage', stage), [stage]);
  useEffect(() => prefs.set('replayCtx', ctx), [ctx]);
  useEffect(() => prefs.set('accent', accentId), [accentId]);
  useEffect(() => prefs.set('replayCtxOpen', ctxOpen), [ctxOpen]);
  useEffect(() => prefs.set('stageStatic', staticStage), [staticStage]);
  useEffect(() => { setCustom(null); setFocused(null); }, [tr]);
  const accent = (ACCENTS.find((a) => a.id === accentId) ?? ACCENTS[0]).color;

  // stage width decides whether Both is offered (map + wireframe must both stay readable)
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageBox, setStageBox] = useState({ w: 800, h: 300 });
  useEffect(() => {
    const el = stageRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setStageBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Studio rule: the map half needs ~460 px to stay readable next to the wireframe (phone uses canShowBoth)
  const bothOk = gps && stageBox.w >= 760 && canShowBoth(stageBox.w * 0.6, stageBox.h - 40);
  const shown: StageMode = !gps ? 'wireframe' : stage === 'both' && !bothOk ? 'wireframe' : stage;

  const dur = Math.max(0.001, tr.sec[tr.sec.length - 1] ?? 0.001);
  const full: View = { x0: 0, x1: dur };
  const sec = elapsedMs / 1000;
  const view: View = custom ?? (win === 0 || win >= dur ? full : (() => {
    // the cursor rides at 75% of the window while playing, so you see what's coming
    const x0 = Math.max(0, Math.min(dur - win, sec - win * (playing ? 0.75 : 0.5)));
    return { x0, x1: x0 + win };
  })());

  const t = tr.s[idx]?.t ?? tr.t0;
  const gap = inGap(tr.b.columns.t as number[], tr.t0, elapsedMs);
  const pinned = pinnedK != null ? shifts.find((s) => s.k === pinnedK) ?? null : null;
  const live = activeShift(t, shifts);
  const gv = gap ? { text: '—', sub: 'NO DATA', kind: 'unknown' as const } : gearView(t, tr.s[idx], shifts, known);
  const boostR = read(tr, 'boost', idx, gap, 2000);
  const fx = {
    drive: !!live && !gap, wheels: !gap && (tr.s[idx]?.speed ?? 0) > 3, engine: !gap && (tr.s[idx]?.rpm ?? 0) > 400,
    intake: boostR.v == null ? 0 : Math.max(0, Math.min(1, boostR.v / 150)),
  };

  const focus = (w: StudioShift) => {
    const [a, b] = focusRange(tr.s, w);
    setCustom({ x0: (a - tr.t0) / 1000, x1: (b - tr.t0) / 1000 });
    setFocused(w.k); setPinnedK(w.k);
    seekIdx(indexBefore(tr, w.tStart));
  };
  const fit = () => { setCustom(null); setWin(0); setFocused(null); };

  return (
    <div className="replay cockpit" style={{ ['--acc' as string]: accent }}>
      <div className="ctop">
        <Instruments tr={tr} idx={idx} gap={gap} g={gv} known={known} accent={accent} shiftRpm={shiftRpm} />
        <div className="cstage" ref={stageRef}>
          <div className="stagebar">
            <div className="seg">
              <button className={shown === 'wireframe' ? 'on' : ''} onClick={() => setStage('wireframe')}>Wireframe</button>
              <button className={shown === 'map' ? 'on' : ''} disabled={!gps} title={gps ? '' : 'No GPS recorded on this trip'} onClick={() => setStage('map')}>Route Map</button>
              {bothOk && <button className={shown === 'both' ? 'on' : ''} onClick={() => setStage('both')}>Both</button>}
            </div>
            {tr.b.trip.source === 'sim' && <span className="pill demo">SIMULATED INPUTS</span>}
            {gv.kind === 'shifting' && <span className="pill acc">{gv.text} · SHIFTING</span>}
            {gap && <span className="gapnote">NO DATA · recording gap</span>}
            <span className="grow" />
            <button className={`mini ${staticStage ? 'on' : ''}`} onClick={() => setStaticStage(!staticStage)} title="Static stage: no wireframe, readouts unaffected">Static</button>
            <div className="accpick">
              <button className="mini" onClick={() => setPickAccent(!pickAccent)} title="Accent colour"><i className="sw" style={{ background: accent }} /> Accent</button>
              {pickAccent && (
                <div className="accpop">
                  {ACCENTS.map((a) => <button key={a.id} className={a.id === accentId ? 'on' : ''} onClick={() => { setAccentId(a.id); setPickAccent(false); }}><i className="sw" style={{ background: a.color }} />{a.label}</button>)}
                  <p className="muted small">Warning and shift colours stay fixed.</p>
                </div>
              )}
            </div>
          </div>
          <div className={`stagebody ${shown}`}>
            {shown !== 'map' && <RZ34Stage fx={fx} accent={accent} dim={gap} staticOnly={staticStage}>
              <div className="fxchips">
                <span className={fx.drive ? 'on' : ''}>DRIVETRAIN</span><span className={fx.intake > 0.15 ? 'on' : ''}>INTAKE {boostR.v == null ? '—' : `${psi(boostR.v).toFixed(1)} psi`}</span><span className={fx.wheels ? 'on' : ''}>WHEELS</span>
              </div>
              {!gps && <div className="nogpsnote muted small">No GPS on this trip: wireframe, lanes and charts still replay.</div>}
            </RZ34Stage>}
            {shown !== 'wireframe' && <ReplayMap tr={tr} idx={idx} onSeek={seekIdx} />}
          </div>
        </div>
        <div className={`cctx ${ctxOpen ? '' : 'closed'}`}>
          <button className="ctxtoggle" onClick={() => setCtxOpen(!ctxOpen)} title={ctxOpen ? 'Collapse panel' : 'Open panel'}>{ctxOpen ? '›' : '‹'}</button>
          {ctxOpen && <>
            <div className="seg ctxtabs">
              {([['drive', 'Drive'], ['shifts', `Shifts${shifts.length ? ` ${shifts.length}` : ''}`], ['thermals', 'Thermals'], ['diag', 'Diagnostics']] as [Ctx, string][]).map(([k, l]) => <button key={k} className={ctx === k ? 'on' : ''} onClick={() => setCtx(k)}>{l}</button>)}
            </div>
            <div className="ctxbody">
              {ctx === 'drive' && <DrivePanel tr={tr} idx={idx} gap={gap} />}
              {ctx === 'shifts' && <ShiftsPanel tr={tr} shifts={shifts} pinned={pinned} focused={focused} onPick={(w) => { setPinnedK(w.k); seekIdx(w.idx); }} onFocus={focus} onUnpin={() => setPinnedK(null)} />}
              {ctx === 'thermals' && <ThermalPanel tr={tr} idx={idx} gap={gap} />}
              {ctx === 'diag' && <DiagPanel tr={tr} shifts={shifts} onSeek={(ms) => seekIdx(indexBefore(tr, tr.t0 + ms))} />}
            </div>
          </>}
        </div>
      </div>
      <div className="wbhead">
        <span className="label">TIMELINE</span>
        <div className="seg">
          {([[60, '1 min'], [300, '5 min'], [0, 'Fit Trip']] as [Win, string][]).map(([w, l]) => <button key={w} className={!custom && win === w ? 'on' : ''} onClick={() => (w === 0 ? fit() : (setWin(w), setCustom(null), setFocused(null)))}>{l}</button>)}
        </div>
        {focused != null && <span className="pill acc">FOCUS · shift {shifts.find((s) => s.k === focused)?.from} → {shifts.find((s) => s.k === focused)?.to} <button className="link" onClick={() => { setCustom(null); setFocused(null); }}>clear</button></span>}
        <span className="muted small">click or drag = seek · scroll = zoom · shift + drag = pan · tap a shift pill to pin it · hatched = recording gap</span>
      </div>
      <ShiftLane tr={tr} view={view} shifts={shifts} pinned={pinned} cursorSec={sec} accent={accent} onPick={(w) => { setPinnedK(w.k); setCtx('shifts'); setCtxOpen(true); seekIdx(w.idx); }} />
      <Workbench trips={[tr]} lanes={lanes} xMode="time" view={view} setView={(v) => setCustom(v)} fullView={full} rpmRanges={[null]} cursor={idx} setCursor={(i) => { if (i != null) seekIdx(i); }} scrub />
    </div>
  );
}

function indexBefore(tr: Trip, t: number) {
  let lo = 0, hi = tr.s.length - 1;
  if (hi < 0 || t <= tr.s[0].t) return 0;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (tr.s[m].t <= t) lo = m; else hi = m - 1; }
  return lo;
}

/* ------------------------------------------------------------------ instruments (left column) */

function Instruments({ tr, idx, gap, g, known, accent, shiftRpm }: { tr: Trip; idx: number; gap: boolean; g: { text: string; sub: string; kind: 'shifting' | 'gear' | 'unknown' }; known: boolean; accent: string; shiftRpm: number }) {
  const sp = read(tr, 'speed', idx, gap, 2000);
  const rpm = read(tr, 'rpm', idx, gap, 2000);
  const strip = rpmStrip(rpm.v, 35, shiftRpm);
  const rows: [string, string, number][] = [['Oil', 'v.oil', 12_000], ['Coolant', 'v.coolant', 12_000]];
  return (
    <div className="cinst">
      <div className="sg">
        <div className="spd">
          <span className={`mono big ${sp.v == null ? 'na' : ''}`}>{sp.v == null ? '—' : mph(sp.v)}</span>
          <span className="muted small">MPH · {stateText(sp, sp.v != null ? `${Math.round(sp.v)} km/h` : undefined)}</span>
        </div>
        <div className={`gear ${g.kind}`}>
          <span className="mono">{g.text}</span>
          <span className="small">{g.sub}</span>
        </div>
      </div>
      <div className="rpmstrip" aria-label="RPM strip, linear 0 to 7,000">
        <div className="segs">{strip.segs.map((s, i) => <i key={i} className={s.lit ? `lit ${s.zone}` : ''} style={s.lit && s.zone === 'normal' ? { background: accent } : undefined} />)}</div>
        <div className="tmark" style={{ left: `${strip.targetFrac * 100}%` }} title={`Shift marker ${shiftRpm.toLocaleString()} rpm`} />
        <div className="rpmnum"><span className="mono">{rpm.v == null ? '—' : Math.round(rpm.v).toLocaleString()}</span><span className="muted small">RPM · │ shift {shiftRpm.toLocaleString()} · max {RPM_SCALE_MAX.toLocaleString()}</span></div>
      </div>
      <div className="tiles">
        {rows.map(([l, k, st]) => { const r = read(tr, k, idx, gap, st); return <Tile key={k} label={l} r={r} fmt={(v) => `${Math.round(F(v))}°F`} />; })}
        <Tile label="Boost" r={read(tr, 'boost', idx, gap, 2000)} fmt={(v) => `${psi(v).toFixed(1)} psi`} />
        <Tile label={pedalKey(tr) === 'v.pedal' ? 'Pedal' : 'Throttle'} r={read(tr, pedalKey(tr), idx, gap, 2000)} fmt={(v) => `${Math.round(v)} %`} />
      </div>
      <div className="srcline muted small">Source: {tr.b.trip.source ?? 'unknown'} · gear {known ? '≈ from speed/rpm ratio' : 'not available on this trip'}</div>
    </div>
  );
}

function Tile({ label, r, fmt }: { label: string; r: Reading; fmt: (v: number) => string }) {
  return (
    <div className={`tile ${r.state}`}>
      <span className="tl">{label}</span>
      <span className="mono tv">{r.v == null ? '—' : fmt(r.v)}</span>
      <span className="ts">{stateText(r)}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ context panel */

function Rows({ tr, idx, gap, rows }: { tr: Trip; idx: number; gap: boolean; rows: { label: string; key: string; fmt: (v: number) => string; sub?: (v: number) => string; staleMs?: number; note?: string }[] }) {
  return <>{rows.map((x) => {
    const r = read(tr, x.key, idx, gap, x.staleMs ?? 2000);
    return (
      <div key={x.label} className={`rrow ${r.v == null ? 'na' : ''}`}>
        <span className="rl">{x.label}</span>
        <span className="rv mono">{r.v == null ? '—' : x.fmt(r.v)}</span>
        <span className="rs muted small">{stateText(r, r.v != null && x.sub ? x.sub(r.v) : x.note)}</span>
      </div>
    );
  })}</>;
}

function DrivePanel({ tr, idx, gap }: { tr: Trip; idx: number; gap: boolean }) {
  const has = (k: string) => tr.b.columns[k]?.some((v) => v != null);
  return (
    <div className="readout flat">
      {gap && <div className="gapnote">NO DATA · recording gap</div>}
      <Rows tr={tr} idx={idx} gap={gap} rows={[
        { label: 'Speed', key: 'speed', fmt: (v) => `${mph(v)} mph`, sub: (v) => `${Math.round(v)} km/h` },
        { label: 'RPM', key: 'rpm', fmt: (v) => `${Math.round(v)}` },
        { label: 'Boost', key: 'boost', fmt: (v) => `${psi(v).toFixed(1)} psi`, sub: (v) => `${Math.round(v)} kPa` },
        { label: pedalKey(tr) === 'v.pedal' ? 'Pedal' : 'Throttle', key: pedalKey(tr), fmt: (v) => `${Math.round(v)} %` },
        ...(has('gLon') ? [{ label: 'Long. G', key: 'gLon', fmt: (v: number) => v.toFixed(2), note: 'phone sensor' }] : []),
        ...(has('gLat') ? [{ label: 'Lat. G', key: 'gLat', fmt: (v: number) => v.toFixed(2), note: 'phone sensor' }] : []),
        ...(has('v.turboRpm') ? [{ label: 'Turbo', key: 'v.turboRpm', fmt: (v: number) => `${Math.round(v / 1000)}k rpm` }] : []),
      ]} />
      <p className="muted small">Not recorded on the RZ34 (no verified PID): clutch, steering, brake pressure, ABS/VDC, wheel speeds.</p>
    </div>
  );
}

function ThermalPanel({ tr, idx, gap }: { tr: Trip; idx: number; gap: boolean }) {
  const has = (k: string) => tr.b.columns[k]?.some((v) => v != null);
  const iat = tempCol(tr, 'v.iat', 'v.iatSensor');
  const T = (v: number) => `${Math.round(F(v))} °F`, C = (v: number) => `${Math.round(v)} °C`;
  return (
    <div className="readout flat">
      {gap && <div className="gapnote">NO DATA · recording gap</div>}
      <Rows tr={tr} idx={idx} gap={gap} rows={[
        { label: 'Oil', key: 'v.oil', fmt: T, sub: C, staleMs: 12_000 },
        { label: 'Coolant', key: 'v.coolant', fmt: T, sub: C, staleMs: 12_000 },
        { label: 'Intake air', key: iat, fmt: T, sub: C, staleMs: 12_000 },
        ...(has('v.iatSensor2') ? [{ label: 'Intake S2', key: 'v.iatSensor2', fmt: T, sub: (v: number) => `${C(v)} · not verified as charge-air`, staleMs: 12_000 }] : []),
        ...(has('v.cact') ? [{ label: 'Charge-air', key: 'v.cact', fmt: T, sub: C, staleMs: 12_000 }] : []),
        ...(has('v.catTemp1') ? [{ label: 'Catalyst', key: 'v.catTemp1', fmt: T, sub: C, staleMs: 12_000 }] : []),
      ]} />
      <p className="muted small">Temps are polled every ~5 s on the RZ34: the age shows how old the last real reading is. Intake and charge-air stay separate until charge-air is verified.</p>
    </div>
  );
}

function ShiftCard({ w, at }: { w: StudioShift; at: string }) {
  const q = w.quality ?? null;
  return (
    <div className="shiftcard">
      <div className="sch"><b className="mono">{w.from} → {w.to}</b>{q && <span className={`pill ${q === 'smooth' ? 'good' : q === 'rough' ? 'bad' : 'ok'}`}>{q}</span>}<span className="muted small mono">lock @ {at}</span></div>
      <dl>
        <dt>Event score</dt><dd>{w.score == null ? '—' : <><b className="mono">{w.score}</b> <span className="muted small">derived · rev-match, slip, duration</span></>}</dd>
        <dt>Rev-match</dt><dd>{w.rev ? <span className="mono">◇ {w.rev.target.toLocaleString()} · ● {w.rev.actual.toLocaleString()} ({w.rev.pct > 0 ? '+' : ''}{w.rev.pct} %)</span> : '—'}</dd>
        <dt>Duration</dt><dd className="mono">{w.ms != null ? `${w.ms} ms` : <span className="muted">not measured (event only)</span>}</dd>
        <dt>Clutch slip</dt><dd>{w.slip == null ? <span className="muted">not recorded</span> : w.slip ? <span className="bad-text">slip seen</span> : 'none'}</dd>
        <dt>Boost recovery</dt><dd className={w.boost.state === 'notReached' ? 'bad-text' : ''}>{boostText(w.boost)}</dd>
      </dl>
    </div>
  );
}

function ShiftsPanel({ tr, shifts, pinned, focused, onPick, onFocus, onUnpin }: { tr: Trip; shifts: StudioShift[]; pinned: StudioShift | null; focused: number | null; onPick: (w: StudioShift) => void; onFocus: (w: StudioShift) => void; onUnpin: () => void }) {
  if (!shifts.length) return <p className="muted small">No shifts detected on this trip{gearKnown(tr) ? '' : ' (no gear signal: phone- or watch-only recording)'}.</p>;
  const at = (w: StudioShift) => fmtClock(w.tLock - tr.t0);
  return (
    <div className="shifts">
      {pinned && (
        <div className="pinned">
          <div className="label">PINNED · {at(pinned)} <button className="link" onClick={onUnpin}>unpin</button> {focused !== pinned.k && <button className="mini" onClick={() => onFocus(pinned)}>Focus Shift</button>}</div>
          <ShiftCard w={pinned} at={at(pinned)} />
        </div>
      )}
      <div className="label">ALL SHIFTS · {shifts[0].from_ === 'log' ? "phone's shift log" : 'shift events (no duration/slip)'}</div>
      <div className="slist">
        {shifts.map((w) => (
          <button key={w.k} className={`srow ${pinned?.k === w.k ? 'on' : ''}`} onClick={() => onPick(w)} onDoubleClick={() => onFocus(w)}>
            <span className="mono">{at(w)}</span><b className="mono">{w.from} → {w.to}</b>
            <span className="mono">{w.score ?? '—'}</span>
            <span className={`small ${w.boost.state === 'notReached' ? 'bad-text' : 'muted'}`}>{w.boost.state === 'ok' ? `${(w.boost.ms / 1000).toFixed(1)} s` : w.boost.state === 'notReached' ? 'not reached' : '—'}</span>
          </button>
        ))}
      </div>
      <p className="muted small">Score is derived (100 − rev-match error − slip − slow shift), not measured. Double-click a shift to focus it.</p>
    </div>
  );
}

function DiagPanel({ tr, shifts, onSeek }: { tr: Trip; shifts: StudioShift[]; onSeek: (ms: number) => void }) {
  return (
    <div className="diag">
      <div className="label">RECORDING GAPS</div>
      {tr.gaps.length ? tr.gaps.map((g, i) => (
        <button key={i} className="srow" onClick={() => onSeek(g.fromT - tr.t0)}>
          <span className="mono">{fmtClock(g.fromT - tr.t0)}</span><span className="mono">{((g.toT - g.fromT) / 1000).toFixed(1)} s</span>
          <span className="small muted">{g.explained ? 'OBD link drop' : 'unexplained'}</span>
        </button>
      )) : <p className="muted small">None: every second has samples.</p>}
      <div className="label">CHANNELS</div>
      <table className="chans small"><tbody>
        {tr.b.channels.filter((c) => !['t', 'lat', 'lon', 'alt', 'heading'].includes(c.key)).slice(0, 30).map((c) => (
          <tr key={c.key}><td>{c.label}</td><td className="mono">{c.hz == null ? '—' : `${c.hz.toFixed(c.hz < 1 ? 2 : 1)} Hz`}</td><td className="muted">{c.readings}</td></tr>
        ))}
      </tbody></table>
      <p className="muted small">{shifts.length} shift{shifts.length === 1 ? '' : 's'} · app {tr.b.app.version} · source {tr.b.trip.source ?? 'unknown'}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ shift event lane */

function ShiftLane({ tr, view, shifts, pinned, cursorSec, accent, onPick }: { tr: Trip; view: View; shifts: StudioShift[]; pinned: StudioShift | null; cursorSec: number; accent: string; onPick: (w: StudioShift) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(900);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 40, plotW = Math.max(50, w - LEFT - RIGHT);
  const X = (s: number) => LEFT + ((s - view.x0) / (view.x1 - view.x0)) * plotW;
  const S = (tms: number) => (tms - tr.t0) / 1000;
  const inView = shifts.filter((s) => S(s.tLock) >= view.x0 - 1 && S(s.tStart) <= view.x1 + 1);
  // pills packed into two rows so labels never overlap
  const rowEnd = [-Infinity, -Infinity];
  const pills = inView.map((s) => {
    const label = `${s.from}→${s.to}`;
    const x = X(S(s.tLock)), pw = 8 + label.length * 6.6;
    const r = x - pw / 2 >= rowEnd[0] + 3 ? 0 : x - pw / 2 >= rowEnd[1] + 3 ? 1 : -1;
    if (r >= 0) rowEnd[r] = x + pw / 2;
    return { s, label, x, pw, r };
  });
  const p = pinned;
  const shade = p ? {
    rev: [X(S(p.tStart)), X(S(p.tLock))] as const,
    boost: p.boost.state === 'ok' ? [X(S(p.tLock)), X(S(p.boost.tEnd))] as const : p.boost.state === 'notReached' ? [X(S(p.tLock)), X(S(p.tLock + 5000))] as const : null,
  } : null;
  const cx = X(cursorSec);
  return (
    <div className="shiftlane" ref={ref}>
      <svg width={w} height={H}>
        <text x={10} y={16} className="lanel">SHIFTS</text>
        <text x={10} y={30} className="lanes">{shifts.length ? `${shifts.length} · tap to pin` : 'none detected'}</text>
        <rect x={LEFT} y={2} width={plotW} height={H - 4} fill="#0d1117" />
        <defs><clipPath id="slclip"><rect x={LEFT} y={0} width={plotW} height={H} /></clipPath></defs>
        <g clipPath="url(#slclip)">
          {tr.gaps.map((g, i) => <rect key={i} x={X(S(g.fromT))} y={2} width={Math.max(1, X(S(g.toT)) - X(S(g.fromT)))} height={H - 4} fill="url(#hatch)" opacity={0.6} />)}
          <defs><pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="4" stroke="rgba(255,255,255,0.3)" strokeWidth="1.5" /></pattern></defs>
          {shade && <rect x={shade.rev[0]} y={2} width={Math.max(2, shade.rev[1] - shade.rev[0])} height={H - 4} fill={accent} opacity={0.18} />}
          {shade?.boost && <rect x={shade.boost[0]} y={2} width={Math.max(2, shade.boost[1] - shade.boost[0])} height={H - 4} fill={p!.boost.state === 'ok' ? SEM.boost : SEM.crit} opacity={0.12} />}
          {inView.map((s) => <line key={`l${s.k}`} x1={X(S(s.tLock))} x2={X(S(s.tLock))} y1={2} y2={H - 2} stroke={p?.k === s.k ? accent : 'rgba(255,255,255,0.25)'} />)}
          {pills.filter((q) => q.r >= 0).map((q) => (
            <g key={q.s.k} className="spill" onClick={() => onPick(q.s)} style={{ cursor: 'pointer' }}>
              <rect x={q.x - q.pw / 2} y={4 + q.r * 17} width={q.pw} height={15} rx={7.5} fill="#0A0B0C" stroke={p?.k === q.s.k ? accent : q.s.boost.state === 'notReached' ? SEM.crit : 'rgba(255,255,255,0.35)'} strokeWidth={1} />
              <text x={q.x} y={15 + q.r * 17} textAnchor="middle" className="pilltext" fill={p?.k === q.s.k ? accent : '#E8ECF1'}>{q.label}</text>
            </g>
          ))}
          {p && shade?.boost && p.boost.state === 'notReached' && <text x={shade.boost[0] + 4} y={H - 6} className="pilltext" fill={SEM.crit}>Target not reached</text>}
          {cx >= LEFT && cx <= LEFT + plotW && <line x1={cx} x2={cx} y1={0} y2={H} stroke="#F5B800" strokeWidth={1.5} />}
        </g>
      </svg>
    </div>
  );
}
