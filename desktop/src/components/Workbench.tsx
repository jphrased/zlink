/**
 * Stacked synced traces on one canvas, one shared cursor (Z-yellow).
 *
 * Honest drawing rules:
 *  - fast channels ('every' sample: IMU G) are lines through every sample;
 *  - polled channels are drawn as STEPS from each real reading to the next (the value the phone held), with a
 *    dot on every reading once zoomed in far enough to see the true capture rate. No interpolation;
 *  - a channel that stops answering for longer than 3 reading intervals is cut (blank), not bridged;
 *  - recording gaps (no samples for > 1 s) are hatched and labelled; OBD-link drops say so.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Trip } from '../analysis';
import { idxAt } from '../analysis';
import { convKm, distUnit, type Units } from '../units';
import { B_STYLE, CURSOR, type Lane, type XMode } from '../channels';

export type View = { x0: number; x1: number };
export type RpmRange = { a: number; b: number } | null; // sample index range used when X = RPM

type Props = {
  trips: Trip[]; // [A] or [A, B]
  lanes: Lane[];
  xMode: XMode;
  view: View;
  setView: (v: View) => void;
  fullView: View;
  rpmRanges: RpmRange[]; // per trip (X = RPM only)
  cursor: number | null; // sample index in trip A
  setCursor: (i: number | null) => void;
  /** Replay: click / drag seeks (no hover cursor); Shift + drag pans. Default: hover moves the cursor, drag pans. */
  scrub?: boolean;
  /** units of the distance axis (the lanes come already converted) */
  units?: Units;
};

export const LEFT = 150, RIGHT = 14;
const TOP = 6, AXIS = 26, GAP = 6;
const INK = '#e8ecf1', INK2 = '#8a94a3', GRID = 'rgba(255,255,255,0.06)', SURF = '#0d1117';

function xOf(tr: Trip, i: number, mode: XMode) { return mode === 'time' ? tr.sec[i] : mode === 'distance' ? tr.km[i] : tr.s[i].rpm; }
function col(tr: Trip, key: string): (number | null)[] | undefined { return tr.b.columns[key]; }

/** Nearest index of x in a monotone array. */
function searchMono(arr: number[], x: number) {
  let lo = 0, hi = arr.length - 1;
  if (hi < 0) return 0;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m; else hi = m; }
  return Math.abs(arr[hi] - x) < Math.abs(arr[lo] - x) ? hi : lo;
}

function fmt(v: number | null | undefined, d = 0) { return v == null || !Number.isFinite(v) ? '—' : v.toFixed(d); }

/** Drops a lane's channels no loaded trip recorded, unless that would empty the lane (it then says "not in trip"). */
const recordedLanes = (lanes: Lane[], trips: Trip[]) => lanes.map((ln) => {
  const keys = ln.keys.filter((k) => trips.some((t) => t.b.columns[k.col]?.some((v) => v != null)));
  return keys.length && keys.length < ln.keys.length ? { ...ln, keys } : ln;
});

