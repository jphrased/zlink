/**
 * Replay workspace, center stage. One authoritative cursor (the App's playback clock) drives the 3D twin, the
 * route map marker, the telemetry strip, the live diagnostics, the shift lane and the charts, so every view
 * shows the same trip timestamp while scrubbing, playing, pausing or changing speed.
 *
 *   ┌ stage bar: 3D | Both | Map | Road · source · status chips ───────────────────────┐
 *   │ 3D Nissan Z (offline viewer, ?embed=1)  ┃  Route Map (Leaflet)            │  50/50, draggable divider,
 *   └──────────────────────────────────────────────────────────────────────────┘  stacked when narrow
 *   telemetry timeline (collapsible): window · lanes · shift lane · synchronised charts
 *
 * Both panes stay mounted through view switches, sidebar toggles and window resizes (hidden, not removed), so
 * playback, the 3D camera and the map view survive. A trip without GPS shows "No GPS recorded" in the map
 * pane and replay carries on. Road (the drive on its rebuilt road) fills the stage; it loads when first opened.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { viewerPacket } from '@core/viewer';
import { COLORS, type Lane } from '../channels';
import { inGap, fmtClock } from '../playback';
import { prefs } from '../platform';
import { idxAtTime, RPM_SCALE_MAX } from '@core/cockpit/replayModel';
import { gapText, type Ghost } from '../ghost';
import { analyze, type Trip } from '../analysis';
import type { StudioShift } from '../shifts';
import { convKm, distUnit, fmtU, ucol, unitOf, withUnits, type Units } from '../units';
import { STACK_BELOW } from '../workspace';
import { DigitalTwin } from './DigitalTwin';
import { ACCENTS, has, pedalKey, SEM, sourceLabel, tempCol } from './readouts';
import { hasGps, ReplayMap } from './ReplayMap';
import { LEFT, RIGHT, Workbench, type View } from './Workbench';

const RoadView = lazy(() => import('./RoadView'));

export type StageView = '3d' | 'both' | 'map' | 'road';
export type Win = 60 | 300 | 0; // seconds shown; 0 = whole trip
type LaneId = 'rpm' | 'boost' | 'pedal' | 'speed' | 'gear' | 'temps' | 'g';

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

/** The timeline window: auto (1 min / 5 min following the playhead, or the whole trip) or a user selection. */
export type TimelineState = { win: Win; custom: View | null; focused: number | null };

/** Seconds of trip shown by the timeline right now (the cursor rides at 75 % while playing). */
export function timelineView(tl: TimelineState, durS: number, sec: number, playing: boolean): View {
  const full: View = { x0: 0, x1: Math.max(0.001, durS) };
  if (tl.custom) return tl.custom;
  if (tl.win === 0 || tl.win >= durS) return full;
  const x0 = Math.max(0, Math.min(durS - tl.win, sec - tl.win * (playing ? 0.75 : 0.5)));
  return { x0, x1: x0 + tl.win };
}

