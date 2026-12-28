import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { analyze, idxAt, type Trip } from './analysis';
import { lanesIn, PRESETS, type Preset, type XMode } from './channels';
import { importFiles, isDemo, startLibrary, syncNow, useLibrary } from './library';
import type { TripBundle } from '@core/bundle';
import { isTauri, onDropFiles, prefs } from './platform';
import { PlaybackClock, indexAt, type ClockState } from './playback';
import { ABDyno } from './components/ABDyno';
import { Findings } from './components/Findings';
import { AskTrip } from './components/AskTrip';
import { AskCoach } from './components/AskCoach';
import { Sidebar, SideRail, ago } from './components/Sidebar';
import { focusShiftTimeline, Replay, type StageView, type TimelineState, type Win } from './components/Replay';
import { findGhost, type Ghost } from './ghost';
import { studioShifts, type StudioShift } from './shifts';
import type { CoachMoment } from '@core/moments';
import { focusRange } from '@core/cockpit/replayModel';
import { inGap } from './playback';
import { ACCENTS, LiveDiagnostics, type DiagSection } from './components/readouts';
import { TelemetryStrip } from './components/TelemetryStrip';
import { Icon } from './components/Icons';
import { withUnits, type Units } from './units';
import { eventMarkers, momentGroups, ordinal, fullscreenToggle, layoutFor, SHORTCUTS, shortcutFor, stepFrame, stepMarker, ZOOM_SPANS, type Marker } from './workspace';
import { ReportView } from './components/ReportView';
import { PlaybackBar } from './components/PlaybackBar';
import { HighlightBar, HighlightList } from './components/Highlights';
import { findHighlights, noHighlights, reelStep } from './highlights';
import { Inspector } from './components/Inspector';
import { RouteMap } from './components/RouteMap';
import { Workbench, type RpmRange, type View } from './components/Workbench';
import { Updates } from './components/Updates';
import { EngineHealth } from './components/EngineHealth';

type Tab = 'replay' | 'report' | 'workbench' | 'health' | 'ab' | 'coach';
const PLAYBACK_TABS: Tab[] = ['replay', 'report', 'workbench'];
/** About every drive, not the open one: no trip needed, no trip inspector. */
const WHOLE_LIBRARY: Tab[] = ['health', 'coach'];

/** The one replay clock; publish at 15 Hz so heavyweight panes leave time for input. */
function usePlayback() {
  const clock = useRef(new PlaybackClock(0)).current;
  const [cs, setCs] = useState<ClockState>(() => clock.state());
  useEffect(() => {
    if (!cs.playing) return;
    let h = 0, last = 0;
    const tick = (now: number) => {
      if (now - last >= 66) { last = now; const s = clock.state(); setCs(s); if (!s.playing) return; }
      h = requestAnimationFrame(tick);
    };
    h = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(h);
  }, [cs.playing, clock]);
  const act = useCallback((f: (c: PlaybackClock) => void) => { f(clock); setCs(clock.state()); }, [clock]);
  const now = useCallback(() => clock.elapsed(), [clock]);
  return { cs, act, now };
}

/** Trip B lined up with A: shifted so the chosen pulls (or the starts) coincide. */
function alignB(A: Trip, B: Trip, ia: number | null, ib: number | null): Trip {
  const ds = ia != null && ib != null ? B.sec[ib] - A.sec[ia] : 0;
  const dk = ia != null && ib != null ? B.km[ib] - A.km[ia] : 0;
  if (!ds && !dk) return B;
  return { ...B, sec: B.sec.map((x) => x - ds), km: B.km.map((x) => x - dk) };
}

const tripLabel = (e: { bundle: { trip: { startedAt: number; mode: string; title: string | null }; tripUuid: string } }) =>
  `${new Date(e.bundle.trip.startedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${e.bundle.trip.title ?? e.bundle.trip.mode}`;

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = isMac ? '⌘' : 'Ctrl';

/** Window width, for the layout breakpoints (Trips → rail, Coach → drawer). */
function useWidth() {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => { const f = () => setW(window.innerWidth); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  return w;
}
/** useState that remembers itself in Studio prefs (localStorage). */
function usePref<T>(key: string, init: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => prefs.get(key, init));
  useEffect(() => prefs.set(key, v), [key, v]);
  return [v, setV];
}

const TABS: [Tab, string, (p: { size?: number }) => ReactNode][] = [['replay', 'Replay', Icon.replay], ['report', 'Engineer Report', Icon.report], ['workbench', 'Workbench', Icon.workbench], ['health', 'Engine Health', Icon.health], ['ab', 'Setup A/B · Dyno', Icon.compare], ['coach', 'Ask Coach', Icon.coach]];

