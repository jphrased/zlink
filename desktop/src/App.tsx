import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNarrow } from './useNarrow';
import { globalKeyAllowed } from './keys';
import { analyze, idxAt, type Trip } from './analysis';
import { PRESETS, type Preset, type XMode } from './channels';
import { importFiles, isDemo, startLibrary, syncNow, useLibrary } from './library';
import { isTauri, onDropFiles, prefs } from './platform';
import { PlaybackClock, indexAt, type ClockState } from './playback';
import { ABDyno } from './components/ABDyno';
import { Findings } from './components/Findings';
import { AskTrip } from './components/AskTrip';
import { Sidebar, ago } from './components/Sidebar';
import { Replay } from './components/Replay';
import { studioShifts } from './shifts';
import { ReportView } from './components/ReportView';
import { PlaybackBar } from './components/PlaybackBar';
import { Inspector } from './components/Inspector';
import { Mode22Lab, type CaptureRef } from './components/Mode22Lab';
import { RouteMap } from './components/RouteMap';
import { Workbench, type RpmRange, type View } from './components/Workbench';
import { Updates } from './components/Updates';

type Tab = 'replay' | 'report' | 'workbench' | 'ab' | 'lab';
const PLAYBACK_TABS: Tab[] = ['replay', 'report', 'workbench'];