export function Replay({ tr: raw, units, idx, elapsedMs, playing, seekIdx, shifts, pinnedK, onPickShift, view, setView: setStageView, timelineOpen, tl, setTl, accent, setAccent, demoPull, setDemoPull, ghost, ghostOn, setGhostOn, seekMs, clock }: {
  tr: Trip; units: Units; idx: number; elapsedMs: number; playing: boolean; seekIdx: (i: number) => void;
  shifts: StudioShift[]; pinnedK: number | null; onPickShift: (w: StudioShift) => void;
  view: StageView; setView: (v: StageView) => void; timelineOpen: boolean;
  tl: TimelineState; setTl: (t: TimelineState) => void;
  accent: string; setAccent: (id: string) => void;
  demoPull: boolean; setDemoPull: (on: boolean) => void;
  /** an earlier drive of the same road; null when there is none */
  ghost: Ghost | null; ghostOn: boolean; setGhostOn: (on: boolean) => void; seekMs: (ms: number) => void;
  /** the replay clock between renders: the Road view reads it every frame */
  clock: () => number;
}) {
  const tr = useMemo(() => withUnits(raw, units), [raw, units]);
  const [laneOn, setLaneOn] = useState<LaneId[]>(prefs.get('replayLanes', ['rpm', 'boost', 'pedal']));
  const lanes = useMemo(() => lanesFor(tr, units, laneOn), [tr, units, laneOn]);
  const gps = useMemo(() => hasGps(raw), [raw]);
  const chartTrips = useMemo(() => [tr], [tr]);
  const chartRanges = useMemo(() => [null], []);
  const [pickAccent, setPickAccent] = useState(false);
  const [tileFail, setTileFail] = useState(false);
  const [split, setSplit] = useState<number>(prefs.get('stageSplit', 0.5));
  useEffect(() => prefs.set('replayLanes', laneOn), [laneOn]);
  useEffect(() => prefs.set('stageSplit', split), [split]);
  useEffect(() => { setTileFail(false); }, [raw]);

  // stage size decides side-by-side vs stacked; ResizeObserver also catches sidebar / dock toggles
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageW, setStageW] = useState(1200);
  useEffect(() => {
    const el = stageRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setStageW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const stacked = view === 'both' && stageW < STACK_BELOW;

  const dragging = useRef(false);
  const onDivider = (e: React.PointerEvent) => { dragging.current = true; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); };
  const onDividerMove = (e: React.PointerEvent) => {
    if (!dragging.current || !stageRef.current) return;
    const r = stageRef.current.getBoundingClientRect();
    setSplit(Math.max(0.25, Math.min(0.75, (e.clientX - r.left) / r.width)));
  };

  const dur = Math.max(0.001, raw.sec[raw.sec.length - 1] ?? 0.001);
  const full: View = { x0: 0, x1: dur };
  const sec = elapsedMs / 1000;
  // Keep the trace window stable between whole-second updates during playback; the cursor remains exact.
  const tview = timelineView(tl, dur, playing ? Math.floor(sec) : sec, playing);
  const zoomed = tview.x0 > 0.01 || tview.x1 < dur - 0.01;
  const gap = inGap(raw.b.columns.t as number[], raw.t0, elapsedMs);
  const pinned = pinnedK != null ? shifts.find((s) => s.k === pinnedK) ?? null : null;
  const accentColor = (ACCENTS.find((a) => a.id === accent) ?? ACCENTS[0]).color;
  // a recording gap clears every reading (null, shown as --); the packet always comes from THIS trip's cursor
  const g = useMemo(() => (ghost && ghostOn && !gap && !demoPull ? ghost.at(elapsedMs) : null), [ghost, ghostOn, gap, demoPull, elapsedMs]);
  // behind the Road view the twin gets nothing, so it rests and the graphics card draws one 3D view, not two
  const resting = gap || view === 'road';
  const packet = useMemo(() => ({ ...viewerPacket(resting ? null : raw.s[idx] ?? null), ghost: g && !g.done && !resting ? { aheadM: g.aheadM } : null, metric: units === 'metric' }), [raw, resting ? -1 : idx, resting, resting ? null : g, units]); // eslint-disable-line react-hooks/exhaustive-deps
  const ghostPin = useMemo(() => (ghost && g ? { tr: analyze(ghost.bundle), idx: g.idx } : null), [ghost, g?.idx]); // eslint-disable-line react-hooks/exhaustive-deps
  const ghostDay = ghost ? new Date(ghost.bundle.trip.startedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const toggleGhost = () => {
    if (!ghost) return;
    if (!ghostOn && (elapsedMs < ghost.from || elapsedMs > ghost.to)) seekMs(ghost.from);
    setGhostOn(!ghostOn);
  };
  const [roadUsed, setRoadUsed] = useState(false);
  useEffect(() => { if (view === 'road') setRoadUsed(true); }, [view]);
  const paneStyle = view === 'both' && !stacked ? { flexBasis: `${split * 100}%` } : undefined;

  return (
    <div className="replay cockpit" style={{ ['--acc' as string]: accentColor }}>
      <div className="stagebar">
        <div className="seg glass" role="tablist" aria-label="Stage view">
          {([['3d', '3D Nissan Z'], ['both', 'Both'], ['map', 'Route Map'], ['road', 'Road']] as [StageView, string][]).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => setStageView(k)}>{l}</button>
          ))}
        </div>
        <span className="srcpill" title="What recorded this trip, and the engine-speed capture rate">{sourceLabel(raw)}</span>
        {ghost && <button className={`mini ghostbtn ${ghostOn ? 'on' : ''}`} aria-pressed={ghostOn} onClick={toggleGhost}
          title={`Replay this drive against ${ghostDay} on the same road (${convKm(units, ghost.km).toFixed(1)} ${distUnit(units)}). Time standing still doesn't count for either car.`}>Ghost Z</button>}
        {ghost && ghostOn && (g
          ? <span className="ghostchip"><b>{ghostDay}</b> {g.done ? `finished ${gapText(g.aheadS)}` : `${gapText(g.aheadS)} · ${fmtU(units, 'speed', g.kmh)}`}</span>
          : !demoPull && !gap && <button className="ghostchip" onClick={() => seekMs(ghost.from)} title="Go to where the shared road starts">Same road from {fmtClock(ghost.from)} to {fmtClock(ghost.to)}</button>)}
        {demoPull && <span className="statuschip warn">3D: Demo Pull (simulated)</span>}
        {gap && <span className="gapnote">NO DATA · recording gap</span>}
        {!gps && <span className="statuschip">No GPS recorded</span>}
        {gps && (view === 'both' || view === 'map') && tileFail && <span className="statuschip warn" title="Map tiles could not load (offline or blocked). The route and car marker are still drawn.">Basemap unavailable</span>}
        <span className="grow" />
        <div className="accpick">
          <button className="mini ghost" onClick={() => setPickAccent(!pickAccent)} title="Accent colour"><i className="sw" style={{ background: accentColor }} /></button>
          {pickAccent && (
            <div className="accpop">
              {ACCENTS.map((a) => <button key={a.id} className={a.id === accent ? 'on' : ''} onClick={() => { setAccent(a.id); setPickAccent(false); }}><i className="sw" style={{ background: a.color }} />{a.label}</button>)}
              <p className="muted small">Warning and shift colours stay fixed.</p>
            </div>
          )}
        </div>
      </div>
      <div ref={stageRef} className={`stagebody v-${view} ${stacked ? 'stacked' : ''}`} onPointerMove={onDividerMove} onPointerUp={() => { dragging.current = false; }}>
        <div className="pane pane-3d" style={paneStyle} aria-hidden={view === 'map' || view === 'road'}>
          <DigitalTwin packet={packet} demo={demoPull} onDemo={setDemoPull} />
          <span className="panetag">3D NISSAN Z</span>
        </div>
        {view === 'both' && !stacked && (
          <div className="divider" role="separator" aria-orientation="vertical" aria-label="Resize 3D and map panes" title="Drag to resize · double-click for 50/50"
            onPointerDown={onDivider} onDoubleClick={() => setSplit(0.5)} />
        )}
        <div className={`pane pane-map ${demoPull ? 'demo-dim' : ''}`} aria-hidden={view === '3d' || view === 'road'}>
          <ReplayMap tr={raw} idx={idx} onSeek={seekIdx} units={units} onTiles={setTileFail} ghost={ghostPin} />
          {demoPull && <div className="mapnote" role="status">Demo Pull is simulated: it has no route. The map stays on the trip.</div>}
        </div>
        {roadUsed && (
          <div className="pane pane-road" aria-hidden={view !== 'road'}>
            <Suspense fallback={null}><RoadView tr={raw} clock={clock} on={view === 'road'} ghost={ghostOn ? ghost : null} /></Suspense>
          </div>
        )}
      </div>
      {timelineOpen && (
        <div className="timeline">
          <div className="wbhead">
            <div className="seg glass" role="group" aria-label="Timeline window">
              {([[60, '1 min'], [300, '5 min'], [0, 'Fit Trip']] as [Win, string][]).map(([w, l]) => <button key={w} className={!tl.custom && tl.win === w ? 'on' : ''} onClick={() => setTl({ win: w, custom: null, focused: null })}>{l}</button>)}
            </div>
            {tl.focused != null && <span className="pill acc">FOCUS · {shifts.find((s) => s.k === tl.focused)?.from} → {shifts.find((s) => s.k === tl.focused)?.to} <button className="link" onClick={() => setTl({ ...tl, custom: null, focused: null })}>clear</button></span>}
            <span className="mono small window">{tl.custom ? <>Selected <b>{fmtClock(tview.x0 * 1000)}–{fmtClock(tview.x1 * 1000)}</b> of {fmtClock(dur * 1000)} <button className="link" onClick={() => setTl({ ...tl, custom: null, focused: null })}>clear</button></> : zoomed ? <>Showing {fmtClock(tview.x0 * 1000)}–{fmtClock(tview.x1 * 1000)} of {fmtClock(dur * 1000)}</> : <>Whole trip · {fmtClock(dur * 1000)}</>}</span>
            <span className="grow" />
            <div className="lanechips">
              {LANE_NAMES.filter(([id]) => id !== 'g' || has(raw, 'gLon')).map(([id, l]) => <button key={id} className={`chip ${laneOn.includes(id) ? 'on' : ''}`} onClick={() => setLaneOn(laneOn.includes(id) ? laneOn.filter((x) => x !== id) : [...laneOn, id])}>{l}</button>)}
            </div>
          </div>
          <ShiftLane tr={raw} view={tview} shifts={shifts} pinned={pinned} cursorSec={sec} accent={accentColor} onPick={onPickShift} />
          <Workbench trips={chartTrips} lanes={lanes} xMode="time" view={tview} setView={(v) => setTl({ ...tl, custom: v })} fullView={full} rpmRanges={chartRanges} cursor={gap ? null : idx} setCursor={(i) => { if (i != null) seekIdx(i); }} scrub />
        </div>
      )}
    </div>
  );
}

/** Jump the timeline to a shift: focus window, pin, playhead at the shift start. */
export function focusShiftTimeline(raw: Trip, w: StudioShift, range: [number, number]): { tl: TimelineState; seekIdx: number } {
  return { tl: { win: 300, custom: { x0: (range[0] - raw.t0) / 1000, x1: (range[1] - raw.t0) / 1000 }, focused: w.k }, seekIdx: idxAtTime(raw.s, w.tStart) };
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

