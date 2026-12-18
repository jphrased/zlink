/**
 * Coach shift "charge-up" bar. Segments light up green → amber → red as the rpm climbs toward the shift target (the
 * shift light's `fill`), with a white energy sweep running through the lit part and a glowing spark at the edge.
 *   Get Ready  lit segments pulse amber
 *   Shift Now  the whole bar strobes green/white (and the Coach background flashes with it)
 *   Over-rev   red strobe
 *   Downshift  cyan bar with chevrons sweeping right → left, "↓ 3RD"
 *   Post-shift full bar in the shift-quality colour, fading out
 *
 * Drawn natively (Views + Animated on the native driver), not in a WebView/three.js canvas: the cue has to land
 * on the same frame as the buzz, and a WebView adds a message hop and its own frame loop. Segment count changes
 * re-render; every animation (sweep, pulse, strobe, chevrons) runs on the UI thread.
 */
import React, { useEffect, useMemo } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import type { CoachState } from '../../packages/telemetry-core/src/coach';
import { F } from '../ui/theme';
import { litFor, segColor, SEGMENTS } from '../ui/chargeBar';

export { SEGMENTS } from '../ui/chargeBar';

const QUALITY_TINT = { good: '#00E676', ok: '#FFB000', late: '#FF7A1A', early: '#38BDF8' } as const;
const CYAN = '#22D3EE';

export function ShiftChargeBar({ state, fill, width, quality, night }: {
  state: CoachState; fill: number; width: number; quality?: keyof typeof QUALITY_TINT | null; night?: boolean;
}) {
  const H = 58, gap = 4;
  const segW = (width - gap * (SEGMENTS - 1)) / SEGMENTS;
  const lit = litFor(state, fill);
  const anim = useMemo(() => ({ sweep: new Animated.Value(0), pulse: new Animated.Value(1), strobe: new Animated.Value(0), chev: new Animated.Value(0) }), []);

  // energy sweep through the lit part, always running while anything is lit
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(anim.sweep, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }));
    anim.sweep.setValue(0); loop.start();
    return () => loop.stop();
  }, [anim]);
  // Get Ready: pulse. Shift / over-rev: strobe. Downshift: chevrons.
  useEffect(() => {
    const loops: Animated.CompositeAnimation[] = [];
    anim.pulse.setValue(1); anim.strobe.setValue(0); anim.chev.setValue(0);
    if (state === 'ready') loops.push(Animated.loop(Animated.sequence([
      Animated.timing(anim.pulse, { toValue: 0.45, duration: 160, useNativeDriver: true }),
      Animated.timing(anim.pulse, { toValue: 1, duration: 160, useNativeDriver: true }),
    ])));
    if (state === 'shift' || state === 'overRev') loops.push(Animated.loop(Animated.sequence([
      Animated.timing(anim.strobe, { toValue: 1, duration: 40, useNativeDriver: true }),
      Animated.delay(50),
      Animated.timing(anim.strobe, { toValue: 0, duration: 40, useNativeDriver: true }),
      Animated.delay(50),
    ])));
    if (state === 'down') loops.push(Animated.loop(Animated.timing(anim.chev, { toValue: 1, duration: 700, easing: Easing.linear, useNativeDriver: true })));
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [state, anim]);

  const litW = lit * segW + Math.max(0, lit - 1) * gap;
  const tint = state === 'post' && quality ? QUALITY_TINT[quality] : state === 'overRev' ? '#FF2A3C' : state === 'shift' ? '#00E676' : null;
  const dim = night ? 'rgba(148,163,184,0.10)' : 'rgba(148,163,184,0.16)';
  return (
    <View style={{ width, height: H + 26 }} accessibilityRole="progressbar" accessibilityLabel="Shift charge bar">
      <View style={[s.frame, { height: H }]}>
        {state === 'down' ? (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(34,211,238,0.16)', borderRadius: 12, overflow: 'hidden' }]}>
            {[0, 1, 2, 3, 4].map((k) => (
              <Animated.Text key={k} style={[s.chev, { left: (width / 5) * k, transform: [{ translateX: anim.chev.interpolate({ inputRange: [0, 1], outputRange: [0, -width / 5] }) }] }]}>‹</Animated.Text>
            ))}
          </View>
        ) : (
          <View style={{ flexDirection: 'row', gap, height: H, alignItems: 'stretch' }}>
            {Array.from({ length: SEGMENTS }, (_, i) => {
              const on = i < lit;
              const c = tint ?? segColor(i);
              return (
                <Animated.View key={i} style={{
                  width: segW, borderRadius: 6,
                  backgroundColor: on ? c : dim,
                  opacity: on && state === 'ready' ? anim.pulse : 1,
                  shadowColor: c, shadowOpacity: on ? 0.9 : 0, shadowRadius: on ? 10 : 0, elevation: on ? 6 : 0,
                  // taller toward the shift point: the bar "charges up"
                  transform: [{ scaleY: 0.55 + 0.45 * ((i + 1) / SEGMENTS) }],
                }} />
              );
            })}
          </View>
        )}
        {/* energy sweep through the lit part */}
        {lit > 0 && state !== 'down' && (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { width: litW, overflow: 'hidden', borderRadius: 8 }]}>
            <Animated.View style={[s.sweep, { transform: [{ translateX: anim.sweep.interpolate({ inputRange: [0, 1], outputRange: [-60, Math.max(60, litW)] }) }, { skewX: '-20deg' }] }]} />
          </View>
        )}
        {/* spark at the leading edge while charging */}
        {state === 'cruise' && lit > 0 && lit < SEGMENTS && <View pointerEvents="none" style={[s.spark, { left: litW - 7, top: H / 2 - 7, shadowColor: segColor(lit - 1) }]} />}
        {/* Shift Now / over-rev strobe over the whole bar */}
        {(state === 'shift' || state === 'overRev') && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 12, backgroundColor: state === 'shift' ? '#FFFFFF' : '#FF2A3C', opacity: anim.strobe }]} />}
      </View>
      <View style={s.legend}>
        <Text style={[s.legendT, { color: state === 'down' ? CYAN : 'rgba(148,163,184,0.7)' }]}>{state === 'down' ? '◀ DOWNSHIFT' : 'CHARGE'}</Text>
        <Text style={[s.legendT, { color: 'rgba(148,163,184,0.7)' }]}>{state === 'down' ? '' : 'SHIFT ▶'}</Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  frame: { borderRadius: 12, overflow: 'visible', justifyContent: 'center' },
  sweep: { position: 'absolute', top: -10, bottom: -10, width: 46, backgroundColor: 'rgba(255,255,255,0.35)' },
  spark: { position: 'absolute', width: 14, height: 14, borderRadius: 7, backgroundColor: '#FFFFFF', shadowOpacity: 1, shadowRadius: 12, elevation: 10 },
  chev: { position: 'absolute', top: 2, color: CYAN, fontSize: 48, fontFamily: F.head, opacity: 0.9 },
  legend: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  legendT: { fontFamily: F.label, fontSize: 10, letterSpacing: 1.5 },
});
