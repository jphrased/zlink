import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
import { Sim, record, mph, psi, F, REDLINE, pushLabel } from './sim.js';

const Y = '#F5B800', RED = '#FF2A3C', CY = '#00E5FF', EM = '#00E676', VIO = '#B57BFF';
const heat = (x) => { x = Math.max(0, Math.min(1, x || 0)); const s = [[0, 230, 118], [245, 184, 0], [255, 120, 30], [255, 42, 60]]; const p = x * 3, i = Math.min(2, Math.floor(p)), f = p - i; return `rgb(${s[i].map((v, k) => Math.round(v + (s[i + 1][k] - v) * f))})`; };
const GEARC = ['#4D8DFF', CY, EM, Y, '#FF781E', RED];
const fmtT = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

/* ---------------- live simulation (one shared car) ---------------- */
const live = Sim(0, 1.05);
for (let i = 0; i < 50; i++) live.step(0.02);
const liveTrail = [];
const drag = { st: 'idle', still: 0, t0: 0, dist: 0, el: 0, done: {}, res: [], prev: null, max: 0 };
const peaks = { rpm: 0, boost: -99, g: 0 };
function dragFeed(now) {
  const d = drag, p = d.prev, m = live;
  d.prev = { v: m.speed, t: now };
  if (!p) return;
  const dt = (now - p.t) / 1000;
  if (m.speed < 0.5) { d.still += dt; if (d.st !== 'running' || d.el > 0) d.st = d.still > 0.8 ? 'armed' : 'idle'; return; }
  if (d.st === 'armed') { d.st = 'running'; d.t0 = p.t; d.dist = 0; d.done = {}; d.max = 0; }
  d.still = 0;
  if (d.st !== 'running') return;
  d.dist += (((m.speed + p.v) / 2) / 3.6) * dt;
  d.el = (now - d.t0) / 1000;
  const cross = (tg) => p.t + ((tg - p.v) / (m.speed - p.v || 1)) * (now - p.t);
  [['0–30 MPH', 48.28], ['0–60 MPH', 96.56]].forEach(([n, tg]) => { if (!d.done[n] && p.v < tg && m.speed >= tg) { d.done[n] = 1; d.res.unshift({ n, s: (cross(tg) - d.t0) / 1000 }); } });
  [['60 FT', 18.288], ['1/8 MILE', 201.17], ['1/4 MILE', 402.34]].forEach(([n, ds]) => { if (!d.done[n] && d.dist >= ds) { d.done[n] = 1; d.res.unshift({ n, s: d.el, trap: m.speed }); } });
  d.max = Math.max(d.max, m.speed);
  if (d.done['1/4 MILE'] || m.speed < d.max - 5) { d.st = 'idle'; d.el = 0; }
}
let acc = 0, last = performance.now();
function simLoop(t) {
  const dt = Math.min(0.1, (t - last) / 1000); last = t; acc += dt;
  while (acc > 0.02) { live.step(0.02); acc -= 0.02; }
  liveTrail.push([live.gLat, live.gLon]); if (liveTrail.length > 36) liveTrail.shift();
  peaks.rpm = Math.max(peaks.rpm, live.rpm); peaks.boost = Math.max(peaks.boost, psi(live.boost)); peaks.g = Math.max(peaks.g, live.gTot);
  dragFeed(t);
  requestAnimationFrame(simLoop);
}
requestAnimationFrame(simLoop);
function useTick(fps = 30) { const [, set] = useState(0); useEffect(() => { let id, lastT = 0; const f = (t) => { if (t - lastT > 1000 / fps) { lastT = t; set((x) => x + 1); } id = requestAnimationFrame(f); }; id = requestAnimationFrame(f); return () => cancelAnimationFrame(id); }, [fps]); }

/* ---------------- recorded demo trips ---------------- */
const now = Date.now(), day = 864e5;
const TRIPS = [record(0.4, 1.35, 9, now - 0.2 * day), record(1.3, 1.0, 14, now - 1.1 * day), record(2.6, 0.7, 7, now - 2.4 * day), record(3.7, 1.15, 11, now - 4.3 * day)];

/* ---------------- small UI pieces ---------------- */
const I = {
  route: <path d="M4 18c3 0 3-6 7-6s4 6 9 6M4 18a2 2 0 1 0 0-.01M20 6a2 2 0 1 0 0-.01" />,
  clock: <><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></>,
  gauge: <><path d="M4 16a8 8 0 1 1 16 0" /><path d="M12 16l4-5" /></>,
  turbo: <><circle cx="12" cy="12" r="7" /><path d="M12 5c3 2 3 5 0 7s-3 5 0 7M5 12c2-3 5-3 7 0s5 3 7 0" /></>,
  pedal: <><path d="M7 20l4-14h4l-4 14z" /><path d="M6 20h8" /></>,
  target: <><circle cx="12" cy="12" r="7" /><path d="M12 3v4M12 17v4M3 12h4M17 12h4" /></>,
  brake: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /><path d="M5 6a10 10 0 0 0 0 12M19 6a10 10 0 0 1 0 12" /></>,
  climb: <path d="M3 19l6-8 4 4 8-10M17 5h4v4" />,
  oil: <path d="M12 4s-5 6-5 10a5 5 0 0 0 10 0c0-4-5-10-5-10z" />,
  therm: <><path d="M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0z" /><path d="M12 10v6" /></>,
  air: <path d="M3 8h11a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h8" />,
  dl: <><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></>,
  live: <><path d="M4 16a8 8 0 1 1 16 0" /><path d="M12 16l3.5-4.5" /><circle cx="12" cy="16" r="1.2" /></>,
  trips: <><circle cx="6" cy="17" r="2.2" /><circle cx="18" cy="6" r="2.2" /><path d="M8 17h5a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h5" /></>,
  car: <><path d="M4 15l2-5a2 2 0 0 1 2-1h8a2 2 0 0 1 2 1l2 5v3H4z" /><circle cx="8" cy="15.5" r="1.3" /><circle cx="16" cy="15.5" r="1.3" /></>,
  prev: <path d="M7 5v14M19 5l-9 7 9 7z" />, next: <path d="M17 5v14M5 5l9 7-9 7z" />, play: <path d="M7 4l13 8-13 8z" />, pause: <path d="M7 4h4v16H7zM14 4h4v16h-4z" />,
};
const Icon = ({ n, c = 'currentColor', s = 18, fill }) => <svg width={s} height={s} viewBox="0 0 24 24" fill={fill ? c : 'none'} stroke={c} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{I[n]}</svg>;

