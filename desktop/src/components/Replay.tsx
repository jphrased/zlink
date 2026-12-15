/**
 * Replay workspace (v0.12 instrument panel). One cursor drives everything: the playback clock's sample
 * index feeds the instruments, the RZ34 stage, the route map, the shift lane, the charts and the context
 * panel, so the gear never reads differently in two places ("4 → 3 · SHIFTING", then "3", or "—" when it
 * isn't known; N and R are never inferred). One unit system (prefs 'units') for readouts, lanes and axes.
 *
 *   ┌ instruments ┐┌ stage: Wireframe | Route Map | Both  ⤢ ┐┌ context: Drive · Shifts · Thermals · Diagnostics ┐
 *   shift event lane (pills, rev-match + boost-recovery windows of the pinned shift)
 *   synchronised charts (RPM, Boost, Pedal by default; add Speed, Gear, Temps, G)
 *
 * Honest values: every readout says measured / stale / not recorded / gap; PID provenance lives in tooltips
 * and the Diagnostics tab. A trip without GPS keeps the stage, lanes and charts.
 */
import { useNarrow } from '../useNarrow';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Trip } from '../analysis';
import { COLORS, type Lane } from '../channels';
import { inGap, readingAt, fmtClock } from '../playback';
import { prefs } from '../platform';
import { canShowBoth, focusRange, gearView, idxAtTime, RPM_SCALE_MAX } from '@core/cockpit/replayModel';
import { boostText, gearKnown, studioShifts, type StudioShift } from '../shifts';
import { fmtU, ucol, unitOf, withUnits, type Units } from '../units';
import { hasGps, ReplayMap } from './ReplayMap';
import { RZ34Stage } from './RZ34Stage';
import { Tach } from './Tach';
import { LEFT, RIGHT, Workbench, type View } from './Workbench';

type Win = 60 | 300 | 0; // seconds shown; 0 = whole trip
type StageMode = 'wireframe' | 'map' | 'both';
type Ctx = 'drive' | 'shifts' | 'thermals' | 'diag';
type Expand = 'none' | 'stage' | 'charts';
type LaneId = 'rpm' | 'boost' | 'pedal' | 'speed' | 'gear' | 'temps' | 'g';

export const ACCENTS: { id: string; label: string; color: string }[] = [
  { id: 'zYellow', label: 'Z-Yellow', color: '#F5C400' }, { id: 'nismoRed', label: 'NISMO Red', color: '#E8203A' },
  { id: 'cyan', label: 'Electric Cyan', color: '#1FD2E8' }, { id: 'amber', label: 'Amber', color: '#FF9E1B' }, { id: 'white', label: 'White', color: '#EDEEF0' },
];
const SEM = { ok: '#3DDC97', warn: '#FFB020', crit: '#FF4D4F', boost: '#1FD2E8' };

const tempCol = (tr: Trip, ...keys: string[]) => keys.find((k) => tr.b.columns[k]?.some((v) => v != null)) ?? keys[0];
const pedalKey = (tr: Trip) => (tr.b.columns['v.pedal'] ? 'v.pedal' : 'throttle');
const has = (tr: Trip, k: string) => !!tr.b.columns[k]?.some((v) => v != null);