export function Workbench(props: Props) {
  const lanes = useMemo(() => recordedLanes(props.lanes, props.trips), [props.lanes, props.trips]);
  const p = { ...props, lanes };
  const ref = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 900, h: 600 });
  const drag = useRef<{ x: number; v: View } | null>(null);
  const scrubbing = useRef(false);

  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth, h = el.clientHeight;
      setSize((old) => old.w === w && old.h === h ? old : { w, h });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const A = p.trips[0];
  const laneH = Math.max(40, (size.h - TOP - AXIS - GAP * (p.lanes.length - 1)) / Math.max(1, p.lanes.length));
  const plotW = Math.max(50, size.w - LEFT - RIGHT);
  const px = (x: number) => LEFT + ((x - p.view.x0) / (p.view.x1 - p.view.x0)) * plotW;
  const unpx = (X: number) => p.view.x0 + ((X - LEFT) / plotW) * (p.view.x1 - p.view.x0);

  // index range per trip that is visible (or the RPM range)
  const ranges = useMemo(() => p.trips.map((tr, k) => {
    if (p.xMode === 'rpm') { const r = p.rpmRanges[k]; return r ?? { a: 0, b: tr.s.length - 1 }; }
    const arr = p.xMode === 'time' ? tr.sec : tr.km;
    const a = Math.max(0, searchMono(arr, p.view.x0) - 1), b = Math.min(arr.length - 1, searchMono(arr, p.view.x1) + 1);
    return { a, b };
  }), [p.trips, p.xMode, p.view.x0, p.view.x1, p.rpmRanges]);

  // y ranges from the visible data (fixed for bounded channels)
  const yr = useMemo(() => p.lanes.map((ln) => {
    if (ln.fixed) return ln.fixed;
    let lo = Infinity, hi = -Infinity;
    p.trips.forEach((tr, k) => {
      const { a, b } = ranges[k];
      for (const key of ln.keys) { const c = col(tr, key.col); if (!c) continue; for (let i = a; i <= b; i++) { const v = c[i]; if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; } } }
    });
    if (!Number.isFinite(lo)) return [0, 1] as [number, number];
    const pad = (hi - lo) * 0.08 || Math.max(1, Math.abs(hi) * 0.05);
    return [lo - pad, hi + pad] as [number, number];
  }), [p.lanes, p.trips, ranges]);

  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = size.w * dpr; cv.height = size.h * dpr;
    cv.style.width = `${size.w}px`; cv.style.height = `${size.h}px`;
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    g.font = '11px "JetBrains Mono", monospace';
    const laneTop = (k: number) => TOP + k * (laneH + GAP);

    // hatch pattern for gaps
    const hp = document.createElement('canvas'); hp.width = hp.height = 8;
    const hg = hp.getContext('2d')!; hg.strokeStyle = 'rgba(255,255,255,0.13)'; hg.lineWidth = 1; hg.beginPath(); hg.moveTo(0, 8); hg.lineTo(8, 0); hg.stroke();
    const hatch = g.createPattern(hp, 'repeat')!;

    p.lanes.forEach((ln, li) => {
      const y0 = laneTop(li), [lo, hi] = yr[li];
      const py = (v: number) => y0 + laneH - 4 - ((v - lo) / (hi - lo)) * (laneH - 8);
      g.fillStyle = SURF; g.fillRect(LEFT, y0, plotW, laneH);
      // grid: 3 lines
      g.strokeStyle = GRID; g.lineWidth = 1;
      for (let q = 0; q <= 2; q++) { const yy = Math.round(y0 + 4 + (q * (laneH - 8)) / 2) + 0.5; g.beginPath(); g.moveTo(LEFT, yy); g.lineTo(LEFT + plotW, yy); g.stroke(); }
      g.fillStyle = INK2; g.textAlign = 'right';
      g.fillText(`${fmt(hi, ln.digits ?? 0)} ${ln.unit}`.trim(), LEFT + plotW - 4, y0 + 13);
      g.fillText(`${fmt(lo, ln.digits ?? 0)} ${ln.unit}`.trim(), LEFT + plotW - 4, y0 + laneH - 6);

      g.save(); g.beginPath(); g.rect(LEFT, y0, plotW, laneH); g.clip();
      // gaps (time/distance only), from trip A
      if (p.xMode !== 'rpm') for (const gp of A.gaps) {
        const xa = px(xOf(A, gp.i - 1, p.xMode)), xb = Math.max(xa + 6, px(xOf(A, gp.i, p.xMode)));
        if (xb < LEFT || xa > LEFT + plotW) continue;
        g.fillStyle = hatch; g.fillRect(xa, y0, xb - xa, laneH);
        if (li === 0 && xb - xa > 60) { g.fillStyle = INK2; g.textAlign = 'left'; g.fillText(`${gp.explained ? 'OBD link dropped' : 'no data'} · ${((gp.toT - gp.fromT) / 1000).toFixed(1)} s`, xa + 4, y0 + 13); }
      }
      p.trips.forEach((tr, k) => {
        const { a, b } = ranges[k];
        for (const key of ln.keys) {
          const c = col(tr, key.col); if (!c) continue;
          const info = tr.b.channels.find((x) => x.key === key.col);
          const every = !info || info.readings === 'every' || p.xMode === 'rpm';
          const fb = tr.fresh[key.col];
          const staleMs = info?.hz ? Math.max(1500, 3000 / info.hz) : 1500;
          g.strokeStyle = k === 0 ? key.color : B_STYLE;
          g.setLineDash(k === 0 ? [] : [6, 4]);
          g.lineWidth = 2; g.lineJoin = 'round';
          g.beginPath();
          let open = false;
          if (every) {
            let prevRpm = -1;
            for (let i = a; i <= b; i++) {
              const v = c[i];
              const brk = v == null || (i > a && tr.s[i].t - tr.s[i - 1].t > 1000) || (p.xMode === 'rpm' && tr.s[i].rpm < prevRpm - 100);
              prevRpm = tr.s[i].rpm;
              if (v == null) { open = false; continue; }
              const X = px(xOf(tr, i, p.xMode)), Y = py(v);
              if (!open || brk) { g.moveTo(X, Y); open = true; } else g.lineTo(X, Y);
            }
          } else {
            let last = -1; // last fresh reading index
            const dots: [number, number][] = [];
            const holdEnd = (from: number, upto: number) => {
              // hold the last reading forward until `upto`, but not past a recording gap or the stale limit
              let j = from;
              while (j + 1 <= upto && tr.s[j + 1].t - tr.s[j].t <= 1000 && tr.s[j + 1].t - tr.s[from].t <= staleMs) j++;
              return j;
            };
            for (let i = a; i <= b; i++) {
              const isFresh = fb ? fb[i] : c[i] != null && (i === 0 || c[i] !== c[i - 1]);
              if (!isFresh || c[i] == null) continue;
              const Y = py(c[i] as number), X = px(xOf(tr, i, p.xMode));
              if (last >= 0) {
                const end = holdEnd(last, i);
                const Yl = py(c[last] as number);
                if (end >= i - 1 && tr.s[i].t - tr.s[i - 1].t <= 1000) { g.lineTo(X, Yl); g.lineTo(X, Y); }
                else { g.lineTo(px(xOf(tr, end, p.xMode)), Yl); g.moveTo(X, Y); }
              } else {
                // first reading in view: start from the reading before the window, if any
                let pi = i - 1; while (pi >= 0 && !(fb ? fb[pi] : false)) pi--;
                if (pi >= 0 && c[pi] != null && holdEnd(pi, i) >= i - 1) { g.moveTo(px(xOf(tr, a, p.xMode)), py(c[pi] as number)); g.lineTo(X, py(c[pi] as number)); g.lineTo(X, Y); }
                else g.moveTo(X, Y);
              }
              dots.push([X, Y]);
              last = i;
            }
            if (last >= 0) { const end = holdEnd(last, b); g.lineTo(px(xOf(tr, end, p.xMode)), py(c[last] as number)); }
            g.stroke();
            // show the real readings once they are at least 7 px apart
            if (dots.length > 1 && (dots[dots.length - 1][0] - dots[0][0]) / dots.length > 7) {
              g.setLineDash([]); g.fillStyle = k === 0 ? key.color : B_STYLE;
              for (const [X, Y] of dots) { g.beginPath(); g.arc(X, Y, 2.5, 0, Math.PI * 2); g.fill(); }
            }
            continue;
          }
          g.stroke();
        }
      });
      g.setLineDash([]);
      g.restore();

      // lane label + per-channel Hz + value at the cursor
      g.textAlign = 'left';
      g.fillStyle = INK; g.font = '600 12px "Chakra Petch", sans-serif';
      g.fillText(ln.label.toUpperCase(), 8, y0 + 15);
      g.font = '11px "JetBrains Mono", monospace';
      ln.keys.forEach((key, ki) => {
        const yy = y0 + 31 + ki * 30;
        if (yy > y0 + laneH - 2) return;
        g.fillStyle = key.color; g.fillRect(8, yy - 8, 10, 3);
        const info = A.b.channels.find((x) => x.key === key.col);
        g.fillStyle = INK2;
        g.fillText(`${ln.keys.length > 1 ? key.label + ' ' : ''}${info?.hz != null ? info.hz + ' Hz' : info ? '' : 'not in trip'}`, 22, yy - 4);

      });
    });

    // x axis
    const yAx = TOP + p.lanes.length * (laneH + GAP) - GAP + 16;
    g.fillStyle = INK2; g.textAlign = 'center';
    // the distance axis has round miles or kilometres; positions stay in km
    const units = p.units ?? 'metric', per = p.xMode === 'distance' ? convKm(units, 1) : 1;
    const from = p.view.x0 * per, to = p.view.x1 * per;
    const step = niceStep((to - from) / 8);
    for (let x = Math.ceil(from / step) * step; x <= to; x += step) {
      const X = px(x / per);
      g.fillText(p.xMode === 'time' ? mmss(x) : p.xMode === 'distance' ? `${x.toFixed(step < 0.1 ? 2 : 1)} ${distUnit(units)}` : `${Math.round(x)}`, X, yAx);
    }
    g.textAlign = 'left'; g.fillText(p.xMode === 'time' ? 'time' : p.xMode === 'distance' ? 'distance' : 'rpm', 8, yAx);

  }, [p.trips, p.lanes, p.xMode, p.view.x0, p.view.x1, size, laneH, plotW, ranges, yr, A, p.units]);

  // Cursor/readouts are the only moving part during a fixed-window replay.
  // Keep them on a transparent layer; never redraw thousands of recorded points for a playhead tick.
  useEffect(() => {
    const cv = overlay.current; if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(size.w * dpr), h = Math.round(size.h * dpr);
    if (cv.width !== w) cv.width = w;
    if (cv.height !== h) cv.height = h;
    cv.style.width = `${size.w}px`; cv.style.height = `${size.h}px`;
    const g = cv.getContext('2d'); if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    const i = p.cursor;
    if (i == null || i < 0 || i >= A.s.length) return;
    p.lanes.forEach((ln, li) => {
      const y0 = TOP + li * (laneH + GAP);
      ln.keys.forEach((key, ki) => {
        const yy = y0 + 31 + ki * 30;
        if (yy > y0 + laneH - 2 || !A.b.columns[key.col]) return;
        const info = A.b.channels.find((x) => x.key === key.col);
        const v = A.b.columns[key.col][i];
        let age = 0;
        const fb = A.fresh[key.col];
        if (fb && info?.readings !== 'every') {
          let j = i;
          while (j > 0 && !fb[j]) j--;
          age = (A.s[i].t - A.s[j].t) / 1000;
        }
        g.textAlign = 'left'; g.fillStyle = INK; g.font = '600 13px "JetBrains Mono", monospace';
        g.fillText(`${fmt(v, ln.integer ? 0 : ln.digits ?? 1)} ${ln.unit}`, 22, yy + 11);
        g.font = '11px "JetBrains Mono", monospace';
        if (age > 0.25) { g.fillStyle = INK2; g.fillText(`held ${age.toFixed(1)} s`, 92, yy + 11); }
      });
    });
    const X = px(xOf(A, i, p.xMode));
    if (X >= LEFT && X <= LEFT + plotW) {
      const yAx = TOP + p.lanes.length * (laneH + GAP) - GAP + 16;
      g.strokeStyle = CURSOR; g.lineWidth = 1.5; g.beginPath();
      g.moveTo(Math.round(X) + 0.5, TOP); g.lineTo(Math.round(X) + 0.5, yAx - 12); g.stroke();
    }
  }, [p.cursor, p.lanes, p.xMode, p.view.x0, p.view.x1, size, laneH, plotW, A]);

  const pick = (X: number) => {
    const x = unpx(X);
    if (p.xMode === 'time') return idxAt(A, A.t0 + x * 1000);
    if (p.xMode === 'distance') return searchMono(A.km, x);
    const r = ranges[0];
    let best = r.a, bd = Infinity;
    for (let i = r.a; i <= r.b; i++) { const d = Math.abs(A.s[i].rpm - x); if (d < bd) { bd = d; best = i; } }
    return best;
  };

  return (
    <div ref={wrap} className="workbench"
      onMouseMove={(e) => {
        const X = e.nativeEvent.offsetX;
        if (drag.current) {
          const dx = ((X - drag.current.x) / plotW) * (drag.current.v.x1 - drag.current.v.x0);
          p.setView(clamp({ x0: drag.current.v.x0 - dx, x1: drag.current.v.x1 - dx }, p.fullView));
          return;
        }
        if (X >= LEFT && (!p.scrub || scrubbing.current)) p.setCursor(pick(X));
      }}
      onMouseDown={(e) => {
        const X = e.nativeEvent.offsetX;
        if (X < LEFT) return;
        if (p.scrub && !e.shiftKey) { scrubbing.current = true; p.setCursor(pick(X)); return; }
        if (p.xMode !== 'rpm') drag.current = { x: X, v: p.view };
      }}
      onMouseUp={() => { drag.current = null; scrubbing.current = false; }}
      onMouseLeave={() => { drag.current = null; scrubbing.current = false; }}
      onDoubleClick={() => p.setView(p.fullView)}
      onWheel={(e) => {
        if (p.xMode === 'rpm') return;
        const X = e.nativeEvent.offsetX; if (X < LEFT) return;
        const at = unpx(X), f = e.deltaY > 0 ? 1.25 : 0.8;
        const v = { x0: at - (at - p.view.x0) * f, x1: at + (p.view.x1 - at) * f };
        p.setView(clamp(v, p.fullView));
      }}>
      <canvas ref={ref} aria-hidden="true" data-testid="replay-trace-layer" />
      <canvas ref={overlay} aria-hidden="true" data-testid="replay-cursor-layer" style={{ pointerEvents: 'none' }} />
    </div>
  );
}

function clamp(v: View, full: View): View {
  const minSpan = (full.x1 - full.x0) / 4000;
  let span = Math.max(minSpan, Math.min(full.x1 - full.x0, v.x1 - v.x0));
  let x0 = Math.max(full.x0, Math.min(v.x0, full.x1 - span));
  return { x0, x1: x0 + span };
}
function niceStep(raw: number) { const p10 = Math.pow(10, Math.floor(Math.log10(raw))); const m = raw / p10; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p10; }
export function mmss(s: number) { const m = Math.floor(s / 60), r = s - m * 60; return `${m}:${r < 10 ? '0' : ''}${r.toFixed(r % 1 ? 1 : 0)}`; }
