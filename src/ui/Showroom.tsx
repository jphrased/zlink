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
import { arcPath, coneHeight, dollyCam, pedestalFace, PEDESTAL, ringArcs } from './stageGeometry';
import { SLATE } from './theme';

export type StageMode = 'exterior' | 'subdued' | 'off';

/** Probe only: draw the old full-stage spotlight cone for the before/after screenshot (stageGeometry.coneHeight). */
let legacyCone = false;
export function setShowroomProbe(o: { legacyCone: boolean }) { legacyCone = o.legacyCone; }

export function Showroom({ width, height, mode, topInset = 0, viewerTop = 0, fit = 1, radius = 18, viewer, children, style }: {
  width: number; height: number;
  /** exterior: pedestal + floor rim + halo; subdued: cockpit / X-Ray frame; off: frame only (twin not available) */
  mode: StageMode;
  /** keep the lighting below the viewer's own button bar (landscape) */
  topInset?: number;
  /** the viewer box starts this far down the stage (portrait hero: the band above holds the halo and badges) */
  viewerTop?: number;
  /** Exterior dolly factor the viewer was given (DigitalTwin fit), so the rim is projected with the same camera */
  fit?: number;
  radius?: number;
  /** the 3D twin (drawn first, under the lighting) */
  viewer?: React.ReactNode;
  /** HUD on top of the lighting (badges, chips, buttons) */
  children?: React.ReactNode;
  style?: ViewStyle;
}) {
  const vh = Math.max(1, height - viewerTop);
  const aspect = width / vh;
  const stage = useMemo(() => {
    if (mode !== 'exterior' || width < 10 || vh < 10) return null;
    const cam = dollyCam(fit);
    const path = (arcs: { x: number; y: number }[][]) => arcs.map((a) => arcPath(a, width, vh));
    const face = pedestalFace(aspect, cam);
    return {
      // the pedestal's lit rim: one unbroken line wherever the car doesn't stand in front of it
      rim: path(ringArcs(PEDESTAL.r, aspect, { cam, steps: 160 })),
      inner: path(ringArcs(PEDESTAL.r * 0.84, aspect, { cam })),
      face: face.length > 2 ? arcPath(face, width, vh) + ' Z' : null,
      // light dashes on the showroom floor around the pedestal
      dashes: [8, 38, 68, 98, 128, 158, 188, 218, 248, 278, 308, 338]
        .flatMap((a) => ringArcs(PEDESTAL.r * 1.16, aspect, { cam, from: a, to: a + 14, steps: 10, y: -PEDESTAL.h }))
        .map((a) => arcPath(a, width, vh)),
    };
  }, [mode, width, vh, aspect, fit]);
  const subdued = mode !== 'exterior';
  const haloW = Math.min(width * 0.46, 250);
  const haloY = topInset + 12;
  const oy = viewerTop - topInset; // viewer-box coordinates -> overlay coordinates
  return (
    <View style={[{ width, height, borderRadius: radius, overflow: 'hidden', backgroundColor: '#0C0F14' }, style]}>
      <View style={{ position: 'absolute', left: 0, right: 0, top: viewerTop, bottom: 0 }}>{viewer}</View>
      {/* below topInset the viewer's own button bar stays unlit and fully legible */}
      <Svg pointerEvents="none" style={{ position: 'absolute', left: 0, top: topInset }} width={width} height={Math.max(1, height - topInset)}>
        <Defs>
          <RadialGradient id="vig" cx="50%" cy="58%" rx="74%" ry="72%">
            <Stop offset="0.6" stopColor={SLATE.canvas} stopOpacity="0" />
            <Stop offset="1" stopColor={SLATE.canvas} stopOpacity={subdued ? 0.45 : 0.72} />
          </RadialGradient>
          <RadialGradient id="cone" cx="50%" cy="0%" rx="42%" ry="80%">
            <Stop offset="0" stopColor={legacyCone ? "#BAE6FD" : SLATE.ice} stopOpacity={legacyCone ? (subdued ? 0.05 : 0.16) : (subdued ? 0.015 : 0.045)} />
            <Stop offset="1" stopColor={legacyCone ? "#BAE6FD" : SLATE.ice} stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="halo" cx="50%" cy="50%" rx="50%" ry="50%">
            <Stop offset="0" stopColor={legacyCone ? "#F8FCFF" : SLATE.ice} stopOpacity={legacyCone ? (subdued ? 0.35 : 1) : 0.06} />
            <Stop offset="0.7" stopColor={legacyCone ? "#DFF3FF" : SLATE.ice} stopOpacity={legacyCone ? (subdued ? 0.2 : 0.85) : 0.04} />
            <Stop offset="1" stopColor={SLATE.ice} stopOpacity="0" />
          </RadialGradient>
          <LinearGradient id="seam" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#0C0F14" stopOpacity="1" />
            <Stop offset="1" stopColor="#0C0F14" stopOpacity="0" />
          </LinearGradient>
          <LinearGradient id="face" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#26364F" stopOpacity="1" />
            <Stop offset="0.35" stopColor="#152033" stopOpacity="1" />
            <Stop offset="1" stopColor="#0A0F1A" stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <G transform={`translate(0 ${-topInset})`}>
          {/* the viewer box's top edge melts into the stage backdrop */}
          {viewerTop > 0 && <Rect x={0} y={viewerTop} width={width} height={28} fill="url(#seam)" />}
          {/* overhead light: spotlight cone and the ceiling halo */}
          {coneHeight(height, topInset, viewerTop, legacyCone) > 0 && <Rect x={0} y={topInset} width={width} height={coneHeight(height, topInset, viewerTop, legacyCone)} fill="url(#cone)" />}
          {(legacyCone || viewerTop > topInset) && <Ellipse cx={width / 2} cy={haloY} rx={haloW / 2 + 30} ry={20} fill="url(#halo)" opacity={subdued ? 0.2 : 0.4} />}
          {(legacyCone || viewerTop > topInset) && <Ellipse cx={width / 2} cy={haloY} rx={haloW / 2} ry={10} fill="url(#halo)" />}
          {/* Keep the old white lamp only in the explicit before-fix probe, never in production. */}
          {legacyCone && <Ellipse cx={width / 2} cy={haloY} rx={haloW / 2 - 14} ry={6} fill="#F8FCFF" opacity={subdued ? 0.3 : 0.95} />}
          {(legacyCone || viewerTop > topInset) && <Ellipse cx={width / 2} cy={haloY + 1} rx={haloW / 2 + 22} ry={14} stroke={SLATE.ice} strokeOpacity={subdued ? 0.2 : 0.55} strokeWidth={1.6} fill="none" />}
          {(legacyCone || viewerTop > topInset) && <Ellipse cx={width / 2} cy={haloY + 3} rx={haloW / 2 + 40} ry={19} stroke={SLATE.ice} strokeOpacity={subdued ? 0.08 : 0.22} strokeWidth={1} strokeDasharray="22 10" fill="none" />}
          <Rect x={0} y={0} width={width} height={height} fill="url(#vig)" />
          {stage && (
            <G transform={`translate(0 ${oy})`}>
              {stage.dashes.map((d, i) => <Path key={`d${i}`} d={d} stroke={SLATE.ice} strokeOpacity={0.45} strokeWidth={2.2} strokeLinecap="round" fill="none" />)}
              {/* raised pedestal: its front face (never behind the car: it lies below the floor the tyres touch) */}
              {stage.face && <Path d={stage.face} fill="url(#face)" opacity={0.96} />}
              {stage.face && <Path d={stage.face} fill="none" stroke={SLATE.ice} strokeOpacity={0.18} strokeWidth={1} />}
              {stage.inner.map((d, i) => <Path key={`i${i}`} d={d} stroke={SLATE.ice} strokeOpacity={0.5} strokeWidth={1.2} strokeLinecap="round" fill="none" />)}
              {stage.rim.map((d, i) => <Path key={`g${i}`} d={d} stroke={SLATE.ice} strokeOpacity={0.25} strokeWidth={9} strokeLinecap="round" fill="none" />)}
              {stage.rim.map((d, i) => <Path key={`m${i}`} d={d} stroke="#E0F2FE" strokeOpacity={0.98} strokeWidth={2.4} strokeLinecap="round" fill="none" />)}
            </G>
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
