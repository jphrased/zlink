/**
 * Studio's RZ34 stage: the same schematic wireframe as the phone cockpit (telemetry-core cockpit/rz34Mesh),
 * drawn as static SVG paths. The mesh is projected once per size; at playback time only colours and
 * opacities change (shift → drivetrain, boost → intake, rolling → wheels). It needs no GPS, so a trip
 * without a route still gets a stage. If the mesh can't be built, a plain label stands in.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { rz34Paths, type MeshPaths } from '@core/cockpit/rz34Mesh';

export type StageFx = { drive: boolean; intake: number; wheels: boolean; engine: boolean };
const LAMP = '#FF2A3D';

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
  const g = '#D8DBE0', dim = '#9AA0A8';
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={m.grid2} stroke="#fff" strokeOpacity={0.035} />
      <path d={m.grid1} stroke="#fff" strokeOpacity={0.06} />
      <path d={m.grid0} stroke="#fff" strokeOpacity={0.09} />
      <path d={m.fill0} fill="#0A0B0C" fillOpacity={0.85} stroke="none" />
      <path d={m.fill1} fill="#1A1D21" fillOpacity={0.85} stroke="none" />
      <path d={m.fill2} fill="#2A2E34" fillOpacity={0.85} stroke="none" />
      <path d={m.far} stroke={dim} strokeOpacity={0.16} />
      <path d={m.engine} stroke={fx.engine ? accent : dim} strokeOpacity={fx.engine ? 0.9 : 0.25} />
      <path d={m.intake} stroke={accent} strokeOpacity={0.12 + 0.88 * Math.max(0, Math.min(1, fx.intake))} strokeWidth={1.4} />
      <path d={m.drive} stroke={fx.drive ? accent : dim} strokeOpacity={fx.drive ? 1 : 0.3} strokeWidth={fx.drive ? 1.8 : 1} />
      <path d={m.near} stroke={g} strokeOpacity={0.55} />
      <path d={m.arch} stroke={g} strokeOpacity={0.7} />
      <path d={m.wheel} stroke={fx.wheels ? accent : g} strokeOpacity={fx.wheels ? 1 : 0.8} />
      <path d={m.dlo} stroke={accent} strokeWidth={1.5} />
      <path d={m.lampfill} fill={LAMP} fillOpacity={0.55} stroke="none" />
      <path d={m.light} stroke={LAMP} strokeWidth={1.2} />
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
  const m = useMemo(() => (staticOnly || size.w < 60 || size.h < 60 ? null : meshFor(size.w, size.h)), [size.w, size.h, staticOnly]);
  return (
    <div className="stage" ref={host}>
      {m ? (
        <svg width={size.w} height={size.h} style={{ opacity: dim ? 0.55 : 1, display: 'block' }} aria-label="RZ34 wireframe">
          <Paths m={m} fx={fx} accent={accent} />
        </svg>
      ) : size.w > 0 && (
        <div className="stage-fallback">
          <b>RZ34</b>
          <span className="muted small">{staticOnly ? 'Static stage' : 'Wireframe unavailable'} · readouts unaffected</span>
        </div>
      )}
      {children}
    </div>
  );
}
