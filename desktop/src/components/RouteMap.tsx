/**
 * Offline route map (no tiles, no network): the GPS track coloured by push intensity on a single-hue
 * ramp, the visible window drawn bold, the shared cursor as a Z-yellow dot. GPS only exists when the phone
 * opted in to precise GPS for sync; otherwise this says so instead of drawing anything.
 */
import { useEffect, useRef, useState } from 'react';
import type { Trip } from '../analysis';
import { CURSOR } from '../channels';

const ramp = (u: number) => { // cyan ramp, dim → bright
  const a = [28, 52, 64], b = [95, 211, 255];
  const k = Math.max(0, Math.min(1, u));
  return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * k)).join(',')})`;
};

export function RouteMap({ tr, range, cursor, onPick }: { tr: Trip; range: { a: number; b: number }; cursor: number | null; onPick: (i: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [sz, setSz] = useState({ w: 300, h: 200 });
  useEffect(() => { const el = wrap.current; if (!el) return; const ro = new ResizeObserver(() => setSz({ w: el.clientWidth, h: el.clientHeight })); ro.observe(el); return () => ro.disconnect(); }, []);
  const lat = tr.b.columns.lat, lon = tr.b.columns.lon;
  const has = !!lat && !!lon && lat.some((v) => v != null);

  const proj = (() => {
    if (!has) return null;
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    for (let i = 0; i < tr.b.n; i++) { const y = lat![i], x = lon![i]; if (y == null || x == null) continue; a = Math.min(a, y); b = Math.max(b, y); c = Math.min(c, x); d = Math.max(d, x); }
    const k = Math.cos(((a + b) / 2) * Math.PI / 180);
    const wDeg = (d - c) * k || 1e-4, hDeg = b - a || 1e-4;
    const s = Math.min((sz.w - 24) / wDeg, (sz.h - 24) / hDeg);
    const ox = (sz.w - wDeg * s) / 2, oy = (sz.h - hDeg * s) / 2;
    return (y: number, x: number) => [ox + (x - c) * k * s, sz.h - oy - (y - a) * s] as const;
  })();

  useEffect(() => {
    const cv = ref.current; if (!cv || !proj) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = sz.w * dpr; cv.height = sz.h * dpr; cv.style.width = `${sz.w}px`; cv.style.height = `${sz.h}px`;
    const g = cv.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, sz.w, sz.h);
    g.lineCap = 'round';
    const inten = tr.b.columns.intensity;
    const seg = (i0: number, i1: number, width: number, alpha: number) => {
      g.globalAlpha = alpha; g.lineWidth = width;
      for (let i = Math.max(1, i0); i <= i1; i += 1) {
        const y0 = lat![i - 1], x0 = lon![i - 1], y1 = lat![i], x1 = lon![i];
        if (y0 == null || x0 == null || y1 == null || x1 == null || tr.s[i].t - tr.s[i - 1].t > 1000) continue;
        const [ax, ay] = proj(y0, x0), [bx, by] = proj(y1, x1);
        g.strokeStyle = ramp((inten?.[i] as number) ?? 0);
        g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
      }
    };
    seg(1, tr.b.n - 1, 2, 0.35);
    seg(range.a, range.b, 4, 1);
    g.globalAlpha = 1;
    if (cursor != null && lat![cursor] != null && lon![cursor] != null) {
      const [x, y] = proj(lat![cursor] as number, lon![cursor] as number);
      g.fillStyle = CURSOR; g.strokeStyle = '#07090C'; g.lineWidth = 3;
      g.beginPath(); g.arc(x, y, 6, 0, Math.PI * 2); g.stroke(); g.fill();
    }
  }, [tr, sz, range.a, range.b, cursor, proj]);

  if (!has) return <div className="map empty" ref={wrap}><p>No GPS in this trip.</p><p className="muted">Precise GPS is opt-in on the phone (Garage → Connections → Google Drive → Precise GPS route).</p></div>;
  return (
    <div className="map" ref={wrap}
      onClick={(e) => {
        if (!proj) return;
        const mx = e.nativeEvent.offsetX, my = e.nativeEvent.offsetY;
        let best = -1, bd = 400;
        for (let i = 0; i < tr.b.n; i += 2) { const y = lat![i], x = lon![i]; if (y == null || x == null) continue; const [px, py] = proj(y, x); const d = (px - mx) ** 2 + (py - my) ** 2; if (d < bd) { bd = d; best = i; } }
        if (best >= 0) onPick(best);
      }}>
      <canvas ref={ref} />
      <div className="mapkey"><span>push</span><i className="ramp" /><span>low → high</span></div>
    </div>
  );
}
