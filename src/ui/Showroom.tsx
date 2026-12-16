/**
 * Illuminated showroom stage around the 3D twin, drawn entirely by the mobile host (shared/viewer is read-only).
 *
 * The viewer's WebGL scene is opaque (scene.background), so nothing can sit underneath it. Instead:
 *  - a slate glass frame and radial vignette blend the viewer's own #0c0f14 backdrop into the app canvas,
 *  - a top spotlight halo hangs above the car,
 *  - the turntable rings are projected onto the viewer's ground plane with its own Exterior camera
 *    (src/ui/stageGeometry.ts), so the glowing floor ring meets the tyres, and only the arcs the car doesn't
 *    hide are drawn.
 * Cockpit, Drivetrain X-Ray and X-Ray get a subdued frame (no floor ring: the camera no longer looks at the floor
 * from the Exterior pose), and the ring fades as soon as the user orbits the car.
 * Every overlay layer is pointerEvents="none", so orbit, pinch and the viewer's own buttons keep working.
 */
import React, { useMemo } from 'react';
import { StyleSheet, View, ViewStyle } from 'react-native';
import Svg, { Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { arcPath, ringArcs } from './stageGeometry';
import { SLATE } from './theme';

export type StageMode = 'exterior' | 'subdued' | 'off';

export function Showroom({ width, height, mode, topInset = 0, radius = 18, viewer, children, style }: {
  width: number; height: number;
  /** exterior: floor ring + halo; subdued: cockpit / X-Ray frame; off: frame only (twin not available) */
  mode: StageMode;
  /** keep the halo below the viewer's own button bar (landscape) */
  topInset?: number;
  radius?: number;
  /** the 3D twin (drawn first, under the lighting) */
  viewer?: React.ReactNode;
  /** HUD on top of the lighting (badges, chips, buttons) */
  children?: React.ReactNode;
  style?: ViewStyle;
}) {
  const aspect = width / Math.max(1, height);
  const rings = useMemo(() => {
    if (mode !== 'exterior' || width < 10 || height < 10) return null;
    return {
      main: ringArcs(2.3, aspect).map((a) => arcPath(a, width, height)),
      inner: ringArcs(1.9, aspect).map((a) => arcPath(a, width, height)),
      // segmented outer track (the turntable's light dashes)
      dashes: [10, 40, 70, 100, 130, 160, 190, 220, 250, 280, 310, 340]
        .flatMap((a) => ringArcs(2.55, aspect, { from: a, to: a + 16, steps: 10 }))
        .map((a) => arcPath(a, width, height)),
    };
  }, [mode, width, height, aspect]);
  const haloW = Math.min(width * 0.44, 260);
  const haloY = topInset + Math.max(8, height * 0.035);
  const subdued = mode !== 'exterior';
  return (
    <View style={[{ width, height, borderRadius: radius, overflow: 'hidden', backgroundColor: '#0C0F14' }, style]}>
      {viewer}
      {/* below topInset the viewer's own button bar stays unlit and fully legible */}
      <Svg pointerEvents="none" style={{ position: 'absolute', left: 0, top: topInset }} width={width} height={Math.max(1, height - topInset)}>
        <Defs>
          <RadialGradient id="vig" cx="50%" cy="56%" rx="72%" ry="70%">
            <Stop offset="0.62" stopColor={SLATE.canvas} stopOpacity="0" />
            <Stop offset="1" stopColor={SLATE.canvas} stopOpacity={subdued ? 0.45 : 0.7} />
          </RadialGradient>
          <RadialGradient id="cone" cx="50%" cy="0%" rx="38%" ry="75%">
            <Stop offset="0" stopColor="#BAE6FD" stopOpacity={subdued ? 0.05 : 0.13} />
            <Stop offset="1" stopColor="#BAE6FD" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="halo" cx="50%" cy="50%" rx="50%" ry="50%">
            <Stop offset="0" stopColor="#F0F9FF" stopOpacity={subdued ? 0.35 : 0.95} />
            <Stop offset="0.6" stopColor="#BAE6FD" stopOpacity={subdued ? 0.15 : 0.55} />
            <Stop offset="1" stopColor={SLATE.ice} stopOpacity="0" />
          </RadialGradient>
          <LinearGradient id="floor" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0.82" stopColor={SLATE.canvas} stopOpacity="0" />
            <Stop offset="1" stopColor={SLATE.canvas} stopOpacity="0.35" />
          </LinearGradient>
        </Defs>
        {/* spotlight cone and halo */}
        <G transform={`translate(0 ${-topInset})`}>
        <Rect x={0} y={topInset} width={width} height={height - topInset} fill="url(#cone)" />
        <Ellipse cx={width / 2} cy={haloY} rx={haloW / 2 + 18} ry={13} fill="url(#halo)" opacity={0.6} />
        <Ellipse cx={width / 2} cy={haloY} rx={haloW / 2} ry={7} fill="url(#halo)" />
        <Ellipse cx={width / 2} cy={haloY} rx={haloW / 2 + 26} ry={11} stroke={SLATE.ice} strokeOpacity={subdued ? 0.18 : 0.45} strokeWidth={1.5} fill="none" />
        <Rect x={0} y={0} width={width} height={height} fill="url(#floor)" />
        <Rect x={0} y={0} width={width} height={height} fill="url(#vig)" />
        {/* turntable floor ring on the viewer's ground plane (Exterior only) */}
        {rings && (
          <>
            {rings.dashes.map((d, i) => <Path key={`d${i}`} d={d} stroke={SLATE.ice} strokeOpacity={0.5} strokeWidth={2.5} strokeLinecap="round" fill="none" />)}
            {rings.main.map((d, i) => <Path key={`g${i}`} d={d} stroke={SLATE.ice} strokeOpacity={0.22} strokeWidth={10} strokeLinecap="round" fill="none" />)}
            {rings.main.map((d, i) => <Path key={`m${i}`} d={d} stroke="#E0F2FE" strokeOpacity={0.95} strokeWidth={2.4} strokeLinecap="round" fill="none" />)}
            {rings.inner.map((d, i) => <Path key={`i${i}`} d={d} stroke={SLATE.ice} strokeOpacity={0.55} strokeWidth={1.2} strokeLinecap="round" fill="none" />)}
          </>
        )}
        </G>
      </Svg>
      {children}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, borderWidth: 1, borderColor: subdued ? SLATE.border : 'rgba(56,189,248,0.22)', borderTopColor: SLATE.borderTop }]} />
    </View>
  );
}

/** Which treatment the stage gets for the viewer's current camera. */
export function stageModeFor(v: { cam: string; xray: boolean; orbit: boolean } | null, twin: boolean): StageMode {
  if (!twin) return 'off';
  if (!v) return 'exterior';
  if (v.cam !== 'exterior' || v.xray) return 'subdued';
  return v.orbit ? 'subdued' : 'exterior';
}