const LANE_NAMES: [LaneId, string][] = [['rpm', 'RPM'], ['boost', 'Boost'], ['pedal', 'Pedal'], ['speed', 'Speed'], ['gear', 'Gear'], ['temps', 'Temps'], ['g', 'G-force']];
function lanesFor(tr: Trip, u: Units, on: LaneId[]): Lane[] {
  const iat = tempCol(tr, 'v.iat', 'v.iatSensor', 'v.iatSensor2');
  const thr = pedalKey(tr);
  const T = unitOf(u, 'temp');
  const all: Record<LaneId, Lane> = {
    rpm: { id: 'rpm', label: 'RPM', unit: 'rpm', keys: [{ col: 'rpm', label: 'RPM', color: COLORS.rpm }], fixed: [0, RPM_SCALE_MAX], digits: 0 },
    boost: { id: 'boost', label: 'Boost', unit: unitOf(u, 'pressure'), keys: [{ col: ucol(u, 'boost'), label: 'Boost', color: COLORS.boost }], digits: u === 'us' ? 1 : 0 },
    pedal: { id: 'pedal', label: thr === 'v.pedal' ? 'Pedal' : 'Throttle', unit: '%', keys: [{ col: thr, label: thr === 'v.pedal' ? 'Pedal' : 'Throttle', color: COLORS.throttle }], fixed: [0, 100], digits: 0 },
    speed: { id: 'speed', label: 'Speed', unit: unitOf(u, 'speed'), keys: [{ col: ucol(u, 'speed'), label: 'Speed', color: COLORS.speed }], digits: 0 },
    gear: { id: 'gear', label: 'Gear', unit: '', keys: [{ col: 'gear', label: 'Gear', color: COLORS.gear }], fixed: [0, 6.5], integer: true, digits: 0 },
    temps: { id: 'temps', label: 'Coolant / Oil / Intake', unit: T, keys: [{ col: ucol(u, 'v.coolant'), label: 'Coolant', color: COLORS.coolant }, { col: ucol(u, 'v.oil'), label: 'Oil', color: COLORS.oil }, { col: ucol(u, iat), label: 'Intake', color: COLORS.iat }], digits: 0 },
    g: { id: 'g', label: 'Long / Lat G', unit: 'g', keys: [{ col: 'gLon', label: 'Long', color: COLORS.gLon }, { col: 'gLat', label: 'Lat', color: COLORS.gLat }], digits: 2 },
  };
  return LANE_NAMES.map(([id]) => id).filter((id) => on.includes(id)).map((id) => all[id]);
}

/** One reading at the cursor, with its honesty label. Values stay in recorded units here. */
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
  r.state === 'missing' ? 'not recorded' : r.state === 'gap' ? 'no data · gap' : r.state === 'none' ? 'no reading' : r.state === 'stale' ? `stale · ${Math.round((r.ageMs ?? 0) / 1000)} s old` : sub ?? '';

/** Where each primary value comes from: shown as a tooltip and in Diagnostics, never on the card. */
function provenance(tr: Trip): Record<string, string> {
  return {
    speed: 'Vehicle speed, OBD PID 0D (km/h from the ECU)',
    rpm: 'Engine speed, OBD PID 0C',
    boost: has(tr, 'v.baro') ? 'Manifold pressure (PID 0B) minus barometric pressure (PID 33): gauge boost' : 'Manifold pressure (PID 0B) minus a standard atmosphere: gauge boost',
    pedal: pedalKey(tr) === 'v.pedal' ? 'Accelerator pedal, PID 49, rescaled for the RZ34 (12.9 % at rest → 0, 91 % floored → 100)' : 'Throttle plate, PID 11 (tops out near 82 % on the RZ34)',
    gear: 'Derived from the speed/rpm ratio against the FS6R31A ratios (6MT); no gear sensor on the bus',
    oil: 'Engine oil temperature, PID 5C (polled about every 5 s)',
    coolant: 'Coolant temperature, PID 05 (polled about every 5 s)',
    intake: 'Intake air temperature, PID 0F/68 sensor 1. Not charge-air: charge-air is unverified on the RZ34',
    gLon: 'Phone accelerometer, calibrated to the car at trip start',
    gLat: 'Phone accelerometer, calibrated to the car at trip start',
  };
}

function sourceLabel(tr: Trip): string {
  const src = tr.b.trip.source, hz = tr.b.channels.find((c) => c.key === 'rpm')?.hz;
  const chip = tr.b.diagnostics?.adapter?.chip;
  const rate = hz ? ` · ${hz.toFixed(1)} Hz` : '';
  if (src === 'sim') return 'Demo · simulated';
  if (src === 'obd') return `Recorded via ${chip ? (/STN2/i.test(chip) ? 'OBDLink MX+' : chip) : 'OBD'}${rate}`;
  if (src === 'phone') return 'Recorded on phone sensors only (no OBD)';
  if (src === 'watch') return 'Recorded on the watch only (no OBD)';
  return `Recorded${rate}`;
}