export function App() {
  const lib = useLibrary();
  const width = useWidth();
  const [aId, setA] = useState<string | null>(null);
  const [bId, setB] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('replay');
  const [preset, setPreset] = usePref<Preset>('preset', 'engine');
  const [xMode, setX] = useState<XMode>('time');
  const { cs, act, now } = usePlayback();
  const [pullSel, setPullSel] = useState<[number, number]>([0, 0]);
  const [toast, setToast] = useState<string | null>(null);
  const [pinnedK, setPinnedK] = useState<number | null>(null);
  // inspector opens on Moments every launch (not persisted)
  const [inspTab, setInspTab] = useState<'moments' | 'measure' | 'channels' | 'ask'>('moments');
  // workspace chrome (all remembered except the stage view, which opens on Both every launch)
  const [sideOpen, setSideOpen] = usePref('sidebar', true);
  const [sideOverlay, setSideOverlay] = useState(false);
  const [coachOpen, setCoachOpen] = usePref('coachOpen', true);
  const [coachDrawer, setCoachDrawer] = useState(false);
  const [topCollapsed, setTopCollapsed] = usePref('tripBarCollapsed', false);
  const [timelineOpen, setTimelineOpen] = usePref('timelineOpen', true);
  const [stageView, setStageView] = useState<StageView>('both');
  const [units, setUnits] = usePref<Units>('units', 'us');
  const [accent, setAccent] = usePref<string>('accent', 'zYellow');
  const [diagOpen, setDiagOpen] = usePref<DiagSection[]>('diagOpen', ['engine']);
  const [zoomOpen, setZoomOpen] = usePref('zoomOpen', false);
  const [zoomSpan, setZoomSpan] = usePref<number>('zoomSpan', ZOOM_SPANS[1]);
  const [winPref, setWinPref] = usePref<Win>('replayWin', 300);
  const [tl, setTlState] = useState<TimelineState>({ win: winPref, custom: null, focused: null });
  const setTl = useCallback((t: TimelineState) => { setTlState(t); setWinPref(t.win); }, [setWinPref]);
  const [demoPull, setDemoPull] = useState(false);
  const [help, setHelp] = useState(false);
  // highlight replay: which clip is playing, for which trip. Its switch is in the inspector's Moments tab.
  const [hlOn, setHlOn] = usePref('highlights', true);
  const [reel, setReel] = useState<{ trip: string; i: number; done: boolean } | null>(null);
  const layout = layoutFor(width, sideOpen, coachOpen);

  const say = useCallback((m: string) => { setToast(m); setTimeout(() => setToast((t) => (t === m ? null : t)), 6000); }, []);
  useEffect(() => { startLibrary(); }, []);
  // auto-sync: the Drive folder every 10 s, Google Drive every 60 s (inside syncNow), same path as Sync Now
  useEffect(() => { if (!isTauri()) return; const h = setInterval(() => syncNow({ auto: true }), 10_000); return () => clearInterval(h); }, []);
  useEffect(() => onDropFiles(async (files) => { const r = await importFiles(files); say(r.text); }), [say]);
  useEffect(() => { const f = (e: Event) => say((e as CustomEvent<string>).detail); window.addEventListener('zlink-toast', f); return () => window.removeEventListener('zlink-toast', f); }, [say]);
  // overlays close once there is room to dock them again
  useEffect(() => { if (layout.sidebar === 'open') setSideOverlay(false); }, [layout.sidebar]);
  useEffect(() => { if (layout.coach !== 'drawer') setCoachDrawer(false); }, [layout.coach]);

  // default selection: newest real trip; demos only once the user asked for them
  useEffect(() => {
    if (!lib.entries.length) { if (aId) setA(null); return; }
    if (!aId || !lib.entries.some((e) => e.id === aId)) {
      const real = lib.entries.find((e) => !isDemo(e));
      const demo = lib.entries.find((e) => e.bundle.trip.mode !== 'drag' && isDemo(e));
      setA((real ?? demo ?? lib.entries[0]).id);
    }
    if (bId && !lib.entries.some((e) => e.id === bId)) setB(null);
  }, [lib.entries, aId, bId]);

  // a real trip arrived from sync/import: open it if nothing real is open (idle or Demo), else just say so
  const lastArrived = useRef<number>(0);
  useEffect(() => {
    const ar = lib.arrived; if (!ar || ar.at <= lastArrived.current) return;
    lastArrived.current = ar.at;
    const cur = lib.entries.find((e) => e.id === aId);
    if (!cur || isDemo(cur)) { setA(ar.id); setTab('replay'); }
    else if (ar.id !== aId) say('New trip synced: it is in the list on the left.');
  }, [lib.arrived, lib.entries, aId, say]);

  const eA = lib.entries.find((e) => e.id === aId) ?? null;
  const eB = lib.entries.find((e) => e.id === bId && e.id !== aId) ?? null;
  const A = useMemo(() => (eA ? analyze(eA.bundle) : null), [eA]);
  const Bt = useMemo(() => (eB ? analyze(eB.bundle) : null), [eB]);

  const full: View = useMemo(() => {
    if (!A) return { x0: 0, x1: 1 };
    if (xMode === 'rpm') return { x0: 600, x1: 7200 };
    const arr = xMode === 'time' ? A.sec : A.km;
    return { x0: 0, x1: Math.max(arr[arr.length - 1] ?? 1, 0.001) };
  }, [A, xMode]);
  const [view, setView] = useState<View>(full);
  useEffect(() => { setView(full); }, [full]);

  // playback clock: a different trip resets it; a new revision of the same trip keeps the position
  const durMs = A ? Math.max(0, (A.s[A.s.length - 1]?.t ?? A.t0) - A.t0) : 0;
  const clockTrip = useRef<string | null>(null);
  const openAt = useRef<{ id: string; ms: number } | null>(null); // Ask Coach named a moment in a trip that isn't loaded yet
  useEffect(() => {
    if (clockTrip.current === aId) { act((c) => { c.duration = durMs; if (c.elapsed() > durMs) c.seek(durMs); }); return; }
    clockTrip.current = aId;
    const at = openAt.current?.id === aId ? openAt.current.ms : 0;
    openAt.current = null;
    act((c) => { c.load(durMs, 0); if (at) c.seek(Math.min(at, durMs)); });
    // a new trip starts clean: no pinned shift, no selection, no demo animation over its 3D twin
    setPinnedK(null); setTlState((t) => ({ win: t.win, custom: null, focused: null })); setDemoPull(false);
  }, [aId, durMs, act]);
  // Until the clock has been loaded for this trip, every view reads the trip's start, never the previous trip's
  // playhead: the 3D twin, map marker and readouts all come from this one value.
  const elapsed = clockTrip.current === aId ? cs.elapsed : 0;
  const cursor = A ? indexAt(A.b.columns.t as number[], A.t0, elapsed) : null;
  const seekMs = useCallback((ms: number) => { setDemoPull(false); setReel(null); act((c) => c.seek(ms)); }, [act]);
  const seekIdx = useCallback((i: number | null) => { if (i == null || !A) return; seekMs(A.s[i].t - A.t0); }, [A, seekMs]);
  const setCursor = seekIdx;
  /** report stamps are mm:ss from trip.startedAt */
  const seekReport = useCallback((s: number) => { if (!eA || !A) return; seekMs(eA.bundle.trip.startedAt + s * 1000 - A.t0); setTab('replay'); }, [eA, A, seekMs]);

  const shifts = useMemo(() => (A ? studioShifts(A) : []), [A]);
  const markers = useMemo(() => (A ? eventMarkers(A, shifts, durMs) : []), [A, shifts, durMs]);
  const stepFrames = useCallback((n: number) => {
    if (!A) return;
    setDemoPull(false); setReel(null);
    act((c) => { c.pause(); c.seek(stepFrame(A.b.columns.t as number[], A.t0, c.elapsed(), n)); });
  }, [A, act]);
  const pickShift = useCallback((w: StudioShift) => { setPinnedK(w.k); seekIdx(w.idx); }, [seekIdx]);
  const focusShift = useCallback((w: StudioShift) => {
    if (!A) return;
    const f = focusShiftTimeline(A, w, focusRange(A.s, w));
    setTl(f.tl); setPinnedK(w.k); setTimelineOpen(true); seekIdx(f.seekIdx);
  }, [A, setTl, seekIdx, setTimelineOpen]);
  const goMarker = useCallback((m: Marker) => {
    if (m.kind === 'shift' && m.k != null) setPinnedK(m.k);
    seekMs(m.ms);
  }, [seekMs]);

  const highlights = useMemo(() => (A && hlOn ? findHighlights(A, shifts, units) : []), [A, shifts, units, hlOn]);
  const reelOn = reel && reel.trip === aId && clockTrip.current === aId && highlights[reel.i] ? reel : null;
  const playClip = useCallback((i: number) => {
    if (!aId || !highlights[i]) return;
    setDemoPull(false); setTab('replay'); setReel({ trip: aId, i, done: false });
    act((c) => { c.seek(highlights[i].from); c.play(); });
  }, [aId, highlights, act]);
  useEffect(() => {
    if (!reelOn || reelOn.done) return;
    const next = reelStep(highlights, reelOn.i, cs.elapsed);
    if (next === 'done') { act((c) => c.pause()); setReel({ ...reelOn, done: true }); }
    else if (next !== reelOn.i) playClip(next);
  }, [reelOn, highlights, cs.elapsed, act, playClip]);

  // ghost Z: trip B if it took the same road, else the last time this road was driven
  const [ghostOn, setGhostOn] = usePref('ghost', false);
  const [ghost, setGhost] = useState<{ of: TripBundle; g: Ghost } | null>(null);
  useEffect(() => {
    if (!eA || !A || isDemo(eA)) { setGhost(null); return; }
    let live = true;
    const rest = lib.entries.filter((e) => !e.conflict && !isDemo(e)).map((e) => e.bundle);
    findGhost(eA.bundle, A.s, eB && !isDemo(eB) ? eB.bundle : null, rest, (b) => analyze(b).s, () => new Promise((r) => setTimeout(r, 0)))
      .then((g) => { if (live) setGhost(g && { of: eA.bundle, g }); }, () => { if (live) setGhost(null); });
    return () => { live = false; };
  }, [eA, eB, A, lib.entries]);
  const ghostHere = ghost && ghost.of === eA?.bundle ? ghost.g : null;

  // any other use of the clock (scrub, step, a moment, play after the last clip) goes back to the ordinary replay
  const togglePlay = useCallback(() => { setDemoPull(false); setReel((r) => (r?.done ? null : r)); act((c) => (c.ended && !c.loop ? (c.seek(0), c.play()) : c.toggle())); }, [act]);
  const toggleFull = useCallback(() => { const f = fullscreenToggle(topCollapsed, timelineOpen); setTopCollapsed(f.topCollapsed); setTimelineOpen(f.timelineOpen); }, [topCollapsed, timelineOpen, setTopCollapsed, setTimelineOpen]);

  // global keyboard map (workspace.ts): chords anywhere, single keys never while typing
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat && !(e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
      const a = shortcutFor(e, e.target as HTMLElement | null);
      if (!a) { if (e.key === 'Escape') { setHelp(false); setSideOverlay(false); setCoachDrawer(false); } return; }
      if (a === 'toggleTop') { e.preventDefault(); setTopCollapsed(!topCollapsed); return; }
      if (a === 'toggleTimeline') { e.preventDefault(); setTimelineOpen(!timelineOpen); return; }
      if (a === 'fullscreen') { e.preventDefault(); toggleFull(); return; }
      if (a === 'help') { e.preventDefault(); setHelp((h) => !h); return; }
      if (!A || !PLAYBACK_TABS.includes(tab)) return;
      e.preventDefault();
      if (a === 'playPause') togglePlay();
      else if (a === 'frameBack' || a === 'frameFwd' || a === 'frameBack10' || a === 'frameFwd10') stepFrames((a.endsWith('10') ? 10 : 1) * (a.startsWith('frameBack') ? -1 : 1));
      else if (a === 'prevMarker' || a === 'nextMarker') { const m = stepMarker(markers, cs.elapsed, a === 'prevMarker' ? -1 : 1); if (m) goMarker(m); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [A, tab, topCollapsed, timelineOpen, toggleFull, togglePlay, stepFrames, markers, cs.elapsed, goMarker, setTopCollapsed, setTimelineOpen]);
  useEffect(() => setPullSel([0, 0]), [aId, bId]);

  const compare = preset === 'compare' && !!Bt;
  const pa = A?.pullsRaw[pullSel[0]] ?? null, pb = Bt?.pullsRaw[pullSel[1]] ?? null;
  const B = useMemo(() => (A && Bt && compare ? alignB(A, Bt, pa?.startIdx ?? null, pb?.startIdx ?? null) : null), [A, Bt, compare, pa, pb]);
  const trips = useMemo(() => A ? (B ? [A, B] : [A]) : [], [A, B]);
  const shown = useMemo(() => trips.map((t) => withUnits(t, units)), [trips, units]);
  const rpmRanges: RpmRange[] = useMemo(() => trips.map((tr, k) => {
    const p = k === 0 ? pa : pb;
    if (p) return { a: p.startIdx, b: p.endIdx };
    const a = idxAt(tr, tr.t0 + view.x0 * 1000), b = idxAt(tr, tr.t0 + view.x1 * 1000);
    return { a, b };
  }), [trips, pa, pb, view.x0, view.x1]);
  const visible = useMemo(() => {
    if (!A) return { a: 0, b: 0 };
    if (xMode === 'rpm') return rpmRanges[0] ?? { a: 0, b: 0 };
    if (xMode === 'time') return { a: idxAt(A, A.t0 + view.x0 * 1000), b: idxAt(A, A.t0 + view.x1 * 1000) };
    let a = 0; while (a < A.km.length - 1 && A.km[a] < view.x0) a++;
    let b = a; while (b < A.km.length - 1 && A.km[b] < view.x1) b++;
    return { a, b };
  }, [A, xMode, view, rpmRanges]);

  const jump = (t: number, span = 10) => {
    if (!A) return;
    const i = idxAt(A, t);
    if (tab === 'workbench') {
      if (xMode === 'rpm') setX('time');
      const c = xMode === 'distance' ? A.km[i] : A.sec[i];
      const half = xMode === 'distance' ? Math.max(0.05, (A.km[idxAt(A, t + span * 500)] - A.km[idxAt(A, t - span * 500)]) / 2) : span / 2;
      setView({ x0: Math.max(full.x0, c - half), x1: c + half });
    }
    seekIdx(i);
  };

  // Coach context: the trip, the playhead, and the selected range (Replay timeline selection or zoomed Workbench)
  const selRange: [number, number] | null = !A ? null
    : tab === 'replay' && tl.custom ? [tl.custom.x0 * 1000, tl.custom.x1 * 1000]
    : tab === 'workbench' && xMode === 'time' && (view.x0 > full.x0 + 0.01 || view.x1 < full.x1 - 0.01) ? [view.x0 * 1000, view.x1 * 1000]
    : null;

  const library = useMemo(() => lib.entries.filter((e) => !e.conflict).map((e) => e.bundle), [lib.entries]);
  const accentColor = (ACCENTS.find((x) => x.id === accent) ?? ACCENTS[0]).color;
  const onPlayback = !!A && !!eA && PLAYBACK_TABS.includes(tab);
  const syncText = !isTauri() ? 'Browser preview' : lib.syncing ? 'Syncing…' : lib.lastSync ? `${lib.lastSync.text} · ${ago(lib.lastSync.at)}` : 'Not synced yet';
  const syncTone = lib.syncing ? 'busy' : lib.lastSync?.tone ?? 'none';
  const pickTrip = (id: string) => { setA(id); if (id === bId) setB(null); };
  const openFromCoach = (b: TripBundle, m?: CoachMoment) => {
    const e = lib.entries.find((x) => x.bundle === b);
    if (!e) return;
    const ms = m ? m.at - analyze(b).t0 : null;
    if (e.id === aId) { if (ms != null) { act((c) => c.pause()); seekMs(Math.min(ms, durMs)); } }
    else { openAt.current = ms == null ? null : { id: e.id, ms }; pickTrip(e.id); }
    if (m) say(m.label);
    setTab('replay');
  };
  const coachVisible = !!A && !WHOLE_LIBRARY.includes(tab) && (layout.coach === 'docked' || (layout.coach === 'drawer' && coachDrawer));
  const openCoach = () => { if (!coachOpen) setCoachOpen(true); if (layoutFor(width, sideOpen, true).coach === 'drawer') setCoachDrawer(!coachDrawer); };
  const openTrips = () => { if (layoutFor(width, true, coachOpen).sidebar === 'open') setSideOpen(true); else setSideOverlay(!sideOverlay); };

  return (
    <div className={`app ${topCollapsed ? 'top-collapsed' : ''}`} style={{ ['--acc' as string]: accentColor }}>
      <header className={`tripbar ${topCollapsed ? 'collapsed' : ''}`} aria-label="Trip and Sync">
        <div className="tb-full" aria-hidden={topCollapsed}>
          <div className="brand"><span className="z">Z</span>LINK <b>STUDIO</b></div>
          <button className="trippick" onClick={() => { if (layoutFor(width, true, coachOpen).sidebar === 'open') setSideOpen(true); else setSideOverlay(true); }} title="Open trip library" tabIndex={topCollapsed ? -1 : 0}>
            <span className="tbl">TRIP</span> {eA ? tripLabel(eA) : 'Choose a trip'} <span aria-hidden="true">▾</span>
          </button>
          {eA && isDemo(eA) && <span className="pill demo">DEMO</span>}
          <span className="grow" />
          <Updates />
          <div className="status">
            <span className={`syncdot tone-${syncTone}`} /><span className={lib.lastSync ? `tone-${lib.lastSync.tone}` : 'muted'}>{syncText}</span>
          </div>
          <button className="icon ghost" onClick={() => setTopCollapsed(true)} title={`Collapse the Trip & Sync bar (${MOD}+Shift+H)`} aria-label="Collapse the Trip and Sync bar" tabIndex={topCollapsed ? -1 : 0}><Icon.chevUp /></button>
        </div>
        <button className="tb-slim" onClick={() => setTopCollapsed(false)} aria-hidden={!topCollapsed} tabIndex={topCollapsed ? 0 : -1} title={`Expand the Trip & Sync bar (${MOD}+Shift+H)`}>
          <span className="brand sm"><span className="z">Z</span>LINK</span>
          <span className="slimtrip">{eA ? tripLabel(eA) : 'No trip open'}</span>
          {eA && isDemo(eA) && <span className="pill demo">DEMO</span>}
          <span className={`syncdot tone-${syncTone}`} /><span className="muted">{syncText}</span>
          <span className="grow" /><Icon.chevDown />
        </button>
      </header>
      <div className="navrow">
        <nav className="tabs" aria-label="Workspace">
          {TABS.map(([k, l, I]) => (
            <button key={k} className={`tab ${tab === k ? 'on' : ''}`} aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}>
              <I />{l}{k === 'report' && eA && lib.companions[eA.id]?.reportText ? <i className="tabdot" title="The phone's report is available" /> : null}
            </button>
          ))}
        </nav>
        <span className="grow" />
        {isTauri() && <button className="navbtn" disabled={lib.syncing} onClick={() => syncNow()} title="Check Drive folder and Google Drive">{lib.syncing ? 'Syncing…' : '⟳ Sync Now'}</button>}
        {tab === 'replay' && A && <button className={`navbtn ${timelineOpen ? 'on' : ''}`} onClick={() => setTimelineOpen(!timelineOpen)} title={`Telemetry timeline (${MOD}+Shift+T)`} aria-pressed={timelineOpen}>Timeline <kbd>{MOD}⇧T</kbd></button>}
        <button className={`navbtn ${topCollapsed && !timelineOpen ? 'on' : ''}`} onClick={toggleFull} title={`Full view: hide the Trip & Sync bar and the timeline (F or ${MOD}+Shift+F)`} aria-pressed={topCollapsed && !timelineOpen}><Icon.expand />Full view <kbd>F</kbd></button>
        {A && !WHOLE_LIBRARY.includes(tab) && <button className={`navbtn ${coachVisible ? 'on' : ''}`} onClick={() => (layout.coach === 'docked' ? setCoachOpen(false) : openCoach())} title={layout.coach === 'docked' ? 'Hide inspector' : 'Show inspector (Moments, Measurements, Channels, Ask Coach)'} aria-pressed={coachVisible}><Icon.coach />Inspector</button>}
        <div className="helpwrap">
          <button className={`navbtn ${help ? 'on' : ''}`} onClick={() => setHelp(!help)} title="Keyboard shortcuts (?)" aria-expanded={help}><Icon.keyboard /><span className="sr">Shortcuts</span></button>
          {help && (
            <div className="helppop" role="dialog" aria-label="Keyboard shortcuts">
              <div className="label">KEYBOARD SHORTCUTS</div>
              <dl>{SHORTCUTS.map((x) => <div key={x.what}><dt><kbd>{isMac ? x.mac : x.keys}</kbd></dt><dd>{x.what}</dd></div>)}</dl>
              <p className="muted small">Single keys (Space, F, arrows, [ ]) are ignored while you type in Coach or any text field.</p>
            </div>
          )}
        </div>
      </div>
      <main>
        {layout.sidebar === 'open'
          ? <Sidebar a={aId} b={bId} pickA={pickTrip} pickB={setB} onImported={(id) => { if (id) { setA(id); setTab('replay'); } }} onCollapse={() => setSideOpen(false)} />
          : <>
            <SideRail onOpen={openTrips} overlayOpen={sideOverlay} />
            {sideOverlay && <><div className="scrim" onClick={() => setSideOverlay(false)} /><Sidebar overlay a={aId} b={bId} pickA={(id) => { pickTrip(id); setSideOverlay(false); }} pickB={setB} onImported={(id) => { if (id) { setA(id); setTab('replay'); setSideOverlay(false); } }} onCollapse={() => setSideOverlay(false)} /></>}
          </>}
        <section className="center">
          {/* kept mounted so a conversation survives switching tabs */}
          <div className="askall-wrap" hidden={tab !== 'coach'}><AskCoach library={library} units={units} openTrip={openFromCoach} /></div>
          {tab === 'coach' ? null : tab === 'health' ? <EngineHealth entries={lib.entries} units={units} openTrip={(id) => { pickTrip(id); setTab('replay'); }} /> : !A ? <NoTrip libraryOpen={layout.sidebar === 'open' || sideOverlay} onOpenTrips={openTrips} /> : tab === 'replay' ? (
            <Replay tr={A} units={units} idx={cursor ?? 0} elapsedMs={elapsed} playing={cs.playing} seekIdx={seekIdx} shifts={shifts} pinnedK={pinnedK} onPickShift={pickShift}
              view={stageView} setView={(v) => { setStageView(v); if (v === 'road') setDemoPull(false); }} timelineOpen={timelineOpen} tl={tl} setTl={setTl} accent={accent} setAccent={setAccent} demoPull={demoPull} setDemoPull={setDemoPull}
              ghost={ghostHere} ghostOn={ghostOn} setGhostOn={setGhostOn} seekMs={seekMs} clock={now} />
          ) : tab === 'report' ? (
            <ReportView b={A.b} comp={eA ? lib.companions[eA.id] : undefined} durationS={(durMs + (A.t0 - A.b.trip.startedAt)) / 1000} onSeek={seekReport} />
          ) : tab === 'workbench' ? (
            <>
              <div className="subnav" role="toolbar" aria-label="Workbench views">
                <div className="sgroup">
                  <span className="sglabel">Layout</span>
                  <div className="seg glass">{(Object.keys(PRESETS) as Preset[]).map((k) => <button key={k} className={preset === k ? 'on' : ''} onClick={() => { setPreset(k); if (k === 'compare' && xMode === 'time') setX('rpm'); }} title={PRESETS[k].hint}>{PRESETS[k].label}</button>)}</div>
                </div>
                <i className="vdiv" aria-hidden />
                <div className="sgroup">
                  <span className="sglabel">Plot against</span>
                  <div className="seg glass">{(['time', 'distance', 'rpm'] as XMode[]).map((k) => <button key={k} className={xMode === k ? 'on' : ''} onClick={() => setX(k)}>{k === 'time' ? 'Time' : k === 'distance' ? 'Distance' : 'RPM'}</button>)}</div>
                </div>
                <i className="vdiv" aria-hidden />
                <span className="muted small">{PRESETS[preset].hint}</span>
              </div>
              <div className="toprow">
                <RouteMap tr={A} range={visible} cursor={cursor} onPick={(i) => jump(A.s[i].t, Math.max(10, view.x1 - view.x0))} />
              </div>
              <div className="wbhead">
                {preset === 'compare' && !Bt && <span className="warn-text">Pick trip B with + B in the inbox.</span>}
                {(xMode === 'rpm' || compare) && (
                  <span className="pulls">
                    <PullPick label="A" tr={A} sel={pullSel[0]} set={(i) => setPullSel([i, pullSel[1]])} />
                    {compare && Bt && <PullPick label="B" tr={Bt} sel={pullSel[1]} set={(i) => setPullSel([pullSel[0], i])} />}
                  </span>
                )}
                {compare && <span className="legend-inline"><i className="solid" />A {eA?.bundle.trip.title} <i className="dash" />B {eB?.bundle.trip.title}</span>}
                <span className="muted small">scroll = zoom · drag = pan · double-click = whole trip</span>
              </div>
              <Workbench trips={shown} lanes={lanesIn(PRESETS[preset].lanes, units)} units={units} xMode={xMode} view={view} setView={setView} fullView={full} rpmRanges={rpmRanges} cursor={cursor} setCursor={setCursor} />
            </>
          ) : <ABDyno A={A} B={Bt} units={units} />}
        </section>
        {coachVisible && A && (
          <>
            {layout.coach === 'drawer' && <div className="scrim" onClick={() => setCoachDrawer(false)} />}
            <aside className={`coachdock ${layout.coach === 'drawer' ? 'drawer' : ''}`} aria-label="Inspector">
              <div className="dockhead">
                <Icon.coach /><span className="label">INSPECTOR</span><span className="grow" />
                <button className="icon ghost" onClick={() => (layout.coach === 'drawer' ? setCoachDrawer(false) : setCoachOpen(false))} title="Hide inspector" aria-label="Hide inspector"><Icon.close /></button>
              </div>
              <div className="insptabs" role="tablist" aria-label="Inspector sections">
                {([['moments', 'Moments'], ['measure', 'Measurements'], ['channels', 'Channels'], ['ask', 'Ask Coach']] as const).map(([k, l]) => (
                  <button key={k} role="tab" aria-selected={inspTab === k} className={inspTab === k ? 'on' : ''} onClick={() => setInspTab(k)}>{l}</button>
                ))}
              </div>
              {inspTab === 'moments' && <div className="inspector-moments">
                <HighlightList clips={highlights} none={noHighlights(A)} on={hlOn} setOn={(on) => { setHlOn(on); setReel(null); }} playing={reelOn && !reelOn.done ? reelOn.i : null} onPlay={playClip} />
                <MomentsList markers={markers} elapsed={elapsed} onGo={(m) => { if (tab !== 'replay') setTab('replay'); goMarker(m); }} demo={!!eA && isDemo(eA)} />
                <details className="inspector-findings"><summary>Detailed shift grades &amp; engineer findings</summary><Findings tr={A} onJump={jump} /></details>
              </div>}
              {inspTab === 'channels' && <Inspector tr={A} cursor={!onPlayback || inGap(A.b.columns.t as number[], A.t0, elapsed) ? null : cursor} units={units} />}

              {inspTab === 'measure' && (onPlayback ? (
                <div className="diagwrap">
                  <LiveDiagnostics tr={A} idx={cursor ?? 0} gap={inGap(A.b.columns.t as number[], A.t0, elapsed)} units={units} setUnits={setUnits}
                    open={diagOpen} setOpen={setDiagOpen} shifts={shifts} pinnedK={pinnedK} focused={tl.focused}
                    onPick={(w) => { pickShift(w); }} onFocus={(w) => { setTab('replay'); focusShift(w); }} onUnpin={() => setPinnedK(null)} onSeekMs={seekMs} />
                </div>
              ) : <p className="muted small insp-empty">Measurements follow the playhead. Open Replay to see them.</p>)}
              {/* kept mounted so a conversation survives switching tabs */}
              <div className="askwrap" hidden={inspTab !== 'ask'}>
                <AskTrip A={A} B={Bt} units={units} library={library} onJump={jump} tripName={eA ? tripLabel(eA) : undefined}
                  moment={{ cursorMs: elapsed, range: selRange }} />
              </div>
            </aside>
          </>
        )}
      </main>
      {onPlayback && A && eA && (
        <div className="bottomdock">
          <TelemetryStrip tr={A} idx={cursor ?? 0} elapsedMs={elapsed} shifts={shifts} units={units} accent={accentColor}
            dimmed={demoPull ? 'Demo Pull is running in the 3D pane; these are the trip values at the playhead.' : null} />
          {reelOn && <HighlightBar clips={highlights} i={reelOn.i} done={reelOn.done} onPlay={playClip} onClose={() => { act((c) => c.pause()); setReel(null); }} />}
          <PlaybackBar cs={{ ...cs, elapsed }} gaps={A.gaps.map((g) => ({ from: g.fromT - A.t0, to: g.toT - A.t0 }))} markers={markers}
            highlights={hlOn ? { on: !!reelOn, clips: reelOn ? highlights : [], play: () => (highlights.length ? playClip(0) : say(noHighlights(A))) } : null}
            ghostSpan={ghostOn && tab === 'replay' && ghostHere ? ghostHere : null}
            toggle={togglePlay} replay={() => { setDemoPull(false); setReel(null); act((c) => { c.seek(0); c.play(); }); }} seek={seekMs}
            setRate={(r) => act((c) => c.setRate(r))} setLoop={(on) => act((c) => c.setLoop(on))}
            stepFrames={stepFrames} onMarker={goMarker}
            label={`${new Date(eA.bundle.trip.startedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${eA.bundle.trip.mode} · ${eA.bundle.tripUuid.slice(0, 8)}`} demo={isDemo(eA)}
            demoPull={demoPull} toggleDemoPull={tab === 'replay' && (stageView === '3d' || stageView === 'both') ? () => { if (!demoPull) act((c) => c.pause()); setReel(null); setDemoPull(!demoPull); } : null}
            zoomOpen={zoomOpen} setZoomOpen={setZoomOpen} zoomSpan={zoomSpan} setZoomSpan={setZoomSpan} mac={isMac} />
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function NoTrip({ onOpenTrips, libraryOpen }: { onOpenTrips: () => void; libraryOpen: boolean }) {
  const lib = useLibrary();
  return (
    <div className="empty notrip">
      <p>{lib.syncing ? 'Looking for your trips…' : 'No trip open'}</p>
      <p className="muted small">Choose a recorded drive or a simulated sample from Trips &amp; Sync.</p>
      {!libraryOpen && <button onClick={onOpenTrips}>Open Trips &amp; Sync</button>}
    </div>
  );
}

const MOMENTS_SHOWN = 6;
function MomentsList({ markers, elapsed, onGo, demo }: { markers: Marker[]; elapsed: number; onGo: (m: Marker) => void; demo: boolean }) {
  const groups = momentGroups(markers);
  const [all, setAll] = useState<Record<string, boolean>>({});
  const mmss = (ms: number) => { const t = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
  if (!groups.length) return <p className="muted small insp-empty">No bookmarks, shifts, pulls or link drops in this trip.</p>;
  return (
    <div className="moments scroll">
      {demo && <p className="small demo-note">DEMO · simulated trip</p>}
      {groups.map((g) => (
        <section key={g.key}>
          <h5>{g.title} <span className="muted">{g.items.length}</span></h5>
          {(all[g.key] ? g.items : g.items.slice(0, MOMENTS_SHOWN)).map((m) => (
            <button key={`${m.kind}-${m.ms}`} className={`moment ${m.bad ? 'bad' : ''} ${Math.abs(m.ms - elapsed) < 500 ? 'here' : ''}`} onClick={() => onGo(m)} title="Jump the playhead here">
              <span className="mono t">{mmss(m.ms)}</span><span className="l">{m.label}</span>{m.bad && <span className="tag">{m.kind === 'shift' ? 'ROUGH' : m.kind === 'issue' ? 'ISSUE' : m.kind === 'link' ? 'DROP' : 'GAP'}</span>}
            </button>
          ))}
          {g.items.length > MOMENTS_SHOWN && <button className="linkbtn small" onClick={() => setAll({ ...all, [g.key]: !all[g.key] })}>{all[g.key] ? 'Show fewer' : `Show all ${g.items.length}`}</button>}
        </section>
      ))}
    </div>
  );
}

function PullPick({ label, tr, sel, set }: { label: string; tr: Trip; sel: number; set: (i: number) => void }) {
  if (!tr.pullsRaw.length) return <span className="muted">{label}: no clean pulls (using the visible window)</span>;
  return (
    <label className="pullpick">{label}
      <select value={sel} onChange={(e) => set(+e.target.value)}>
        {tr.pullsRaw.map((p, i) => <option key={i} value={i}>Pull {i + 1} · {ordinal(p.gear)} · {p.rpmFrom}→{p.rpmTo} · {p.seconds.toFixed(1)} s</option>)}
      </select>
    </label>
  );
}