const Wordmark = () => (
  <div className="wm"><svg width="16" height="20" viewBox="0 0 16 20" aria-hidden="true"><path d="M10 1L2 11h5l-2 8 9-11H9z" fill={Y} style={{ filter: `drop-shadow(0 0 4px ${Y})` }} /></svg><span>ZLink</span></div>
);

function ShiftBar({ rpm }) {
  const n = 18, start = 3800, shift = REDLINE - 300, lit = Math.max(0, Math.min(n, Math.ceil(((rpm - start) / (shift - start)) * n)));
  const flash = rpm >= shift && Math.floor(performance.now() / 85) % 2 === 0;
  return (
    <div className="shift" role="img" aria-label={`Shift light ${lit} of ${n}`}>
      {Array.from({ length: n }, (_, i) => {
        const c = i < n * 0.45 ? EM : i < n * 0.75 ? Y : RED;
        const on = rpm >= shift ? flash : i < lit;
        const col = rpm >= shift ? RED : c;
        return <i key={i} style={on ? { background: col, boxShadow: `0 0 10px ${col}, 0 0 2px ${col}` } : null} />;
      })}
    </div>
  );
}

const polar = (cx, cy, r, deg) => { const a = ((deg - 90) * Math.PI) / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
const arcD = (cx, cy, r, a0, a1) => { const [x0, y0] = polar(cx, cy, r, a0), [x1, y1] = polar(cx, cy, r, a1); return `M${x0} ${y0}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1} ${y1}`; };

function Tach({ rpm, peak, children }) {
  const A0 = -130, A1 = 130, max = 8000, r = 120, th = 14;
  const f = Math.min(1, rpm / max), av = A0 + (A1 - A0) * f, ar = A0 + (A1 - A0) * (REDLINE / max), ap = A0 + (A1 - A0) * Math.min(1, peak / max);
  const hot = rpm >= REDLINE - 300;
  return (
    <div className="tach">
      <svg viewBox="0 0 300 300" aria-hidden="true">
        <defs>
          <linearGradient id="tg" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor={Y} stopOpacity=".25" /><stop offset=".8" stopColor={Y} /><stop offset="1" stopColor={hot ? RED : '#FFD24D'} /></linearGradient>
          <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="5" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
        </defs>
        <path d={arcD(150, 150, r, A0, A1)} stroke="rgba(255,255,255,.06)" strokeWidth={th} fill="none" strokeLinecap="round" />
        <path d={arcD(150, 150, r, ar, A1)} stroke={RED} strokeOpacity=".3" strokeWidth={th} fill="none" />
        {Array.from({ length: 41 }, (_, i) => {
          const a = A0 + ((A1 - A0) * i) / 40, major = i % 5 === 0, red = (i / 40) * max >= REDLINE;
          const [x0, y0] = polar(150, 150, r + th / 2 + 4, a), [x1, y1] = polar(150, 150, r + th / 2 + (major ? 13 : 8), a);
          return <line key={i} x1={x0} y1={y0} x2={x1} y2={y1} stroke={red ? RED : major ? 'rgba(255,255,255,.55)' : 'rgba(255,255,255,.18)'} strokeWidth={major ? 2 : 1} />;
        })}
        {Array.from({ length: 9 }, (_, i) => { const [x, y] = polar(150, 150, r - th - 10, A0 + ((A1 - A0) * i) / 8); return <text key={i} x={x} y={y + 4} className="tachn" fill={i * 1000 >= REDLINE ? RED : 'rgba(255,255,255,.5)'}>{i}</text>; })}
        {f > 0.003 && <path d={arcD(150, 150, r, A0, av)} stroke="url(#tg)" strokeWidth={th} fill="none" strokeLinecap="round" filter="url(#glow)" />}
        {peak > 0 && (() => { const [x0, y0] = polar(150, 150, r - th / 2 - 3, ap), [x1, y1] = polar(150, 150, r + th / 2 + 3, ap); return <line x1={x0} y1={y0} x2={x1} y2={y1} stroke={RED} strokeWidth="3" strokeLinecap="round" />; })()}
        {(() => { const [x, y] = polar(150, 150, r, av); return <circle cx={x} cy={y} r="7" fill="#fff" style={{ filter: `drop-shadow(0 0 6px ${hot ? RED : Y})` }} />; })()}
        <text x="150" y="268" className="tachu">×1000 RPM</text>
      </svg>
      <div className="tachc">{children}</div>
    </div>
  );
}

function ArcMini({ value, min, max, color, peak, label, unit, digits = 1 }) {
  const A0 = -120, A1 = 120, f = Math.max(0, Math.min(1, (value - min) / (max - min))), av = A0 + (A1 - A0) * f;
  const zero = A0 + (A1 - A0) * ((0 - min) / (max - min));
  const ap = peak != null ? A0 + (A1 - A0) * Math.max(0, Math.min(1, (peak - min) / (max - min))) : null;
  return (
    <div className="mini">
      <svg viewBox="0 0 120 100" aria-hidden="true">
        <path d={arcD(60, 60, 44, A0, A1)} stroke="rgba(255,255,255,.07)" strokeWidth="8" fill="none" strokeLinecap="round" />
        <path d={value >= 0 ? arcD(60, 60, 44, zero, Math.max(zero + 0.1, av)) : arcD(60, 60, 44, av, zero)} stroke={value >= 0 ? color : 'rgba(255,255,255,.35)'} strokeWidth="8" fill="none" strokeLinecap="round" style={{ filter: value > 0 ? `drop-shadow(0 0 5px ${color})` : 'none' }} />
        {(() => { const [x0, y0] = polar(60, 60, 38, zero), [x1, y1] = polar(60, 60, 50, zero); return <line x1={x0} y1={y0} x2={x1} y2={y1} stroke="rgba(255,255,255,.4)" strokeWidth="1.5" />; })()}
        {ap != null && (() => { const [x0, y0] = polar(60, 60, 38, ap), [x1, y1] = polar(60, 60, 50, ap); return <line x1={x0} y1={y0} x2={x1} y2={y1} stroke={RED} strokeWidth="2.5" strokeLinecap="round" />; })()}
      </svg>
      <div className="minic"><b className="mono" style={{ color }}>{value.toFixed(digits)}</b><span>{unit}{value < 0 ? ' VAC' : ''}</span></div>
      <div className="lbl abs">{label}</div>
    </div>
  );
}

function GMeter({ gLat, gLon, trail, peak, size = 200 }) {
  const c = 100, R = 84, max = 1.5, P = (la, lo) => [c + (la / max) * R, c - (lo / max) * R];
  const [x, y] = P(gLat, gLon), g = Math.hypot(gLat, gLon), col = g > 1 ? RED : g > 0.6 ? Y : EM;
  return (
    <svg className="gm" viewBox="0 0 200 200" width={size} height={size} role="img" aria-label={`G-force ${g.toFixed(2)} g`}>
      <defs><radialGradient id="gbg"><stop offset="0" stopColor="rgba(0,230,118,.06)" /><stop offset="1" stopColor="rgba(0,0,0,0)" /></radialGradient></defs>
      <circle cx={c} cy={c} r={R} fill="url(#gbg)" />
      {[0.5, 1, 1.5].map((k) => <circle key={k} cx={c} cy={c} r={(k / max) * R} fill="none" stroke={k === 1 ? 'rgba(255,255,255,.22)' : 'rgba(255,255,255,.1)'} strokeDasharray={k === 1.5 ? '' : '2 3'} />)}
      <path d={`M${c} ${c - R - 4}V${c + R + 4}M${c - R - 4} ${c}H${c + R + 4}`} stroke="rgba(255,255,255,.12)" />
      {[0.5, 1, 1.5].map((k) => <text key={k} x={c + 3} y={c - (k / max) * R + 9} className="gml">{k.toFixed(1)}</text>)}
      <text x={c} y="9" className="gma" fill={EM}>ACCEL</text><text x={c} y="198" className="gma" fill={RED}>BRAKE</text>
      <text x="6" y={c + 3} className="gma">L</text><text x="194" y={c + 3} className="gma">R</text>
      {peak > 0.05 && <circle cx={c} cy={c} r={(Math.min(max, peak) / max) * R} fill="none" stroke={RED} strokeOpacity=".7" strokeDasharray="3 4" strokeWidth="1.4" />}
      {trail.map(([la, lo], i) => { const [tx, ty] = P(la, lo), k = i / trail.length; return <circle key={i} cx={tx} cy={ty} r={2 + k * 4} fill={col} opacity={k * 0.35} />; })}
      <circle cx={x} cy={y} r="13" fill={col} opacity=".18" />
      <circle cx={x} cy={y} r="7" fill={col} style={{ filter: `drop-shadow(0 0 6px ${col})` }} />
    </svg>
  );
}

const GearBadge = ({ gear, hot, size = 'l' }) => <div className={`gear ${size}${hot ? ' hot' : ''}`} aria-label={`Gear ${gear ?? 'neutral'}`}>{gear ?? 'N'}</div>;
const Bar = ({ v, color, segments }) => segments ? (
  <div className="segbar">{Array.from({ length: 14 }, (_, i) => { const on = i / 14 < v; const c = i < 6 ? '#4D8DFF' : i < 10 ? EM : i < 12 ? Y : RED; return <i key={i} style={on ? { background: c, boxShadow: `0 0 6px ${c}` } : null} />; })}</div>
) : <div className="bar"><i style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%`, background: color, boxShadow: `0 0 8px ${color}` }} /></div>;

function PushRing({ score, size = 64 }) {
  const r = 26, C = 2 * Math.PI * r, col = score >= 60 ? RED : score >= 35 ? Y : EM;
  return (
    <div className="ring" style={{ width: size, height: size }} aria-label={`Push score ${score}, ${pushLabel(score)}`}>
      <svg viewBox="0 0 64 64">
        <circle cx="32" cy="32" r={r} stroke="rgba(255,255,255,.08)" strokeWidth="5" fill="none" />
        <circle cx="32" cy="32" r={r} stroke={col} strokeWidth="5" fill="none" strokeLinecap="round" strokeDasharray={`${(C * score) / 100} ${C}`} transform="rotate(-90 32 32)" style={{ filter: `drop-shadow(0 0 4px ${col})` }} />
      </svg>
      <div className="ringc"><b style={{ color: col }}>{score}</b><span>{pushLabel(score)}</span></div>
    </div>
  );
}

function RouteSilhouette({ trip, w = 96, h = 64 }) {
  const d = useMemo(() => {
    const s = trip.s.filter((_, i) => i % 6 === 0);
    let a = 1e9, b = -1e9, c = 1e9, e = -1e9;
    s.forEach((p) => { a = Math.min(a, p.lat); b = Math.max(b, p.lat); c = Math.min(c, p.lon); e = Math.max(e, p.lon); });
    const k = Math.cos((a * Math.PI) / 180), sc = Math.min((w - 10) / ((e - c) * k), (h - 10) / (b - a));
    return s.map((p, i) => `${i ? 'L' : 'M'}${(w / 2 + (p.lon - (c + e) / 2) * k * sc).toFixed(1)} ${(h / 2 - (p.lat - (a + b) / 2) * sc).toFixed(1)}`).join('') + 'Z';
  }, [trip, w, h]);
  return (
    <svg className="sil" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <path d={d} fill="none" stroke={Y} strokeOpacity=".18" strokeWidth="6" strokeLinejoin="round" />
      <path d={d} fill="none" stroke={Y} strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

/* ---------------- LIVE ---------------- */
const MODES = [['daily', 'DAILY'], ['backroad', 'BACKROAD'], ['circuit', 'CIRCUIT'], ['drag', 'DRAG']];
function Live() {
  useTick(30);
  const [mode, setMode] = useState('daily');
  const [recT0] = useState(Date.now());
  const m = live, hot = m.rpm >= REDLINE - 300;
  const choose = (k) => { setMode(k); live.drag = k === 'drag'; drag.res = []; drag.st = 'idle'; };
  const oilCold = m.oil < 80, catHot = m.iat > 55;
  return (
    <div className="screen">
      <ShiftBar rpm={m.rpm} />
      <div className="hd">
        <Wordmark />
        <div className="hdr">
          <span className="recp"><i />REC <b className="mono">{fmtT(Date.now() - recT0)}</b></span>
          <span className="livep">LIVE · DEMO</span>
        </div>
      </div>
      <div className="chips" role="tablist" aria-label="Drive mode">{MODES.map(([k, l]) => <button key={k} role="tab" aria-selected={mode === k} className={mode === k ? 'on' : ''} onClick={() => choose(k)}>{l}</button>)}</div>
      <Tach rpm={m.rpm} peak={peaks.rpm}>
        <div className="spd mono">{Math.round(mph(m.speed))}</div>
        <div className="spdu">MPH</div>
        <div className="tachrow"><GearBadge gear={m.gear} hot={hot} /><div className="rpmr"><b className="mono" style={{ color: hot ? RED : Y }}>{Math.round(m.rpm).toLocaleString()}</b><span>RPM</span></div></div>
      </Tach>
      {mode === 'drag' ? <DragPanel /> : (
        <>
          <div className="row2">
            <div className="glass pad c"><ArcMini value={psi(m.boost)} min={-15} max={20} color={CY} peak={peaks.boost} label="TURBO BOOST" unit="PSI" /></div>
            <div className="glass pad c"><div className="lbl abs">G-FORCE</div><GMeter gLat={m.gLat} gLon={m.gLon} trail={liveTrail} peak={peaks.g} size={150} /><div className="gread mono">{m.gTot.toFixed(2)}<span>g</span></div></div>
          </div>
          <div className="glass pad bars">
            <div className="brow"><span className="lbl">THROTTLE</span><Bar v={m.throttle / 100} color={EM} /><b className="mono" style={{ color: EM }}>{Math.round(m.throttle)}%</b></div>
            <div className="brow"><span className="lbl">ENGINE LOAD</span><Bar v={m.load / 100} color={Y} /><b className="mono">{Math.round(m.load)}%</b></div>
          </div>
          <div className="tiles3">
            <Vital icon="oil" label="OIL TEMP" v={F(m.oil).toFixed(0)} u="°F" c={oilCold ? '#4FC3F7' : null} sub={oilCold ? 'WARMING UP' : null} subc={Y} />
            <Vital icon="therm" label="COOLANT" v={F(m.coolant).toFixed(0)} u="°F" />
            <Vital icon="air" label="CHARGE AIR" v={F(m.iat).toFixed(0)} u="°F" c={catHot ? RED : null} sub={catHot ? 'HEAT SOAK' : null} />
            <Vital icon="gauge" label="IGN. TIMING" v={m.timing.toFixed(1)} u="°" />
            <Vital icon="gauge" label="BATTERY" v={m.volt.toFixed(1)} u="V" />
            <Vital icon="target" label="PUSH SCORE" v={Math.round(m.push * 100)} u="%" c={Y} />
          </div>
          {oilCold && <div className="alert warnb" role="status"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={Y} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3L2 21h20zM12 10v5M12 18h.01" /></svg>Oil warming up: Keep under 4,000 RPM until 176°F</div>}
          <p className="fine">Red ticks indicate session peaks.</p>
        </>
      )}
    </div>
  );
}
const Vital = ({ icon, label, v, u, c, sub, subc }) => (
  <div className="glass tile"><div className="tl"><Icon n={icon} s={14} c={c || 'rgba(255,255,255,.45)'} /><span>{label}</span></div><div className="tv mono" style={c ? { color: c } : null}>{v}<small>{u}</small></div>{sub && <div className="tsub" style={{ color: subc || c }}>{sub}</div>}</div>
);
function DragPanel() {
  const d = drag, c = d.st === 'armed' ? EM : d.st === 'running' ? Y : 'rgba(255,255,255,.3)';
  return (
    <>
      <div className="glass dragc" style={{ borderColor: c, boxShadow: d.st !== 'idle' ? `0 0 24px ${c}33, inset 0 1px 0 rgba(255,255,255,.06)` : undefined }}>
        <div className="dst" style={{ color: c }}>{d.st === 'armed' ? 'ARMED · LAUNCH WHEN READY' : d.st === 'running' ? 'RUNNING' : 'COME TO A FULL STOP TO ARM'}</div>
        <div className="dtm mono">{d.st === 'running' ? d.el.toFixed(2) : '0.00'}<small>s</small></div>
        <div className="fine mono">{(d.dist * 3.28084).toFixed(0)} FT</div>
      </div>
      <div className="sec">RESULTS</div>
      {d.res.length ? d.res.slice(0, 8).map((r, i) => <div key={i} className="runrow"><span>{r.n}</span><b className="mono">{r.s.toFixed(2)}s{r.trap ? ` @ ${Math.round(mph(r.trap))}` : ''}</b></div>) : <p className="fine">The demo car launches every few seconds. Times appear here.</p>}
    </>
  );
}

/* ---------------- TRIPS LIST ---------------- */
function Trips({ open }) {
  const tot = TRIPS.reduce((a, t) => a + t.dist, 0), avg = Math.round(TRIPS.reduce((a, t) => a + t.score, 0) / TRIPS.length), pb = Math.max(...TRIPS.map((t) => t.mx.boost));
  return (
    <div className="screen">
      <div className="hd"><h1 className="h">TRIPS</h1><Wordmark /></div>
      <div className="glass sumbar">
        <div><span className="lbl">TOTAL</span><b className="mono">{mph(tot).toFixed(1)}<small>mi</small></b></div>
        <div><span className="lbl">AVG PUSH</span><b className="mono" style={{ color: Y }}>{avg}</b></div>
        <div><span className="lbl">PEAK BOOST</span><b className="mono" style={{ color: CY }}>{psi(pb).toFixed(1)}<small>psi</small></b></div>
      </div>
      {TRIPS.map((t, i) => (
        <button key={i} className="glass tripc" onClick={() => open(i)}>
          <RouteSilhouette trip={t} />
          <div className="tripm">
            <div className="d1">{new Date(t.start).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</div>
            <div className="d2 mono">{new Date(t.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · {t.mins} MIN</div>
            <div className="tstats mono"><span>{mph(t.dist).toFixed(1)}<small>mi</small></span><span>{Math.round(mph(t.mx.speed))}<small>top</small></span><span>{t.mx.g.toFixed(2)}<small>g</small></span></div>
          </div>
          <PushRing score={t.score} />
        </button>
      ))}
    </div>
  );
}

/* ---------------- TRIP DETAIL ---------------- */
const HM = [['agg', 'THR + BOOST', (p) => Math.min(1, 0.7 * (p.throttle / 100) + 0.5 * Math.max(0, p.boost) / 105)], ['grip', 'G-FORCE', (p) => Math.min(1, p.gTot)], ['speed', 'SPEED', (p) => Math.min(1, p.speed / 190)], ['gear', 'GEAR', (p) => (p.gear ? (p.gear - 1) / 5 : 0)]];
const CH = [
  { k: 'RPM', c: Y, f: (p) => p.rpm, fm: (v) => Math.round(v).toLocaleString(), lo: 0, hi: 7500 },
  { k: 'PSI', c: CY, f: (p) => psi(p.boost), fm: (v) => v.toFixed(1) },
  { k: 'MPH', c: '#E8ECF2', f: (p) => mph(p.speed), fm: (v) => v.toFixed(0), lo: 0 },
  { k: 'THR', c: EM, f: (p) => p.throttle, fm: (v) => `${v.toFixed(0)}%`, lo: 0, hi: 100 },
];
function rng(seed) { let x = Math.sin(seed) * 1e4; return () => { x = Math.sin(x * 9301 + 49297) * 233280; return x - Math.floor(x); }; }
function useCanvas(draw, deps) {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const go = () => { const r = c.getBoundingClientRect(), d = devicePixelRatio || 1; c.width = r.width * d; c.height = r.height * d; const x = c.getContext('2d'); x.setTransform(d, 0, 0, d, 0, 0); draw(x, r.width, r.height); };
    go(); const ro = new ResizeObserver(go); ro.observe(c); return () => ro.disconnect();
  }, deps);
  return ref;
}

function TacticalMap({ trip, hm, idx, onPin }) {
  const s = trip.s;
  const [box, setBox] = useState({ w: 0, h: 0 });
  const proj = useMemo(() => {
    let a = 1e9, b = -1e9, c = 1e9, e = -1e9;
    s.forEach((p) => { a = Math.min(a, p.lat); b = Math.max(b, p.lat); c = Math.min(c, p.lon); e = Math.max(e, p.lon); });
    const k = Math.cos((a * Math.PI) / 180), W = box.w || 1, H = box.h || 1, sc = Math.min((W - 60) / ((e - c) * k), (H - 60) / (b - a));
    return (p) => [W / 2 + (p.lon - (c + e) / 2) * k * sc, H / 2 - (p.lat - (a + b) / 2) * sc];
  }, [trip, box]);
  const base = useCanvas((x, W, H) => {
    if (W !== box.w || H !== box.h) setBox({ w: W, h: H });
    const R = rng(trip.start % 1000);
    const bg = x.createRadialGradient(W * 0.5, H * 0.45, 10, W * 0.5, H * 0.5, W * 0.8); bg.addColorStop(0, '#0d1219'); bg.addColorStop(1, '#05070a');
    x.fillStyle = bg; x.fillRect(0, 0, W, H);
    // contours
    x.strokeStyle = 'rgba(80,120,160,.07)'; x.lineWidth = 1;
    for (let k = 0; k < 7; k++) { const cx = W * (0.2 + R() * 0.6), cy = H * (0.2 + R() * 0.6); for (let r = 20; r < 160; r += 18) { x.beginPath(); for (let a = 0; a <= 6.3; a += 0.2) { const rr = r * (1 + 0.15 * Math.sin(a * 3 + k)); const px = cx + rr * Math.cos(a), py = cy + rr * 0.7 * Math.sin(a); a ? x.lineTo(px, py) : x.moveTo(px, py); } x.stroke(); } }
    // street grid, two rotated families
    const fam = (ang, gap, alpha) => { x.save(); x.translate(W / 2, H / 2); x.rotate(ang); x.strokeStyle = `rgba(150,170,200,${alpha})`; for (let i = -W; i < W; i += gap * (0.6 + R() * 0.8)) { x.lineWidth = R() < 0.12 ? 2.2 : 0.8; x.beginPath(); x.moveTo(i, -H); x.lineTo(i + (R() - 0.5) * 30, H); x.stroke(); } x.restore(); };
    fam(0.35, 22, 0.07); fam(0.35 + Math.PI / 2, 26, 0.07);
    // major roads
    x.strokeStyle = 'rgba(170,190,220,.13)'; x.lineWidth = 3;
    for (let k = 0; k < 3; k++) { x.beginPath(); x.moveTo(-10, H * R()); x.bezierCurveTo(W * 0.3, H * R(), W * 0.7, H * R(), W + 10, H * R()); x.stroke(); }
    if (!box.w) return;
    // route halo + heat segments
    const col = (v) => (hm === 3 ? GEARC[Math.round(v * 5)] : heat(v)), f = HM[hm][2];
    x.lineCap = 'round'; x.lineJoin = 'round';
    x.save(); x.shadowBlur = 14; x.shadowColor = 'rgba(245,184,0,.3)'; x.strokeStyle = 'rgba(245,184,0,.10)'; x.lineWidth = 10; x.beginPath(); s.forEach((p, i) => { const [u, v] = proj(p); i ? x.lineTo(u, v) : x.moveTo(u, v); }); x.closePath(); x.stroke(); x.restore();
    x.lineWidth = 3.5;
    for (let i = 1; i < s.length; i++) { const [u0, v0] = proj(s[i - 1]), [u1, v1] = proj(s[i]); const cc = col(f(s[i])); x.strokeStyle = cc; x.shadowBlur = 2; x.shadowColor = cc; x.beginPath(); x.moveTo(u0, v0); x.lineTo(u1, v1); x.stroke(); }
    x.shadowBlur = 0;
    trip.ev.forEach((e) => { const [u, v] = proj(s[e.i]); x.fillStyle = '#05070a'; x.beginPath(); x.arc(u, v, 6, 0, 7); x.fill(); x.strokeStyle = e.c; x.lineWidth = 2.5; x.stroke(); });
  }, [trip, hm, box.w, box.h]);
  // Place callout pills near their point without overlapping each other
  const pills = useMemo(() => {
    if (!box.w) return [];
    const placed = [];
    for (const e of [...trip.ev].sort((a, b) => proj(s[a.i])[1] - proj(s[b.i])[1])) {
      const [ax, ay] = proj(s[e.i]);
      let x = Math.max(6, Math.min(box.w - 126, ax - 50)), y = ay > 50 ? ay - 38 : ay + 14;
      for (let k = 0; k < 12 && placed.some((p) => Math.abs(p.x - x) < 118 && Math.abs(p.y - y) < 27); k++) y += 27;
      y = Math.min(box.h - 52, y);
      placed.push({ e, x, y, ax, ay });
    }
    return placed;
  }, [trip, box]);
  const over = useCanvas((x, W, H) => {
    if (!box.w) return;
    const p = s[idx], [u, v] = proj(p), q = s[Math.min(s.length - 1, idx + 3)], [u2, v2] = proj(q), ang = Math.atan2(v2 - v, u2 - u);
    for (let j = Math.max(1, idx - 90); j <= idx; j++) { const [a0, b0] = proj(s[j - 1]), [a1, b1] = proj(s[j]); x.strokeStyle = `rgba(255,255,255,${(1 - (idx - j) / 90) * 0.9})`; x.lineWidth = 3; x.lineCap = 'round'; x.beginPath(); x.moveTo(a0, b0); x.lineTo(a1, b1); x.stroke(); }
    x.save(); x.translate(u, v); x.rotate(ang);
    const cone = x.createRadialGradient(0, 0, 4, 0, 0, 60); cone.addColorStop(0, 'rgba(245,184,0,.45)'); cone.addColorStop(1, 'rgba(245,184,0,0)');
    x.fillStyle = cone; x.beginPath(); x.moveTo(0, 0); x.arc(0, 0, 60, -0.45, 0.45); x.closePath(); x.fill();
    x.rotate(Math.PI / 2); x.shadowBlur = 12; x.shadowColor = Y; x.fillStyle = '#05070a'; x.strokeStyle = Y; x.lineWidth = 2.5; x.beginPath(); x.arc(0, 0, 11, 0, 7); x.fill(); x.stroke();
    x.shadowBlur = 0; x.fillStyle = Y; x.beginPath(); x.moveTo(0, -7); x.lineTo(5.5, 6); x.lineTo(0, 3); x.lineTo(-5.5, 6); x.closePath(); x.fill(); x.restore();
  }, [idx, box.w, box.h, trip]);
  return (
    <div className="map">
      <canvas ref={base} /><canvas ref={over} />
      {box.w > 0 && pills.map((pp) => (
        <button key={pp.e.k} className="pill" onClick={() => onPin(pp.e.i)} style={{ left: pp.x, top: pp.y, borderColor: pp.e.c + '88' }}><i style={{ background: pp.e.c, boxShadow: `0 0 6px ${pp.e.c}` }} />{pp.e.l}</button>
      ))}
      {box.w > 0 && <svg className="leaders" width={box.w} height={box.h}>{pills.map((pp) => <line key={pp.e.k} x1={pp.ax} y1={pp.ay} x2={pp.x + 50} y2={pp.y + 12} stroke={pp.e.c} strokeOpacity=".55" strokeWidth="1" />)}</svg>}
      <div className="maplbl mono">N ↑ · DEMO ROUTE</div>
      <div className="leg">{hm === 3 ? '1ST' : 'LOW'}{[0, 0.25, 0.5, 0.75, 1].map((q) => <i key={q} style={{ background: hm === 3 ? GEARC[Math.round(q * 5)] : heat(q) }} />)}{hm === 3 ? '6TH' : 'HIGH'}</div>
    </div>
  );
}

function TelemetryChart({ trip, idx, onSeek }) {
  const s = trip.s;
  const [hover, setHover] = useState(null);
  const [w, setW] = useState(0);
  const ref = useCanvas((y, W, H) => {
    setW(W);
    const L = (H - 8) / CH.length, n = Math.floor(W);
    y.fillStyle = 'rgba(255,255,255,.02)'; y.fillRect(0, 0, W, H);
    y.strokeStyle = 'rgba(255,255,255,.04)'; y.lineWidth = 1; for (let gx = 0; gx < W; gx += 32) { y.beginPath(); y.moveTo(gx, 0); y.lineTo(gx, H); y.stroke(); }
    for (let i = 0; i < n; i += 3) { y.fillStyle = heat(s[Math.floor((i / (n - 1)) * (s.length - 1))].push); y.fillRect(i, 0, 3, 3); }
    CH.forEach((ch, k) => {
      const vals = []; for (let i = 0; i < n; i++) vals.push(ch.f(s[Math.floor((i / (n - 1)) * (s.length - 1))]));
      const mn = ch.lo ?? Math.min(...vals), mx = ch.hi ?? Math.max(...vals), top = 8 + k * L, Y0 = (v) => top + L - 4 - ((v - mn) / (mx - mn || 1)) * (L - 12);
      if (k) { y.strokeStyle = 'rgba(255,255,255,.06)'; y.beginPath(); y.moveTo(0, top); y.lineTo(W, top); y.stroke(); }
      const g = y.createLinearGradient(0, top, 0, top + L); g.addColorStop(0, ch.c + '55'); g.addColorStop(1, ch.c + '00');
      y.beginPath(); y.moveTo(0, top + L); vals.forEach((v, i) => y.lineTo(i, Y0(v))); y.lineTo(n - 1, top + L); y.closePath(); y.fillStyle = g; y.fill();
      y.beginPath(); vals.forEach((v, i) => (i ? y.lineTo(i, Y0(v)) : y.moveTo(i, Y0(v)))); y.strokeStyle = ch.c; y.lineWidth = 1.6; y.shadowBlur = 6; y.shadowColor = ch.c; y.stroke(); y.shadowBlur = 0;
    });
    trip.ev.forEach((e) => { const X = (e.i / (s.length - 1)) * W; y.strokeStyle = e.c; y.setLineDash([2, 3]); y.beginPath(); y.moveTo(X, 3); y.lineTo(X, H); y.stroke(); y.setLineDash([]); });
  }, [trip]);
  const xy = (e) => { const r = e.currentTarget.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
  const toIdx = (f) => Math.round(f * (s.length - 1));
  const p = s[idx], X = w ? (idx / (s.length - 1)) * w : 0, L = 192 / CH.length;
  return (
    <div className="chart" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); onSeek(toIdx(xy(e))); }}
      onPointerMove={(e) => { const f = xy(e); setHover(f); if (e.buttons) onSeek(toIdx(f)); }} onPointerLeave={() => setHover(null)}
      role="slider" aria-label="Playback position" aria-valuemin={0} aria-valuemax={s.length - 1} aria-valuenow={idx} tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'ArrowRight') onSeek(Math.min(s.length - 1, idx + 25)); if (e.key === 'ArrowLeft') onSeek(Math.max(0, idx - 25)); }}>
      <canvas ref={ref} />
      {CH.map((ch, k) => <div key={ch.k} className="chl mono" style={{ top: 10 + k * L, color: ch.c }}>{ch.k} <b>{ch.fm(ch.f(p))}</b></div>)}
      {hover != null && <div className="hov" style={{ left: hover * 100 + '%' }} />}
      <div className="cur" style={{ left: X }} />
      <div className="curpill mono" style={{ left: Math.max(34, Math.min(w - 34, X)) }}>{fmtT(p.t - s[0].t)} / {fmtT(s[s.length - 1].t - s[0].t)}</div>
    </div>
  );
}

function TripDetail({ ti, back, toast }) {
  const t = TRIPS[ti], s = t.s;
  const [idx, setIdx] = useState(Math.floor(s.length * 0.4));
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(2);
  const [hm, setHm] = useState(0);
  const st = useRef({ idx, rate, acc: 0 }); st.current.idx = idx; st.current.rate = rate;
  useEffect(() => {
    if (!playing) return;
    let id, lastT = performance.now();
    const f = (tt) => {
      const r = st.current; r.acc += (tt - lastT) * r.rate; lastT = tt;
      let i = r.idx; while (r.acc >= 200 && i < s.length - 1) { i++; r.acc -= 200; }
      if (i !== r.idx) setIdx(i);
      if (i >= s.length - 1) { setPlaying(false); return; }
      id = requestAnimationFrame(f);
    };
    id = requestAnimationFrame(f); return () => cancelAnimationFrame(id);
  }, [playing]);
  const seek = useCallback((i) => { setPlaying(false); setIdx(i); }, []);
  const jump = (d) => { const ix = t.ev.map((e) => e.i); const n = d > 0 ? ix.find((x) => x > idx + 2) : [...ix].reverse().find((x) => x < idx - 2); if (n != null) seek(n); };
  const p = s[idx], near = t.ev.find((e) => Math.abs(e.i - idx) < 4), hot = p.rpm > REDLINE - 300;
  const trail = s.slice(Math.max(0, idx - 24), idx + 1).map((q) => [q.gLat, q.gLon]);
  const csv = () => ['time_s,lat,lon,speed_mph,rpm,throttle_pct,boost_psi,gear,g_lat,g_lon', ...s.map((x) => [((x.t - s[0].t) / 1000).toFixed(2), x.lat.toFixed(6), x.lon.toFixed(6), mph(x.speed).toFixed(1), Math.round(x.rpm), x.throttle.toFixed(0), psi(x.boost).toFixed(2), x.gear ?? '', x.gLat.toFixed(3), x.gLon.toFixed(3)].join(','))].join('\n');
  const gpx = () => `<?xml version="1.0"?>\n<gpx version="1.1" creator="ZLink"><trk><trkseg>\n${s.map((x) => `<trkpt lat="${x.lat.toFixed(6)}" lon="${x.lon.toFixed(6)}"><ele>${x.alt.toFixed(1)}</ele><time>${new Date(x.t).toISOString()}</time></trkpt>`).join('\n')}\n</trkseg></trk></gpx>`;
  const copy = async (txt, what) => { try { await navigator.clipboard.writeText(txt); toast(`${what} copied (${s.length.toLocaleString()} rows). The phone app saves it as a file.`); } catch { toast('Copy was blocked here. The phone app saves exports as files.'); } };
  return (
    <div className="screen">
      <div className="hd"><button className="back" onClick={back}>‹ Trips</button><Wordmark /></div>
      <div className="dhd">
        <div>
          <div className="h2">{new Date(t.start).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })} · {new Date(t.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</div>
          <div className="sub mono">2025 NISSAN Z · 6MT · VR30DDTT</div>
        </div>
        <PushRing score={t.score} size={72} />
      </div>
      <div className="chips" role="tablist" aria-label="Route colour">{HM.map((h, k) => <button key={h[0]} role="tab" aria-selected={hm === k} className={hm === k ? 'on' : ''} onClick={() => setHm(k)}>{h[1]}</button>)}</div>
      <TacticalMap trip={t} hm={hm} idx={idx} onPin={seek} />
      <div className="split">
        <div className="glass pad c">
          <div className="gmh"><span className="lbl">G-G</span><span className="lbl">PEAK <b className="mono" style={{ color: RED }}>{t.mx.g.toFixed(2)}g</b></span></div>
          <GMeter gLat={p.gLat} gLon={p.gLon} trail={trail} peak={t.mx.g} size={156} />
          <div className="gread mono">{p.gTot.toFixed(2)}<span>g</span></div>
        </div>
        <div className="glass vit">
          <div className="vrow"><div><span className="lbl">RPM</span><b className="mono big" style={{ color: hot ? RED : Y }}>{Math.round(p.rpm).toLocaleString()}</b><Bar v={p.rpm / 7500} segments /></div><GearBadge gear={p.gear} hot={hot} size="m" /></div>
          <div className="vrow"><div><span className="lbl">SPEED</span><b className="mono big">{Math.round(mph(p.speed))}<small>MPH</small></b></div></div>
          <div className="vgrid">
            <div><span className="lbl">BOOST</span><b className="mono" style={{ color: CY }}>{psi(p.boost).toFixed(1)}<small>PSI</small></b><Bar v={(psi(p.boost) + 15) / 35} color={CY} /></div>
            <div><span className="lbl">THROTTLE</span><b className="mono" style={{ color: EM }}>{Math.round(p.throttle)}%</b><Bar v={p.throttle / 100} color={EM} /></div>
          </div>
          <div className="vtemps mono"><span><i>OIL</i>{F(p.oil).toFixed(0)}°</span><span><i>COOL</i>{F(p.coolant).toFixed(0)}°</span><span><i>CHG AIR</i>{F(p.iat).toFixed(0)}°</span></div>
        </div>
      </div>
      <div className="evt" aria-live="polite">{near ? <span style={{ color: near.c }}>● {near.n}: {near.l}</span> : ' '}</div>
      <TelemetryChart trip={t} idx={idx} onSeek={seek} />
      <div className="transport">
        <button className="tbtn" onClick={() => jump(-1)} aria-label="Previous peak event"><Icon n="prev" fill c={Y} /></button>
        <button className={`tbtn play${playing ? ' on' : ''}`} onClick={() => { if (idx >= s.length - 1) setIdx(0); setPlaying(!playing); }}><Icon n={playing ? 'pause' : 'play'} fill c={playing ? '#000' : Y} />{playing ? 'PAUSE' : 'PLAY'}</button>
        <button className="tbtn" onClick={() => jump(1)} aria-label="Next peak event"><Icon n="next" fill c={Y} /></button>
        <span className="sp" />
        {[0.5, 1, 2, 4].map((r) => <button key={r} className={`rbtn mono${rate === r ? ' on' : ''}`} onClick={() => setRate(r)}>{r}×</button>)}
      </div>
      <div className="sec">TRIP</div>
      <div className="tiles3">
        <Stat icon="route" l="DISTANCE" v={mph(t.dist).toFixed(1)} u="mi" />
        <Stat icon="clock" l="DURATION" v={`${t.mins}m`} u="" />
        <Stat icon="gauge" l="AVG SPEED" v={mph(t.dist / (t.mins / 60)).toFixed(0)} u="mph" />
        <Stat icon="gauge" l="TOP SPEED" v={Math.round(mph(t.mx.speed))} u="mph" c={Y} />
        <Stat icon="climb" l="CLIMB" v={(t.gain * 3.28084).toFixed(0)} u="ft" />
        <Stat icon="pedal" l=">75% THR" v={t.pw.toFixed(0)} u="% time" c={EM} />
        <Stat icon="turbo" l="IN BOOST" v={t.pb.toFixed(0)} u="% time" c={CY} />
        <Stat icon="turbo" l="PEAK BOOST" v={psi(t.mx.boost).toFixed(1)} u="psi" c={CY} />
        <Stat icon="target" l="LATERAL" v={t.mx.lat.toFixed(2)} u="g" c={VIO} />
        <Stat icon="brake" l="BRAKE" v={`−${t.mx.brake.toFixed(2)}`} u="g" c={RED} />
        <Stat icon="gauge" l="MAX RPM" v={Math.round(t.mx.rpm).toLocaleString()} u="" c={Y} />
        <Stat icon="target" l="PEAK G" v={t.mx.g.toFixed(2)} u="g" />
      </div>
      <div className="sec">VR30DDTT THERMAL</div>
      <div className="glass thermal">
        {[['oil', 'MAX OIL', t.mx.oil, 130], ['therm', 'MAX COOLANT', t.mx.coolant, 108], ['air', 'MAX CHG AIR', t.mx.iat, 55]].map(([ic, l, v, lim]) => {
          const c = v > lim ? RED : v > lim * 0.85 ? Y : EM;
          return <div key={l}><div className="tl"><Icon n={ic} s={14} c={c} /><span>{l}</span></div><b className="mono" style={{ color: c }}>{F(v).toFixed(0)}<small>°F</small></b><Bar v={v / (lim * 1.15)} color={c} /></div>;
        })}
      </div>
      <div className="exports">
        <button className="xbtn" onClick={() => copy(csv(), 'CSV')}><Icon n="dl" s={16} />Export CSV</button>
        <button className="xbtn" onClick={() => copy(gpx(), 'GPX')}><Icon n="dl" s={16} />Export GPX</button>
      </div>
    </div>
  );
}
const Stat = ({ icon, l, v, u, c }) => <div className="glass tile"><div className="tl"><Icon n={icon} s={14} c={c || 'rgba(255,255,255,.45)'} /><span>{l}</span></div><div className="tv mono" style={c ? { color: c } : null}>{v}<small>{u}</small></div></div>;

/* ---------------- GARAGE ---------------- */
function Garage() {
  return (
    <div className="screen">
      <div className="hd"><h1 className="h">GARAGE</h1><Wordmark /></div>
      <div className="glass pad">
        <div className="tl"><i className="dotg" /><span>CONNECTED · DEMO ADAPTER</span></div>
        <p className="body">In the phone app this is where you pair an OBDLink MX+ (Bluetooth Classic) or a Bluetooth LE adapter, zero the G-sensor, and set units, theme, auto-record and warning temperatures.</p>
      </div>
      <div className="sec">VEHICLE</div>
      <div className="glass pad">
        <div className="kv"><span>Model</span><b>2025 Nissan Z · RZ34</b></div>
        <div className="kv"><span>Engine</span><b>VR30DDTT 3.0 L twin-turbo V6</b></div>
        <div className="kv"><span>Transmission</span><b>6-speed manual</b></div>
        <div className="kv"><span>Final drive</span><b className="mono">3.538</b></div>
        <div className="kv"><span>Redline</span><b className="mono">6,800 rpm</b></div>
      </div>
      <div className="sec">6MT GEAR RATIOS (FOR GEAR CALCULATION)</div>
      <div className="glass pad ratios">{[3.795, 2.325, 1.625, 1.272, 1.0, 0.795].map((r, i) => <div key={i}><GearBadge gear={i + 1} size="s" /><b className="mono">{r.toFixed(3)}</b></div>)}</div>
      <p className="fine">Ratios from Nissan's published US specifications.</p>
    </div>
  );
}

/* ---------------- APP ---------------- */
function App() {
  const [tab, setTab] = useState('live');
  const [trip, setTrip] = useState(null);
  const [msg, setMsg] = useState('');
  const scr = useRef(null);
  const toast = (m) => { setMsg(m); setTimeout(() => setMsg(''), 3200); };
  const go = (t) => { setTrip(null); setTab(t); scr.current && (scr.current.scrollTop = 0); };
  return (
    <div className="phone">
      <div className="scroll" ref={scr}>
        {trip != null ? <TripDetail ti={trip} back={() => setTrip(null)} toast={toast} /> : tab === 'live' ? <Live /> : tab === 'trips' ? <Trips open={(i) => { setTrip(i); scr.current.scrollTop = 0; }} /> : <Garage />}
      </div>
      {msg && <div className="toast" role="status">{msg}</div>}
      <nav className="tabs">
        {[['live', 'Live'], ['trips', 'Trips'], ['garage', 'Garage']].map(([k, l]) => {
          const on = tab === k;
          return <button key={k} className={on ? 'on' : ''} onClick={() => go(k)} aria-current={on ? 'page' : undefined}><Icon n={k === 'garage' ? 'car' : k} s={24} c={on ? Y : 'rgba(255,255,255,.4)'} />{l}</button>;
        })}
      </nav>
    </div>
  );
}
createRoot(document.getElementById('app')).render(<App />);