export function Replay({ tr: raw, idx, elapsedMs, playing, seekIdx, pinnedK, setPinnedK, onExpandChange }: {
  tr: Trip; idx: number; elapsedMs: number; playing: boolean; seekIdx: (i: number) => void;
  pinnedK: number | null; setPinnedK: (k: number | null) => void; onExpandChange?: (e: Expand) => void;
}) {
  const [units, setUnits] = useState<Units>(prefs.get('units', 'us'));
  const tr = useMemo(() => withUnits(raw, units), [raw, units]);
  const [laneOn, setLaneOn] = useState<LaneId[]>(prefs.get('replayLanes', ['rpm', 'boost', 'pedal']));
  const lanes = useMemo(() => lanesFor(tr, units, laneOn), [tr, units, laneOn]);
  const shifts = useMemo(() => studioShifts(raw), [raw]);
  const known = useMemo(() => gearKnown(raw), [raw]);
  const prov = useMemo(() => provenance(raw), [raw]);
  const gps = hasGps(raw);
  const [win, setWin] = useState<Win>(prefs.get('replayWin', 300));
  const [custom, setCustom] = useState<View | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const [stage, setStage] = useState<StageMode>(prefs.get('replayStage', 'both'));
  const [ctx, setCtx] = useState<Ctx>(prefs.get('replayCtx', 'drive'));
  const [accentId, setAccentId] = useState<string>(prefs.get('accent', 'zYellow'));
  const [pickAccent, setPickAccent] = useState(false);
  const [ctxPref, setCtxPref] = useState<boolean>(prefs.get('replayCtxOpen', true));
  // narrow windows: the inspector overlays the stage, so it starts closed there and has its own state
  const narrow = useNarrow();
  const [ctxDrawer, setCtxDrawer] = useState(false);
  useEffect(() => setCtxDrawer(false), [narrow]);
  const ctxOpen = narrow ? ctxDrawer : ctxPref;
  const setCtxOpen = (on: boolean) => (narrow ? setCtxDrawer(on) : setCtxPref(on));
  const [staticStage, setStaticStage] = useState<boolean>(prefs.get('stageStatic', false));
  const [expand, setExpand] = useState<Expand>('none');
  const [tileFail, setTileFail] = useState(false);
  const shiftRpm = prefs.get('shiftRpm', 6200);
  useEffect(() => prefs.set('units', units), [units]);
  useEffect(() => prefs.set('replayLanes', laneOn), [laneOn]);
  useEffect(() => prefs.set('replayWin', win), [win]);
  useEffect(() => prefs.set('replayStage', stage), [stage]);
  useEffect(() => prefs.set('replayCtx', ctx), [ctx]);
  useEffect(() => prefs.set('accent', accentId), [accentId]);
  useEffect(() => prefs.set('replayCtxOpen', ctxPref), [ctxPref]);
  useEffect(() => prefs.set('stageStatic', staticStage), [staticStage]);
  useEffect(() => onExpandChange?.(expand), [expand, onExpandChange]);
  useEffect(() => { setCustom(null); setFocused(null); setTileFail(false); }, [raw]);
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
  // Studio rule: the map half needs ~460 px to stay readable next to the stage (phone uses canShowBoth)
  const bothOk = gps && stageBox.w >= 760 && canShowBoth(stageBox.w * 0.6, stageBox.h - 40);
  const shown: StageMode = !gps ? 'wireframe' : stage === 'both' && !bothOk ? 'wireframe' : stage;

  const dur = Math.max(0.001, raw.sec[raw.sec.length - 1] ?? 0.001);
  const full: View = { x0: 0, x1: dur };
  const sec = elapsedMs / 1000;
  const view: View = custom ?? (win === 0 || win >= dur ? full : (() => {
    // the cursor rides at 75% of the window while playing, so you see what's coming
    const x0 = Math.max(0, Math.min(dur - win, sec - win * (playing ? 0.75 : 0.5)));
    return { x0, x1: x0 + win };
  })());
  const zoomed = view.x0 > 0.01 || view.x1 < dur - 0.01;

  const t = raw.s[idx]?.t ?? raw.t0;
  const gap = inGap(raw.b.columns.t as number[], raw.t0, elapsedMs);
  const pinned = pinnedK != null ? shifts.find((s) => s.k === pinnedK) ?? null : null;
  const gv = gap ? { text: '—', sub: 'NO DATA', kind: 'unknown' as const } : gearView(t, raw.s[idx], shifts, known);
  const boostR = read(raw, 'boost', idx, gap, 2000);
  const fx = {
    drive: gv.kind === 'shifting', wheels: !gap && (raw.s[idx]?.speed ?? 0) > 3, engine: !gap && (raw.s[idx]?.rpm ?? 0) > 400,
    intake: boostR.v == null ? 0 : Math.max(0, Math.min(1, boostR.v / 150)),
  };

  const focus = (w: StudioShift) => {
    const [a, b] = focusRange(raw.s, w);
    setCustom({ x0: (a - raw.t0) / 1000, x1: (b - raw.t0) / 1000 });
    setFocused(w.k); setPinnedK(w.k); setCtx('shifts'); setCtxOpen(true);
    seekIdx(idxAtTime(raw.s, w.tStart));
  };
  const fit = () => { setCustom(null); setWin(0); setFocused(null); };
  const pick = (w: StudioShift) => { setPinnedK(w.k); setCtx('shifts'); setCtxOpen(true); seekIdx(w.idx); };

  return (
    <div className={`replay cockpit x-${expand}`} style={{ ['--acc' as string]: accent }}>
      <div className="ctop">
        <Instruments tr={raw} idx={idx} gap={gap} g={gv} known={known} accent={accent} shiftRpm={shiftRpm} units={units} prov={prov} elapsedMs={elapsedMs} />
        <div className="cstage" ref={stageRef}>
          <div className="stagebar">
            <div className="seg glass">
              <button className={shown === 'wireframe' ? 'on' : ''} onClick={() => setStage('wireframe')}>Wireframe</button>
              <button className={shown === 'map' ? 'on' : ''} disabled={!gps} title={gps ? '' : 'No GPS recorded on this trip'} onClick={() => setStage('map')}>Route Map</button>
              {bothOk && <button className={shown === 'both' ? 'on' : ''} onClick={() => setStage('both')}>Both</button>}
            </div>
            <span className="srcpill" title="What recorded this trip, and the engine-speed capture rate">{sourceLabel(raw)}</span>
            {gv.kind === 'shifting' && <span className="pill acc">{gv.text} · SHIFTING</span>}
            {gap && <span className="gapnote">NO DATA · recording gap</span>}
            {!gps && <span className="statuschip">No GPS recorded</span>}
            {gps && shown !== 'wireframe' && tileFail && <span className="statuschip warn" title="Map tiles could not load (offline or blocked). The route and car marker are still drawn.">Basemap unavailable</span>}
            <span className="grow" />
            <button className={`mini ghost ${staticStage ? 'on' : ''}`} onClick={() => setStaticStage(!staticStage)} title="Static stage: same car, no live highlights">Static</button>
            <div className="accpick">
              <button className="mini ghost" onClick={() => setPickAccent(!pickAccent)} title="Accent colour"><i className="sw" style={{ background: accent }} /></button>
              {pickAccent && (
                <div className="accpop">
                  {ACCENTS.map((a) => <button key={a.id} className={a.id === accentId ? 'on' : ''} onClick={() => { setAccentId(a.id); setPickAccent(false); }}><i className="sw" style={{ background: a.color }} />{a.label}</button>)}
                  <p className="muted small">Warning and shift colours stay fixed.</p>
                </div>
              )}
            </div>
            <button className="mini ghost" onClick={() => setExpand(expand === 'stage' ? 'none' : 'stage')} title={expand === 'stage' ? 'Restore' : 'Expand the stage'}>{expand === 'stage' ? '⤡' : '⤢'}</button>
          </div>
          <div className={`stagebody ${shown}`}>
            {shown !== 'map' && <RZ34Stage fx={fx} accent={accent} dim={gap} staticOnly={staticStage}>
              <div className="fxchips">
                <span className={fx.drive ? 'on' : ''} title="Lights on a detected shift">DRIVETRAIN</span>
                <span className={fx.intake > 0.15 ? 'on' : ''} title="Visualises measured boost">BOOST {boostR.v == null ? '—' : fmtU(units, 'boost', boostR.v)}</span>
                <span className={fx.wheels ? 'on' : ''} title="Illustrates vehicle speed, not individual wheel speeds">WHEELS</span>
              </div>
            </RZ34Stage>}
            {shown !== 'wireframe' && <ReplayMap tr={raw} idx={idx} onSeek={seekIdx} units={units} onTiles={setTileFail} />}
          </div>
        </div>
        <div className={`cctx ${ctxOpen ? '' : 'closed'} ${narrow ? 'narrow' : ''}`} role={narrow && ctxOpen ? 'dialog' : undefined} aria-label={narrow && ctxOpen ? 'Trip inspector' : undefined}
          onKeyDown={narrow ? (e) => { if (e.key === 'Escape') { e.stopPropagation(); setCtxOpen(false); } } : undefined}>
          <button className="ctxtoggle" onClick={() => setCtxOpen(!ctxOpen)} aria-expanded={ctxOpen} title={ctxOpen ? 'Collapse the inspector' : 'Open the inspector'}>{ctxOpen ? '›' : '‹'}<span className="ctxlbl">{ctxOpen ? 'CLOSE' : 'INSPECTOR'}</span></button>
          {ctxOpen && <>
            <div className="seg ctxtabs">
              {([['drive', 'Drive'], ['shifts', `Shifts${shifts.length ? ` ${shifts.length}` : ''}`], ['thermals', 'Thermals'], ['diag', 'Diagnostics']] as [Ctx, string][]).map(([k, l]) => <button key={k} className={ctx === k ? 'on' : ''} onClick={() => setCtx(k)}>{l}</button>)}
            </div>
            <div className="ctxbody">
              {ctx === 'drive' && <DrivePanel tr={raw} idx={idx} gap={gap} units={units} prov={prov} />}
              {ctx === 'shifts' && <ShiftsPanel tr={raw} shifts={shifts} pinned={pinned} focused={focused} onPick={pick} onFocus={focus} onUnpin={() => setPinnedK(null)} />}
              {ctx === 'thermals' && <ThermalPanel tr={raw} idx={idx} gap={gap} units={units} prov={prov} />}
              {ctx === 'diag' && <DiagPanel tr={raw} shifts={shifts} prov={prov} units={units} setUnits={setUnits} onSeek={(ms) => seekIdx(idxAtTime(raw.s, raw.t0 + ms))} />}
            </div>
          </>}
        </div>
      </div>
      <div className="wbhead">
        <div className="seg glass">
          {([[60, '1 min'], [300, '5 min'], [0, 'Fit Trip']] as [Win, string][]).map(([w, l]) => <button key={w} className={!custom && win === w ? 'on' : ''} onClick={() => (w === 0 ? fit() : (setWin(w), setCustom(null), setFocused(null)))}>{l}</button>)}
        </div>
        {focused != null && <span className="pill acc">FOCUS · {shifts.find((s) => s.k === focused)?.from} → {shifts.find((s) => s.k === focused)?.to} <button className="link" onClick={() => { setCustom(null); setFocused(null); }}>clear</button></span>}
        <span className="mono small window">{zoomed ? <>Showing <b>{fmtClock(view.x0 * 1000)}–{fmtClock(view.x1 * 1000)}</b> of {fmtClock(dur * 1000)}</> : <>Whole trip · {fmtClock(dur * 1000)}</>}</span>
        <span className="grow" />
        <div className="lanechips">
          {LANE_NAMES.filter(([id]) => id !== 'g' || has(raw, 'gLon')).map(([id, l]) => <button key={id} className={`chip ${laneOn.includes(id) ? 'on' : ''}`} onClick={() => setLaneOn(laneOn.includes(id) ? laneOn.filter((x) => x !== id) : [...laneOn, id])}>{l}</button>)}
        </div>
        <button className="mini ghost" onClick={() => setExpand(expand === 'charts' ? 'none' : 'charts')} title={expand === 'charts' ? 'Restore' : 'Expand the charts'}>{expand === 'charts' ? '⤡' : '⤢'}</button>
      </div>
      <ShiftLane tr={raw} view={view} shifts={shifts} pinned={pinned} cursorSec={sec} accent={accent} onPick={pick} />
      <Workbench trips={[tr]} lanes={lanes} xMode="time" view={view} setView={(v) => setCustom(v)} fullView={full} rpmRanges={[null]} cursor={idx} setCursor={(i) => { if (i != null) seekIdx(i); }} scrub />
    </div>
  );
}

