/**
 * Stage frame around the 3D twin. The studio scene (shared/showroom) draws its own turntable, halo and backdrop, so
 * the host adds only the rounded slate frame. Nothing is painted over the car.
 */
import React from 'react';
import { StyleSheet, View, ViewStyle } from 'react-native';
import { SLATE } from './theme';

export type StageMode = 'exterior' | 'subdued' | 'off';

export function Showroom({ width, height, mode, radius = 18, viewer, children, style }: {
  width: number; height: number;
  /** exterior: lit frame; subdued: cockpit / X-Ray / orbiting; off: twin not available */
  mode: StageMode;
  radius?: number;
  /** the 3D twin */
  viewer?: React.ReactNode;
  /** HUD on top of the stage (badges, chips, buttons) */
  children?: React.ReactNode;
  style?: ViewStyle;
}) {
  return (
    <View style={[{ width, height, borderRadius: radius, overflow: 'hidden', backgroundColor: '#080E15' }, style]}>
      <View style={StyleSheet.absoluteFill}>{viewer}</View>
      {children}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, borderWidth: 1, borderColor: mode === 'exterior' ? 'rgba(56,189,248,0.22)' : SLATE.border, borderTopColor: SLATE.borderTop }]} />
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
