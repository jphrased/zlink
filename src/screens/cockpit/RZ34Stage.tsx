/**
 * Centre stage: the RZ34 wireframe (src/cockpit/rz34Mesh.ts) as static SVG paths. The mesh is projected once
 * per size; at runtime only stroke colours and opacities change (shift → drivetrain, boost → intake, speed →
 * wheels), so it adds no per-frame drawing work. If the mesh can't be built, or the stage is set to Static,
 * a plain label stands in and every readout around it keeps working.
 */
import React, { memo, useMemo } from 'react';
import { Text, View } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';
import { MeshPaths, rz34Paths } from '../../cockpit/rz34Mesh';
import { K, SEM } from '../../cockpit/accent';
import { F } from '../../ui/theme';

export type StageFx = { drive: boolean; intake: number; wheels: boolean; engine: boolean };

const meshCache = new Map<string, MeshPaths | null>();
function meshFor(w: number, h: number): MeshPaths | null {
  const key = `${Math.round(w)}x${Math.round(h)}`;
  if (!meshCache.has(key)) {
    try { meshCache.set(key, rz34Paths(Math.round(w), Math.round(h), { fill: 0.86 })); } catch { meshCache.set(key, null); }
    if (meshCache.size > 8) meshCache.delete(meshCache.keys().next().value as string);
  }
  return meshCache.get(key) ?? null;
}

export const RZ34Stage = memo(function RZ34Stage({ width, height, accent, fx, dim, staticOnly }: { width: number; height: number; accent: string; fx: StageFx; dim?: boolean; staticOnly?: boolean }) {
  const m = useMemo(() => (staticOnly || width < 40 || height < 40 ? null : meshFor(width, height)), [width, height, staticOnly]);
  if (!m) {
    return (
      <View style={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: K.faint, fontFamily: F.head, letterSpacing: 4, fontSize: 18 }}>RZ34</Text>
        <Text style={{ color: K.faint, fontFamily: F.label, fontSize: 10, marginTop: 4 }}>{staticOnly ? 'Static stage' : 'Wireframe unavailable'} · readouts unaffected</Text>
      </View>
    );
  }
  const g = '#D8DBE0', dimC = '#9AA0A8';
  return (
    <Svg width={width} height={height} style={{ opacity: dim ? 0.55 : 1 }}>
      <G fill="none" strokeLinecap="round" strokeLinejoin="round">
        <Path d={m.grid2} stroke="#fff" strokeOpacity={0.035} />
        <Path d={m.grid1} stroke="#fff" strokeOpacity={0.06} />
        <Path d={m.grid0} stroke="#fff" strokeOpacity={0.09} />
        <Path d={m.fill0} fill="#0A0B0C" fillOpacity={0.85} stroke="none" />
        <Path d={m.fill1} fill="#1A1D21" fillOpacity={0.85} stroke="none" />
        <Path d={m.fill2} fill="#2A2E34" fillOpacity={0.85} stroke="none" />
        <Path d={m.far} stroke={dimC} strokeOpacity={0.16} />
        <Path d={m.engine} stroke={fx.engine ? accent : dimC} strokeOpacity={fx.engine ? 0.9 : 0.25} />
        <Path d={m.intake} stroke={accent} strokeOpacity={0.12 + 0.88 * Math.max(0, Math.min(1, fx.intake))} strokeWidth={1.4} />
        <Path d={m.drive} stroke={fx.drive ? accent : dimC} strokeOpacity={fx.drive ? 1 : 0.3} strokeWidth={fx.drive ? 1.8 : 1} />
        <Path d={m.near} stroke={g} strokeOpacity={0.55} />
        <Path d={m.arch} stroke={g} strokeOpacity={0.7} />
        <Path d={m.wheel} stroke={fx.wheels ? accent : g} strokeOpacity={fx.wheels ? 1 : 0.8} />
        <Path d={m.dlo} stroke={accent} strokeWidth={1.5} />
        <Path d={m.lampfill} fill={SEM.lamp} fillOpacity={0.55} stroke="none" />
        <Path d={m.light} stroke={SEM.lamp} strokeWidth={1.2} />
      </G>
    </Svg>
  );
});
