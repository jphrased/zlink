import { useEffect, useMemo, useState } from 'react';
import { analyze, idxAt, type Trip } from './analysis';
import { PRESETS, type Preset, type XMode } from './channels';
import { ingest, scanInbox, startLibrary, useLibrary } from './library';
import { isTauri, onDropFiles, prefs } from './platform';
import { ABDyno } from './components/ABDyno';
import { Findings } from './components/Findings';
import { AskTrip } from './components/AskTrip';
import { Inbox } from './components/Inbox';
import { Inspector } from './components/Inspector';
import { Mode22Lab, type CaptureRef } from './components/Mode22Lab';
import { RouteMap } from './components/RouteMap';
import { Workbench, type RpmRange, type View } from './components/Workbench';
import { Updates } from './components/Updates';

type Tab = 'workbench' | 'ab' | 'lab';

/** Trip B lined up with A: shifted so the chosen pulls (or the starts) coincide. */
function alignB(A: Trip, B: Trip, ia: number | null, ib: number | null): Trip {
  const ds = ia != null && ib != null ? B.sec[ib] - A.sec[ia] : 0;
  const dk = ia != null && ib != null ? B.km[ib] - A.km[ia] : 0;
  if (!ds && !dk) return B;
  return { ...B, sec: B.sec.map((x) => x - ds), km: B.km.map((x) => x - dk) };
}

export function App() {
  const lib = useLibrary();
  const [aId, setA] = useState<string | null>(null);
  const [bId, setB] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('workbench');
  const [preset, setPreset] = useState<Preset>(prefs.get('preset', 'engine'));
  const [xMode, setX] = useState<XMode>('time');
  const [cursor, setCursor] = useState<number | null>(null);
  const [insp, setInsp] = useState(prefs.get('inspector', true));
  const [pullSel, setPullSel] = useState<[number, number]>([0, 0]);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => { startLibrary(); }, []);
  useEffect(() => { if (!isTauri()) return; const h = setInterval(scanInbox, 10_000); return () => clearInterval(h); }, []);
  useEffect(() => onDropFiles(async (files) => {
    const out: string[] = [];
    for (const f of files) {
      if (!f.name.toLowerCase().endsWith('.zlink-trip')) { out.push(`${f.name}: not a .zlink-trip file`); continue; }
      try { out.push(`${f.name}: ${await ingest(await f.read(), 'drop', f.name)}`); } catch (e) { out.push(`${f.name}: ${e}`); }
    }
    setToast(out.join(' · '));
    setTimeout(() => setToast(null), 6000);
  }), []);
  useEffect(() => prefs.set('preset', preset), [preset]);
  useEffect(() => prefs.set('inspector', insp), [insp]);

  // default selection: newest real trip as A; the two demo pull sessions as A/B the first time
  useEffect(() => {
    if (!lib.entries.length) return;
    if (!aId || !lib.entries.some((e) => e.id === aId)) {
      const real = lib.entries.find((e) => e.origin !== 'demo');
      const demo = lib.entries.find((e) => e.bundle.trip.mode !== 'drag' && e.origin === 'demo');
      setA((real ?? demo ?? lib.entries[0]).id);
    }
    if (bId && !lib.entries.some((e) => e.id === bId)) setB(null);
  }, [lib.entries, aId, bId]);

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
  useEffect(() => { setView(full); setCursor(null); }, [full]);
  useEffect(() => setPullSel([0, 0]), [aId, bId]);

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
    setCursor(i);
  };

  const library = useMemo(() => lib.entries.filter((e) => !e.conflict).map((e) => e.bundle), [lib.entries]);
  const captures: CaptureRef[] = lib.entries.flatMap((e) => e.bundle.mode22.map((cap) => ({ cap, from: e.bundle.trip.title ?? 'trip' })));

  return (
    <div className="app">
      <header>
        <div className="brand"><span className="z">Z</span>LINK <b>STUDIO</b></div>
        <nav className="tabs">
          {([['workbench', 'Workbench'], ['ab', 'Setup A/B · Dyno'], ['lab', 'Mode 22 Lab']] as [Tab, string][]).map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
        </nav>
        {tab === 'workbench' && (
          <div className="controls">
            <div className="seg">{(Object.keys(PRESETS) as Preset[]).map((k) => <button key={k} className={preset === k ? 'on' : ''} onClick={() => { setPreset(k); if (k === 'compare' && xMode === 'time') setX('rpm'); }}>{PRESETS[k].label}</button>)}</div>
            <div className="seg"><span className="muted">X</span>{(['time', 'distance', 'rpm'] as XMode[]).map((k) => <button key={k} className={xMode === k ? 'on' : ''} onClick={() => setX(k)}>{k === 'time' ? 'Time' : k === 'distance' ? 'Distance' : 'RPM'}</button>)}</div>
          </div>
        )}
        <Updates />
        <div className="status muted">{isTauri() ? (lib.inboxDir ? 'Drive folder connected' : 'No inbox folder') : 'Browser preview'}</div>
      </header>
      <main>
        <Inbox a={aId} b={bId} pickA={(id) => { setA(id); if (id === bId) setB(null); }} pickB={setB} />
        <section className="center">
          {!A ? <div className="empty"><p>Loading trips…</p></div> : tab === 'workbench' ? (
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
      {toast && <div className="toast">{toast}</div>}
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
