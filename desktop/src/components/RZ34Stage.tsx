/**
 * Studio's RZ34 stage: the same sculpted car as the phone cockpit (telemetry-core cockpit/rz34Mesh), painted
 * in STAGE_ORDER with stageStyle(). Projected once per size; at playback time only accent colours change
 * (verified shift → drivetrain, measured boost → intake, vehicle speed → rims). It needs no GPS, so a trip
 * without a route still gets a stage. Static keeps the silhouette with accents at rest.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { rz34Paths, STAGE_ORDER, stageStyle, type MeshPaths, type StageFx } from '@core/cockpit/rz34Mesh';

export type { StageFx };

const meshCache = new Map<string, MeshPaths | null>();
function meshFor(w: number, h: number): MeshPaths | null {
  const key = `${Math.round(w)}x${Math.round(h)}`;
  if (!meshCache.has(key)) {
    try { meshCache.set(key, rz34Paths(Math.round(w), Math.round(h), { fill: 0.86 })); } catch { meshCache.set(key, null); }
    if (meshCache.size > 8) meshCache.delete(meshCache.keys().next().value as string);
  }
  return meshCache.get(key) ?? null;
}

const Paths = memo(function Paths({ m, fx, accent }: { m: MeshPaths; fx: StageFx; accent: string }) {
  const st = stageStyle(fx, accent);
  return (
    <g strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <radialGradient id="zlShadow"><stop offset="0" stopColor="#000" stopOpacity={0.75} /><stop offset="1" stopColor="#000" stopOpacity={0} /></radialGradient>
        <filter id="zlGlow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.5" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
      </defs>
      {STAGE_ORDER.map((k) => {
        const p = st[k]; if (!p || !m[k]) return null;
        return <path key={k} d={m[k]} fill={p.gradient ? 'url(#zlShadow)' : p.fill ?? 'none'} fillOpacity={p.fillOpacity ?? 1} stroke={p.stroke ?? 'none'} strokeOpacity={p.strokeOpacity ?? 1} strokeWidth={p.strokeWidth ?? 1} filter={p.glow ? 'url(#zlGlow)' : undefined} />;
      })}
    </g>
  );
});

export function RZ34Stage({ fx, accent, dim, staticOnly, children }: { fx: StageFx; accent: string; dim?: boolean; staticOnly?: boolean; children?: React.ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = host.current; if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const m = useMemo(() => (size.w < 60 || size.h < 60 ? null : meshFor(size.w, size.h)), [size.w, size.h]);
  const rest = { drive: false, intake: 0, wheels: false, engine: false };
  return (
    <div className="stage" ref={host}>
      {m ? (
        <svg width={size.w} height={size.h} style={{ opacity: dim ? 0.55 : 1, display: 'block' }} aria-label="RZ34 wireframe">
          <Paths m={m} fx={staticOnly ? rest : fx} accent={accent} />
        </svg>
      ) : size.w > 0 && (
        <div className="stage-fallback">
          <b>RZ34</b>
          <span className="muted small">Stage unavailable · readouts unaffected</span>
        </div>
      )}
      {children}
    </div>
  );
}
