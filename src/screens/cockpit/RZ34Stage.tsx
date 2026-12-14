/**
 * Centre stage: the sculpted RZ34 (telemetry-core cockpit/rz34Mesh) as static SVG paths, painted in
 * STAGE_ORDER with stageStyle(). Projected once per size; at runtime only accent colours and opacities
 * change (verified shift → drivetrain, measured boost → intake, vehicle speed → rims), so it adds no
 * per-frame geometry work. Static keeps the same silhouette with every accent at rest. If the stage
 * can't be built, a plain label stands in and every readout around it keeps working.
 */
import React, { memo, useMemo } from 'react';
import { Text, View } from 'react-native';
import Svg, { Defs, G, Path, RadialGradient, Stop } from 'react-native-svg';
import { MeshPaths, rz34Paths, STAGE_ORDER, stageStyle, type StageFx } from '../../cockpit/rz34Mesh';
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

export const RZ34Stage = memo(function RZ34Stage({ width, height, accent, fx, dim, staticOnly }: { width: number; height: number; accent: string; fx: StageFx; dim?: boolean; staticOnly?: boolean }) {
  const m = useMemo(() => (width < 40 || height < 40 ? null : meshFor(width, height)), [width, height]);
  if (!m) {
    return (
      <View style={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: K.faint, fontFamily: F.head, letterSpacing: 4, fontSize: 18 }}>RZ34</Text>
        <Text style={{ color: K.faint, fontFamily: F.label, fontSize: 10, marginTop: 4 }}>Stage unavailable · readouts unaffected</Text>
      </View>
    );
  }
  // Static = the same sculpted silhouette with every accent at rest (no per-sample colour changes)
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