/* ------------------------------------------------------------------ instruments (left column) */

/** Last `secs` seconds of a column up to the cursor, for a tile's micro sparkline (no values invented in gaps). */
function spark(tr: Trip, key: string, idx: number, secs = 20): (number | null)[] {
  const c = tr.b.columns[key]; if (!c) return [];
  const t = tr.s[idx]?.t ?? 0, out: (number | null)[] = [];
  for (let i = idx; i >= 0 && t - tr.s[i].t <= secs * 1000; i--) out.push(i > 0 && tr.s[i].t - tr.s[i - 1].t > 1000 ? null : c[i]);
  return out.reverse();
}
function Spark({ vals, lo, hi, color }: { vals: (number | null)[]; lo: number; hi: number; color: string }) {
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

function Instruments({ tr, idx, gap, g, known, accent, shiftRpm, units, prov, elapsedMs }: { tr: Trip; idx: number; gap: boolean; g: { text: string; sub: string; kind: 'shifting' | 'gear' | 'unknown' }; known: boolean; accent: string; shiftRpm: number; units: Units; prov: Record<string, string>; elapsedMs: number }) {
  const sp = read(tr, 'speed', idx, gap, 2000);
  const rpm = read(tr, 'rpm', idx, gap, 2000);
  // peak hold: the highest recorded rpm in the last 2 s of trip time (recorded samples only)
  let peak: number | null = null;
  if (!gap) for (let i = idx, t = tr.s[idx]?.t ?? 0; i >= 0 && t - tr.s[i].t <= 2000; i--) { const v = tr.s[i].rpm; if (v != null && (peak == null || v > peak)) peak = v; }
  const pk = pedalKey(tr);
  const boost = read(tr, 'boost', idx, gap, 2000), pedal = read(tr, pk, idx, gap, 2000);
  const oil = read(tr, 'v.oil', idx, gap, 12_000), cool = read(tr, 'v.coolant', idx, gap, 12_000);
  const spdUnit = unitOf(units, 'speed').toUpperCase();
  void elapsedMs;
  return (
    <div className="cinst">
      <div className="cluster">
        <div className="sg">
          <div className="spd" title={prov.speed}>
            <span className={`mono big ${sp.v == null ? 'na' : ''}`}>{sp.v == null ? '—' : fmtU(units, 'speed', sp.v, false)}</span>
            <span className="unit">{spdUnit}{sp.state !== 'measured' ? ` · ${stateText(sp)}` : ''}</span>
          </div>
          <div className={`gear ${g.kind}`} title={prov.gear}>
            <span className="mono">{g.text}</span>
            <span className="unit">{g.kind === 'shifting' ? 'SHIFTING' : g.kind === 'gear' ? 'GEAR' : g.sub}</span>
          </div>
        </div>
        <Tach rpm={rpm.v} peak={peak} target={shiftRpm} accent={accent} />
        <div className="rpmline"><span className="mono">{rpm.v == null ? '—' : Math.round(rpm.v).toLocaleString()}</span><span className="unit">RPM</span><span className="grow" /><span className="unit">SHIFT {shiftRpm.toLocaleString()}</span></div>
      </div>
      <div className="tiles">
        <Tile label="BOOST" r={boost} text={fmtU(units, 'boost', boost.v)} tip={prov.boost} vals={spark(tr, 'boost', idx)} lo={-80} hi={130} color={COLORS.boost} />
        <Tile label={pk === 'v.pedal' ? 'PEDAL' : 'THROTTLE'} r={pedal} text={pedal.v == null ? '—' : `${Math.round(pedal.v)} %`} tip={prov.pedal} vals={spark(tr, pk, idx)} lo={0} hi={100} color={COLORS.throttle} />
        <Tile label="OIL" r={oil} text={fmtU(units, 'v.oil', oil.v)} tip={prov.oil} />
        <Tile label="COOLANT" r={cool} text={fmtU(units, 'v.coolant', cool.v)} tip={prov.coolant} />
      </div>
      <Advisory oil={oil} units={units} />
      <div className="srcline">{known ? 'Gear ≈ from speed/rpm ratio' : 'Gear not available on this trip'}</div>
    </div>
  );
}

/** One contextual message: an observation about a verified reading, never a blanket all-clear. */
function Advisory({ oil, units }: { oil: Reading; units: Units }) {
  if (oil.v == null || oil.state !== 'measured') return null;
  const warmC = 79.4; // ZLink's oil-warm threshold (175 °F)
  return oil.v >= warmC
    ? <div className="advisory ok">Oil warm · {fmtU(units, 'v.oil', oil.v)} measured</div>
    : <div className="advisory warn">Oil cold · {fmtU(units, 'v.oil', oil.v)}, warming up</div>;
}

function Tile({ label, r, text, tip, vals, lo, hi, color }: { label: string; r: Reading; text: string; tip?: string; vals?: (number | null)[]; lo?: number; hi?: number; color?: string }) {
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

type RowDef = { label: string; key: string; text: (v: number) => string; staleMs?: number; tip?: string; note?: string };
function Rows({ tr, idx, gap, rows }: { tr: Trip; idx: number; gap: boolean; rows: RowDef[] }) {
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

function DrivePanel({ tr, idx, gap, units, prov }: { tr: Trip; idx: number; gap: boolean; units: Units; prov: Record<string, string> }) {
  const u = (k: string) => (v: number) => fmtU(units, k, v);
  return (
    <div className="readout flat">
      {gap && <div className="gapnote">NO DATA · recording gap</div>}
      <Rows tr={tr} idx={idx} gap={gap} rows={[
        { label: 'Speed', key: 'speed', text: u('speed'), tip: prov.speed },
        { label: 'RPM', key: 'rpm', text: (v) => Math.round(v).toLocaleString(), tip: prov.rpm },
        { label: 'Boost', key: 'boost', text: u('boost'), tip: prov.boost },
        { label: pedalKey(tr) === 'v.pedal' ? 'Pedal' : 'Throttle', key: pedalKey(tr), text: (v) => `${Math.round(v)} %`, tip: prov.pedal },
        ...(has(tr, 'gLon') ? [{ label: 'Long G', key: 'gLon', text: (v: number) => v.toFixed(2), tip: prov.gLon }] : []),
        ...(has(tr, 'gLat') ? [{ label: 'Lat G', key: 'gLat', text: (v: number) => v.toFixed(2), tip: prov.gLat }] : []),
        ...(has(tr, 'v.turboRpm') ? [{ label: 'Turbo', key: 'v.turboRpm', text: (v: number) => `${Math.round(v / 1000)}k rpm` }] : []),
      ]} />
    </div>
  );
}

function ThermalPanel({ tr, idx, gap, units, prov }: { tr: Trip; idx: number; gap: boolean; units: Units; prov: Record<string, string> }) {
  const iat = tempCol(tr, 'v.iat', 'v.iatSensor');
  const u = (k: string) => (v: number) => fmtU(units, k, v);
  return (
    <div className="readout flat">
      {gap && <div className="gapnote">NO DATA · recording gap</div>}
      <Rows tr={tr} idx={idx} gap={gap} rows={[
        { label: 'Oil', key: 'v.oil', text: u('v.oil'), staleMs: 12_000, tip: prov.oil },
        { label: 'Coolant', key: 'v.coolant', text: u('v.coolant'), staleMs: 12_000, tip: prov.coolant },
        { label: 'Intake air', key: iat, text: u(iat), staleMs: 12_000, tip: prov.intake },
        ...(has(tr, 'v.iatSensor2') ? [{ label: 'Intake S2', key: 'v.iatSensor2', text: u('v.iatSensor2'), staleMs: 12_000, note: 'not verified as charge-air' }] : []),
        ...(has(tr, 'v.cact') ? [{ label: 'Charge-air', key: 'v.cact', text: u('v.cact'), staleMs: 12_000 }] : []),
        ...(has(tr, 'v.catTemp1') ? [{ label: 'Catalyst', key: 'v.catTemp1', text: u('v.catTemp1'), staleMs: 12_000 }] : []),
      ]} />
      <p className="muted small">Temps are polled about every 5 s on the RZ34; a stale label shows how old the last real reading is.</p>
    </div>
  );
}

function ShiftCard({ w, at }: { w: StudioShift; at: string }) {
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

function ShiftsPanel({ tr, shifts, pinned, focused, onPick, onFocus, onUnpin }: { tr: Trip; shifts: StudioShift[]; pinned: StudioShift | null; focused: number | null; onPick: (w: StudioShift) => void; onFocus: (w: StudioShift) => void; onUnpin: () => void }) {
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

function DiagPanel({ tr, shifts, prov, units, setUnits, onSeek }: { tr: Trip; shifts: StudioShift[]; prov: Record<string, string>; units: Units; setUnits: (u: Units) => void; onSeek: (ms: number) => void }) {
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