/** The one replay clock, re-rendering ~30×/s only while playing. */
function usePlayback() {
  const clock = useRef(new PlaybackClock(0)).current;
  const [cs, setCs] = useState<ClockState>(() => clock.state());
  useEffect(() => {
    if (!cs.playing) return;
    let h = 0, last = 0;
    const tick = (now: number) => {
      if (now - last >= 33) { last = now; const s = clock.state(); setCs(s); if (!s.playing) return; }
      h = requestAnimationFrame(tick);
    };
    h = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(h);
  }, [cs.playing, clock]);
  const act = useCallback((f: (c: PlaybackClock) => void) => { f(clock); setCs(clock.state()); }, [clock]);
  return { cs, act };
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

export function App() {
  const lib = useLibrary();
  const [aId, setA] = useState<string | null>(null);
  const [bId, setB] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('replay');
  const [preset, setPreset] = useState<Preset>(prefs.get('preset', 'engine'));
  const [xMode, setX] = useState<XMode>('time');
  const { cs, act } = usePlayback();
  const [insp, setInsp] = useState(prefs.get('inspector', true));
  const [pullSel, setPullSel] = useState<[number, number]>([0, 0]);
  const [toast, setToast] = useState<string | null>(null);
  const [pinnedK, setPinnedK] = useState<number | null>(null);
  const [sideOpen, setSideOpen] = useState<boolean>(prefs.get('sidebar', true));
  useEffect(() => prefs.set('sidebar', sideOpen), [sideOpen]);
  // Narrow windows: the sidebar is an overlay drawer that starts closed, so it never covers the stage by surprise.
  // Its state is separate from the wide-window preference so resizing back restores the user's layout.
  const narrow = useNarrow();
  const [drawer, setDrawer] = useState(false);
  useEffect(() => setDrawer(false), [narrow]);
  const sideShown = narrow ? drawer : sideOpen;
  const toggleSide = () => (narrow ? setDrawer(!drawer) : setSideOpen(!sideOpen));

  const say = useCallback((m: string) => { setToast(m); setTimeout(() => setToast((t) => (t === m ? null : t)), 6000); }, []);
  useEffect(() => { startLibrary(); }, []);
  // auto-sync: the Drive folder every 10 s, Google Drive every 60 s (inside syncNow), same path as Sync Now
  useEffect(() => { if (!isTauri()) return; const h = setInterval(() => syncNow({ auto: true }), 10_000); return () => clearInterval(h); }, []);
  useEffect(() => onDropFiles(async (files) => { const r = await importFiles(files); say(r.text); }), [say]);
  useEffect(() => { const f = (e: Event) => say((e as CustomEvent<string>).detail); window.addEventListener('zlink-toast', f); return () => window.removeEventListener('zlink-toast', f); }, [say]);
  useEffect(() => prefs.set('preset', preset), [preset]);
  useEffect(() => prefs.set('inspector', insp), [insp]);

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
  useEffect(() => {
    if (clockTrip.current === aId) { act((c) => { c.duration = durMs; if (c.elapsed() > durMs) c.seek(durMs); }); return; }
    clockTrip.current = aId;
    act((c) => c.load(durMs, 0));
  }, [aId, durMs, act]);
  const cursor = A ? indexAt(A.b.columns.t as number[], A.t0, cs.elapsed) : null;
  const seekIdx = useCallback((i: number | null) => { if (i == null || !A) return; act((c) => c.seek(A.s[i].t - A.t0)); }, [A, act]);
  const setCursor = seekIdx;
  /** report stamps are mm:ss from trip.startedAt */
  const seekReport = useCallback((s: number) => { if (!eA || !A) return; act((c) => c.seek(eA.bundle.trip.startedAt + s * 1000 - A.t0)); setTab('replay'); }, [eA, A, act]);

  // keyboard: Space = play/pause, ←/→ = 5 s (Shift = 30 s), on the workspace. A focused control keeps its own keys
  // (Space on the Engineer Report button presses that button only; arrows on the scrubber move the scrubber).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      if (!globalKeyAllowed(e.target as HTMLElement | null, e.key)) return;
      if (!A || !PLAYBACK_TABS.includes(tab)) return;
      if (e.code === 'Space') { e.preventDefault(); act((c) => (c.ended && !c.loop ? (c.seek(0), c.play()) : c.toggle())); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const d = (e.shiftKey ? 30_000 : 5_000) * (e.key === 'ArrowLeft' ? -1 : 1);
        act((c) => c.seek(c.elapsed() + d));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [A, tab, act]);
  useEffect(() => setPullSel([0, 0]), [aId, bId]);
  useEffect(() => setPinnedK(null), [aId]);
  const shiftTicks = useMemo(() => (A ? studioShifts(A).map((w) => ({ k: w.k, ms: w.tLock - A.t0, label: `${w.from}→${w.to}`, bad: w.boost.state === 'notReached' })) : []), [A]);

  const compare = preset === 'compare' && !!Bt;
  const pa = A?.pullsRaw[pullSel[0]] ?? null, pb = Bt?.pullsRaw[pullSel[1]] ?? null;
  const B = useMemo(() => (A && Bt && compare ? alignB(A, Bt, pa?.startIdx ?? null, pb?.startIdx ?? null) : null), [A, Bt, compare, pa, pb]);
  const trips = A ? (B ? [A, B] : [A]) : [];
  const rpmRanges: RpmRange[] = trips.map((tr, k) => {
    const p = k === 0 ? pa : pb;
    if (p) return { a: p.startIdx, b: p.endIdx };
    const a = idxAt(tr, tr.t0 + view.x0 * 1000), b = idxAt(tr, tr.t0 + view.x1 * 1000);
    return { a, b };
  });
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
    if (xMode === 'rpm') setX('time');
    const c = xMode === 'distance' ? A.km[i] : A.sec[i];
    const half = xMode === 'distance' ? Math.max(0.05, (A.km[idxAt(A, t + span * 500)] - A.km[idxAt(A, t - span * 500)]) / 2) : span / 2;
    setView({ x0: Math.max(full.x0, c - half), x1: c + half });
    seekIdx(i);
  };

  const library = useMemo(() => lib.entries.filter((e) => !e.conflict).map((e) => e.bundle), [lib.entries]);
  const captures: CaptureRef[] = lib.entries.flatMap((e) => e.bundle.mode22.map((cap) => ({ cap, from: e.bundle.trip.title ?? 'trip' })));

  return (
    <div className="app">
      <header>
        <div className="brand"><span className="z">Z</span>LINK <b>STUDIO</b></div>
        <button className="mini ghost sbtoggle" onClick={toggleSide} aria-expanded={sideShown} aria-controls="trips-drawer" title={sideShown ? 'Hide Trips & Sync' : 'Show Trips & Sync'}>{sideShown ? '⟨' : '☰'}{narrow && <span className="sblbl"> Trips</span>}</button>
        <nav className="tabs">
          {([['replay', 'Replay'], ['report', 'Engineer Report'], ['workbench', 'Workbench']] as [Tab, string][]).map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}{k === 'report' && eA && lib.companions[eA.id]?.reportText ? ' •' : ''}</button>)}
          <select className={`moretabs ${tab === 'ab' || tab === 'lab' ? 'on' : ''}`} value={tab === 'ab' || tab === 'lab' ? tab : ''} onChange={(e) => e.target.value && setTab(e.target.value as Tab)} title="More tools">
            <option value="">More ▾</option><option value="ab">Setup A/B · Dyno</option><option value="lab">Mode 22 Lab</option>
          </select>
        </nav>
        {lib.entries.length > 0 && (
          <select className="trippick" value={aId ?? ''} onChange={(e) => { const id = e.target.value; setA(id); if (id === bId) setB(null); }} title="Open trip">
            {lib.entries.filter((e) => !isDemo(e)).length > 0 && <optgroup label="Trips">{lib.entries.filter((e) => !isDemo(e)).map((e) => <option key={e.id} value={e.id}>{tripLabel(e)}</option>)}</optgroup>}
            {lib.entries.some(isDemo) && <optgroup label="Sample trips · simulated">{lib.entries.filter(isDemo).map((e) => <option key={e.id} value={e.id}>{tripLabel(e)}</option>)}</optgroup>}
          </select>
        )}
        {tab === 'workbench' && (
          <div className="controls">
            <div className="seg">{(Object.keys(PRESETS) as Preset[]).map((k) => <button key={k} className={preset === k ? 'on' : ''} onClick={() => { setPreset(k); if (k === 'compare' && xMode === 'time') setX('rpm'); }}>{PRESETS[k].label}</button>)}</div>
            <div className="seg"><span className="muted">X</span>{(['time', 'distance', 'rpm'] as XMode[]).map((k) => <button key={k} className={xMode === k ? 'on' : ''} onClick={() => setX(k)}>{k === 'time' ? 'Time' : k === 'distance' ? 'Distance' : 'RPM'}</button>)}</div>
          </div>
        )}
        <Updates />
        <div className="status muted">
          {!isTauri() ? 'Browser preview' : lib.syncing ? 'Syncing…' : lib.lastSync ? <span className={`tone-${lib.lastSync.tone}`}>{lib.lastSync.text} · {ago(lib.lastSync.at)}</span> : 'Not synced yet'}
          {isTauri() && <button className="mini sync-mini" disabled={lib.syncing} onClick={() => syncNow()}>⟳ Sync Now</button>}
        </div>
      </header>
      <main>
        {sideShown && narrow && <div className="scrim" onClick={() => setDrawer(false)} aria-hidden="true" />}
        {sideShown && <div id="trips-drawer" className={narrow ? 'drawer left' : 'sidewrap'} role={narrow ? 'dialog' : undefined} aria-label={narrow ? 'Trips and sync' : undefined}
          onKeyDown={narrow ? (e) => { if (e.key === 'Escape') { e.stopPropagation(); setDrawer(false); } } : undefined}>
          {narrow && <div className="drawerhead"><b>Trips &amp; Sync</b><button className="mini ghost" onClick={() => setDrawer(false)} aria-label="Close Trips and Sync">✕ Close</button></div>}
          <Sidebar a={aId} b={bId} pickA={(id) => { setA(id); if (id === bId) setB(null); if (narrow) setDrawer(false); }} pickB={setB} onImported={(id) => { if (id) { setA(id); setTab('replay'); if (narrow) setDrawer(false); } }} />
        </div>}
        <section className="center">
          {!A ? <NoTrip sideShown={sideShown} openSide={() => (narrow ? setDrawer(true) : setSideOpen(true))} /> : tab === 'replay' ? (
            <Replay tr={A} idx={cursor ?? 0} elapsedMs={cs.elapsed} playing={cs.playing} seekIdx={seekIdx} pinnedK={pinnedK} setPinnedK={setPinnedK} />
          ) : tab === 'report' ? (
            <ReportView b={A.b} comp={eA ? lib.companions[eA.id] : undefined} durationS={(durMs + (A.t0 - A.b.trip.startedAt)) / 1000} onSeek={seekReport} />
          ) : tab === 'workbench' ? (
            <>
              <div className="toprow">
                <RouteMap tr={A} range={visible} cursor={cursor} onPick={(i) => jump(A.s[i].t, Math.max(10, view.x1 - view.x0))} />
                <Findings tr={A} onJump={jump} />
                <AskTrip A={A} B={Bt} library={library} onJump={jump} />
              </div>
              <div className="wbhead">
                <span className="muted">{PRESETS[preset].hint}</span>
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
              <Workbench trips={trips} lanes={PRESETS[preset].lanes} xMode={xMode} view={view} setView={setView} fullView={full} rpmRanges={rpmRanges} cursor={cursor} setCursor={setCursor} />
            </>
          ) : tab === 'ab' ? <ABDyno A={A} B={Bt} /> : <Mode22Lab captures={captures} />}
        </section>
        {A && tab === 'workbench' && <Inspector tr={A} cursor={cursor} open={insp} toggle={() => setInsp(!insp)} />}
      </main>
      {A && eA && PLAYBACK_TABS.includes(tab) && (
        <PlaybackBar cs={cs} gaps={A.gaps.map((g) => ({ from: g.fromT - A.t0, to: g.toT - A.t0 }))}
          toggle={() => act((c) => c.toggle())} replay={() => act((c) => { c.seek(0); c.play(); })} seek={(ms) => act((c) => c.seek(ms))}
          setRate={(r) => act((c) => c.setRate(r))} setLoop={(on) => act((c) => c.setLoop(on))}
          shifts={shiftTicks} onShift={(dir) => {
            // step from the pinned shift when there is one; otherwise look past the 1.5 s pre-roll so ▶ never lands on the same shift
            const list = shiftTicks, now = cs.elapsed, at = pinnedK != null ? list.findIndex((x) => x.k === pinnedK) : -1;
            const tgt = at >= 0 ? list[at + dir] : dir > 0 ? list.find((x) => x.ms > now + 1750) : [...list].reverse().find((x) => x.ms < now);
            if (tgt) { setPinnedK(tgt.k); act((c) => c.seek(Math.max(0, tgt.ms - 1500))); }
          }}
          label={`${new Date(eA.bundle.trip.startedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${eA.bundle.trip.mode} · ${eA.bundle.tripUuid.slice(0, 8)}`} demo={isDemo(eA)} />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function NoTrip({ sideShown, openSide }: { sideShown: boolean; openSide: () => void }) {
  const lib = useLibrary();
  return (
    <div className="empty notrip">
      <div className="brand big"><span className="z">Z</span>LINK <b>STUDIO</b></div>
      <p>{lib.syncing ? 'Looking for your trips…' : 'No trip open yet.'}</p>
      <p className="muted small">Your trips arrive from the phone through Google Drive. Use <b>Sync Now</b>, pick your Drive folder or connect Google Drive in Trips &amp; Sync, or <b>Import Trip File</b>. <b>Try Demo</b> opens simulated sample trips.</p>
      {!sideShown && <button className="primary" onClick={openSide}>☰ Open Trips &amp; Sync</button>}
    </div>
  );
}

function PullPick({ label, tr, sel, set }: { label: string; tr: Trip; sel: number; set: (i: number) => void }) {
  if (!tr.pullsRaw.length) return <span className="muted">{label}: no clean pulls (using the visible window)</span>;
  return (
    <label className="pullpick">{label}
      <select value={sel} onChange={(e) => set(+e.target.value)}>
        {tr.pullsRaw.map((p, i) => <option key={i} value={i}>Pull {i + 1} · {p.gear}{p.gear === 3 ? 'rd' : 'th'} · {p.rpmFrom}→{p.rpmTo} · {p.seconds.toFixed(1)} s</option>)}
      </select>
    </label>
  );
}
