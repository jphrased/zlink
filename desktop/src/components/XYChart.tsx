/**
 * Small canvas line/dot chart with one y axis, a legend, end labels and a crosshair tooltip.
 * Used by Setup A/B, the dyno and the Mode 22 Lab. Breaks the line where a point is null.
 */
import { useEffect, useRef, useState } from 'react';
import { CURSOR } from '../channels';

export type XYSeries = { label: string; color: string; dash?: number[]; dots?: boolean; points: [number, number | null][] };
type Props = { series: XYSeries[]; xLabel: string; yLabel: string; height?: number; xFmt?: (x: number) => string; yFmt?: (y: number) => string; zeroLine?: boolean; note?: string };

const INK = '#e8ecf1', INK2 = '#8a94a3', GRID = 'rgba(255,255,255,0.07)';
const L = 52, R = 16, T = 12, B = 30;

export function XYChart({ series, xLabel, yLabel, height = 240, xFmt = (x) => String(Math.round(x)), yFmt = (y) => String(Math.round(y * 10) / 10), zeroLine, note }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hx, setHx] = useState<number | null>(null);
  useEffect(() => { const el = wrap.current; if (!el) return; const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el); return () => ro.disconnect(); }, []);

  const all = series.flatMap((s) => s.points.filter((p) => p[1] != null)) as [number, number][];
  let x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0]));
  let y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1]));
  if (zeroLine) { y0 = Math.min(y0, 0); y1 = Math.max(y1, 0); }
  if (!all.length) { x0 = 0; x1 = 1; y0 = 0; y1 = 1; }
  if (x1 === x0) x1 = x0 + 1;
  const pad = (y1 - y0) * 0.08 || 1; y0 -= pad; y1 += pad;
  const ys = nice(y0, y1, 4), xs = nice(x0, x1, 6);
  y0 = Math.min(y0, ys[0]); y1 = Math.max(y1, ys[ys.length - 1]);
  const pw = w - L - R, ph = height - T - B;
  const X = (x: number) => L + ((x - x0) / (x1 - x0)) * pw;
  const Y = (y: number) => T + ph - ((y - y0) / (y1 - y0)) * ph;

  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = w * dpr; cv.height = height * dpr; cv.style.width = `${w}px`; cv.style.height = `${height}px`;
    const g = cv.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, height);
    g.font = '11px "JetBrains Mono", monospace';
    // grid + y ticks
    for (const v of ys) {
      const yy = Math.round(Y(v)) + 0.5;
      g.strokeStyle = GRID; g.beginPath(); g.moveTo(L, yy); g.lineTo(L + pw, yy); g.stroke();
      g.fillStyle = INK2; g.textAlign = 'right'; g.fillText(yFmt(v), L - 6, yy + 4);
    }
    if (zeroLine && y0 < 0 && y1 > 0) { g.strokeStyle = 'rgba(255,255,255,0.25)'; g.beginPath(); g.moveTo(L, Y(0)); g.lineTo(L + pw, Y(0)); g.stroke(); }
    g.textAlign = 'center';
    for (const v of xs) { if (v < x0 || v > x1) continue; g.fillStyle = INK2; g.fillText(xFmt(v), X(v), height - 12); }
    g.textAlign = 'left'; g.fillText(yLabel, L + 4, T + 10);
    g.textAlign = 'right'; g.fillText(xLabel, L + pw, height - 1);
    for (const s of series) {
      g.strokeStyle = s.color; g.fillStyle = s.color; g.lineWidth = 2; g.setLineDash(s.dash ?? []); g.lineJoin = 'round';
      if (!s.dots) {
        g.beginPath(); let open = false;
        for (const [x, y] of s.points) { if (y == null) { open = false; continue; } if (!open) { g.moveTo(X(x), Y(y)); open = true; } else g.lineTo(X(x), Y(y)); }
        g.stroke();
      } else {
        for (const [x, y] of s.points) if (y != null) { g.beginPath(); g.arc(X(x), Y(y), 4, 0, Math.PI * 2); g.fill(); g.strokeStyle = '#0d1117'; g.lineWidth = 2; g.stroke(); }
      }
    }
    g.setLineDash([]);
    if (hx != null) {
      g.strokeStyle = CURSOR; g.lineWidth = 1; g.beginPath(); g.moveTo(X(hx) + 0.5, T); g.lineTo(X(hx) + 0.5, T + ph); g.stroke();
    }
  }, [series, w, height, hx, x0, x1, y0, y1]);

  const near = (s: XYSeries) => {
    if (hx == null) return null;
    let best: [number, number | null] | null = null, bd = Infinity;
    for (const p of s.points) { const d = Math.abs(p[0] - hx); if (d < bd && p[1] != null) { bd = d; best = p; } }
    return best && Math.abs(X(best[0]) - X(hx)) < 30 ? best : null;
  };
  return (
    <div className="xy" ref={wrap}>
      <div className="legend">
        {series.map((s) => <span key={s.label}><i style={{ background: s.dash ? 'transparent' : s.color, borderTop: s.dash ? `2px dashed ${s.color}` : undefined }} />{s.label}</span>)}
        {note && <span className="muted">{note}</span>}
      </div>
      <div style={{ position: 'relative' }}
        onMouseMove={(e) => { const px = e.nativeEvent.offsetX; setHx(px < L || px > L + pw ? null : x0 + ((px - L) / pw) * (x1 - x0)); }}
        onMouseLeave={() => setHx(null)}>
        <canvas ref={ref} />
        {hx != null && (
          <div className="tip" style={{ left: Math.min(X(hx) + 10, w - 190), top: 8 }}>
            <b>{xLabel} {xFmt(hx)}</b>
            {series.map((s) => { const n = near(s); return n ? <div key={s.label}><i style={{ background: s.color }} />{s.label}: {yFmt(n[1] as number)}</div> : null; })}
          </div>
        )}
      </div>
    </div>
  );
}

/** Round tick values covering [a, b]. */
function nice(a: number, b: number, n: number): number[] {
  const raw = (b - a) / n || 1, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p;
  const st = (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
  const out: number[] = [];
  for (let v = Math.floor(a / st) * st; v <= b + st * 0.5; v += st) out.push(Math.round(v / st) * st);
  return out;
}
