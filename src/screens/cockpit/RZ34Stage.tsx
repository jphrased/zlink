/**
 * Centre stage: the RZ34 from behind its near-side rear corner (stable camera, never moves during a drive).
 *
 *  - shaded (default): telemetry-core cockpit/rz34Art — graphite body with soft rim light, a few crisp
 *    contours, slim taillights and a faint floor grid. Geometry is fixed; at runtime only the x-ray
 *    highlight opacities change (detected shift → drivetrain, measured boost → intake, Thermals → engine).
 *  - wireframe: the sculpted mesh (cockpit/rz34Mesh) used by the earlier stage and ZLink Studio.
 *  - `staticOnly`: same car with every highlight at rest.
 * If the art can't be built, a plain styled silhouette label stands in and every readout keeps working.
 */
import React, { memo, useMemo } from 'react';
import { Text, View } from 'react-native';
import Svg, { Defs, G, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { MeshPaths, rz34Paths, STAGE_ORDER, stageStyle, type StageFx } from '../../cockpit/rz34Mesh';
import { ART_ORDER, artFit, artStyle, rz34Art } from '../../cockpit/rz34Art';
import { K } from '../../cockpit/accent';
import { F } from '../../ui/theme';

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
function artOrNull() { try { return rz34Art(); } catch { return null; } }

function Fallback({ width, height }: { width: number; height: number }) {
  return (
    <View style={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: K.faint, fontFamily: F.head, letterSpacing: 4, fontSize: 18 }}>RZ34</Text>
      <Text style={{ color: K.faint, fontFamily: F.label, fontSize: 10, marginTop: 4 }}>Stage unavailable · readouts unaffected</Text>
    </View>
  );
}

export const RZ34Stage = memo(function RZ34Stage({ width, height, accent, fx, dim, staticOnly, view = 'shaded', fill = 0.9 }: { width: number; height: number; accent: string; fx: StageFx; dim?: boolean; staticOnly?: boolean; view?: 'shaded' | 'wireframe'; fill?: number }) {
  const art = useMemo(artOrNull, []);
  if (view === 'wireframe') return <MeshStage width={width} height={height} accent={accent} fx={fx} dim={dim} staticOnly={staticOnly} />;
  if (!art || width < 40 || height < 40) return <Fallback width={width} height={height} />;
  const fit = artFit(width, height, fill);
  const st = artStyle(staticOnly ? { drive: false, intake: 0, engine: false } : { drive: fx.drive, intake: fx.intake, engine: fx.engine }, accent);
  return (
    <Svg width={width} height={height} style={{ opacity: dim ? 0.8 : 1 }}>
      <Defs>
        <RadialGradient id="zlShadow" cx="50%" cy="50%" r="50%"><Stop offset="0" stopColor="#000" stopOpacity={1} /><Stop offset="1" stopColor="#000" stopOpacity={0} /></RadialGradient>
        <LinearGradient id="zlSide" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#4A505A" /><Stop offset="0.35" stopColor="#2B3038" /><Stop offset="1" stopColor="#111317" /></LinearGradient>
        <LinearGradient id="zlRear" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#383D45" /><Stop offset="0.4" stopColor="#1E2227" /><Stop offset="1" stopColor="#0D0F12" /></LinearGradient>
        <LinearGradient id="zlTop" x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor="#5A616C" /><Stop offset="1" stopColor="#2A2F36" /></LinearGradient>
        <LinearGradient id="zlGlass" x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor="#1C2129" /><Stop offset="1" stopColor="#07080A" /></LinearGradient>
        <LinearGradient id="zlHaunch" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#7A828E" stopOpacity={0.7} /><Stop offset="1" stopColor="#7A828E" stopOpacity={0} /></LinearGradient>
        <RadialGradient id="zlFade" cx="50%" cy="62%" r="58%"><Stop offset="0.35" stopColor={K.bg} stopOpacity={0} /><Stop offset="1" stopColor={K.bg} stopOpacity={1} /></RadialGradient>
      </Defs>
      <G transform={`translate(${fit.tx} ${fit.ty}) scale(${fit.k})`} strokeLinecap="round" strokeLinejoin="round">
        {ART_ORDER.map((k) => {
          const p = st[k]; if (!p || !art[k]) return null;
          const el = (
            <G key={k}>
              {p.glow && <Path d={art[k]} fill="none" stroke={p.stroke} strokeOpacity={0.25} strokeWidth={(p.strokeWidth ?? 1) * 5} />}
              <Path d={art[k]} fill={p.fill ?? 'none'} fillOpacity={p.fillOpacity ?? 1} stroke={p.stroke ?? 'none'} strokeOpacity={p.strokeOpacity ?? 1} strokeWidth={p.strokeWidth ?? 1} />
            </G>
          );
          // fade the floor grid towards the stage edges before the car is drawn over it
          return k === 'grid' ? <G key={k}>{el}<Rect x={-200} y={-100} width={1220} height={620} fill="url(#zlFade)" /></G> : el;
        })}
      </G>
    </Svg>
  );
});

const MeshStage = memo(function MeshStage({ width, height, accent, fx, dim, staticOnly }: { width: number; height: number; accent: string; fx: StageFx; dim?: boolean; staticOnly?: boolean }) {
  const m = useMemo(() => (width < 40 || height < 40 ? null : meshFor(width, height)), [width, height]);
  if (!m) return <Fallback width={width} height={height} />;
  const st = stageStyle(staticOnly ? { drive: false, intake: 0, wheels: false, engine: false } : fx, accent);
  return (
    <Svg width={width} height={height} style={{ opacity: dim ? 0.55 : 1 }}>
      <Defs>
        <RadialGradient id="zlShadow" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor="#000" stopOpacity={0.75} />
          <Stop offset="1" stopColor="#000" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <G strokeLinecap="round" strokeLinejoin="round">
        {STAGE_ORDER.map((k) => {
          const p = st[k]; if (!p || !m[k]) return null;
          const base = { d: m[k], fill: p.gradient ? 'url(#zlShadow)' : p.fill ?? 'none', fillOpacity: p.fillOpacity ?? 1, stroke: p.stroke ?? 'none', strokeOpacity: p.strokeOpacity ?? 1, strokeWidth: p.strokeWidth ?? 1 };
          return (
            <G key={k}>
              {p.glow && <Path d={m[k]} fill="none" stroke={p.stroke ?? p.fill} strokeOpacity={0.22} strokeWidth={(p.strokeWidth ?? 1) * 5} />}
              <Path {...base} />
            </G>
          );
        })}
      </G>
    </Svg>
  );
});
