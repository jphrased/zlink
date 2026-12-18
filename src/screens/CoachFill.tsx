/**
 * Coach full-screen shift fill (Jay's reference board, 2026-12-18): one continuous vertical gradient rising from the
 * bottom edge, a thin luminous leading edge, faint scale ticks at the sides. Drawn by Skia; the level is a Reanimated
 * shared value eased with withTiming(90 ms) so the horizon glides between OBD-II polls and falls smoothly when rpm
 * drops. Only the fill movement is smoothed: the colour/state switches the moment the Coach state changes.
 *
 *   rising    emerald, blending to amber-gold toward the top (height from rpm to go, src/ui/chargeBar.ts)
 *   GET READY amber-orange, the horizon breathes softly
 *   SHIFT     full emerald at once, ONE brief pulse (the state comes from the same cue event as the buzz)
 *   OVER-REV  full red, flashing (unchanged treatment)
 *   DOWN      full cyan-blue, translucent chevrons travelling down above and below the gear (advisory)
 * Reduced motion (system setting, or the reduceMotion prop): steady colours, no breathing/pulse/flash, static chevrons.
 * This component never buzzes: haptics fire in the engine on the cue event, so animation or re-renders can't repeat one.
 */
import React, { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { BlurMask, Canvas, Group, LinearGradient, Path, Rect, vec } from '@shopify/react-native-skia';
import { Easing, interpolateColor, ReduceMotion, useDerivedValue, useReducedMotion, useSharedValue, withRepeat, withSequence, withTiming, cancelAnimation } from 'react-native-reanimated';
import type { CoachState } from '../../packages/telemetry-core/src/coach';
import { FILL } from '../ui/chargeBar';

const BG = '#0B111E';

export function CoachFill({ state, level, width, height, dim = false, reduceMotion }: {
  state: CoachState; level: number; width: number; height: number; dim?: boolean; reduceMotion?: boolean;
}) {
  const sysReduced = useReducedMotion();
  const still = reduceMotion ?? sysReduced;
  const lvl = useSharedValue(level);
  const pulse = useSharedValue(0); // 0..1: ready breathing, shift pulse, over-rev flash
  const chev = useSharedValue(0); // 0..1 downward chevron travel
  const full = state === 'shift' || state === 'overRev' || state === 'down';
  // 0 rising fill, 1 shift, 2 over-rev, 3 downshift, 4 get ready
  const mode = useSharedValue(0);
  const rm = ReduceMotion.Never; // `still` decides; don't let the system setting double-handle it

  // fill: full states land at once, the rising fill eases (also when it falls)
  useEffect(() => {
    const to = full ? 1 : Math.max(0, Math.min(1, level));
    lvl.value = full || still ? to : withTiming(to, { duration: 90, easing: Easing.out(Easing.quad), reduceMotion: rm });
  }, [level, full, still]);
  useEffect(() => {
    mode.value = state === 'shift' ? 1 : state === 'overRev' ? 2 : state === 'down' ? 3 : state === 'ready' ? 4 : 0;
    cancelAnimation(pulse); cancelAnimation(chev);
    pulse.value = 0; chev.value = still && state === 'down' ? 0.35 : 0;
    if (still) return;
    if (state === 'ready') pulse.value = withRepeat(withTiming(1, { duration: 700, easing: Easing.inOut(Easing.sin), reduceMotion: rm }), -1, true, undefined, rm);
    // one brief pulse when Shift Now starts (same cue event as the buzz); held / re-rendered shift doesn't repeat it
    if (state === 'shift') pulse.value = withSequence(withTiming(1, { duration: 0, reduceMotion: rm }), withTiming(0, { duration: 260, easing: Easing.out(Easing.quad), reduceMotion: rm }));
    if (state === 'overRev') pulse.value = withRepeat(withSequence(withTiming(1, { duration: 0, reduceMotion: rm }), withTiming(0, { duration: 110, reduceMotion: rm }), withTiming(1, { duration: 80, reduceMotion: rm })), -1, false, undefined, rm);
    if (state === 'down') chev.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.linear, reduceMotion: rm }), -1, false, undefined, rm);
  }, [state, still]);

  const H = height, W = width;
  const top = useDerivedValue(() => H * (1 - lvl.value));
  const fillH = useDerivedValue(() => H * lvl.value);
  // colour stops: top edge and base, from the level (FILL thresholds shared with the tests)
  const edge = useDerivedValue(() => {
    if (mode.value === 1) return '#2EE6A0';
    if (mode.value === 2) return '#FF3B30';
    if (mode.value === 3) return '#67E8F9';
    if (mode.value === 4) return '#FF6A1A';
    return interpolateColor(lvl.value, [0, FILL.charge, FILL.build, FILL.ready, 1], ['#10B981', '#22C88A', '#F5B400', '#FF8A1A', '#FF6A1A']);
  });
  const base = useDerivedValue(() => {
    if (mode.value === 1) return '#0EA371';
    if (mode.value === 2) return '#B3001B';
    if (mode.value === 3) return '#0E5FA8';
    if (mode.value === 4) return '#F59E0B';
    return interpolateColor(lvl.value, [0, FILL.build, FILL.ready, 1], ['#059669', '#0E9F6E', '#F08A12', '#F07A12']);
  });
  const colors = useDerivedValue(() => [edge.value, base.value]);
  const start = useDerivedValue(() => vec(0, top.value));
  const end = vec(0, H);
  // leading edge: bright line + soft bloom above it; breathes in Get Ready
  const edgeY = useDerivedValue(() => top.value - 1.5);
  const bloomY = useDerivedValue(() => top.value - 34);
  const bloomOpacity = useDerivedValue(() => (mode.value === 3 || lvl.value <= 0.001 || lvl.value >= 0.999 ? 0 : mode.value === 4 ? 0.5 + 0.5 * pulse.value : 0.7));
  const bloomColors = useDerivedValue(() => ['rgba(0,0,0,0)', edge.value]);
  const bloomStart = useDerivedValue(() => vec(0, top.value - 34));
  const bloomEnd = useDerivedValue(() => vec(0, top.value + 2));
  const fillOpacity = useDerivedValue(() => (mode.value === 2 ? 0.72 + 0.28 * pulse.value : 1) * (dim ? 0.72 : 1));
  const flashOpacity = useDerivedValue(() => (mode.value === 1 ? 0.35 * pulse.value : mode.value === 2 ? 0.22 * pulse.value : 0));

  // edge ticks: minor every 2.5 %, major every 10 %, far left and right only
  const ticks = useMemo(() => {
    let d = '';
    for (let i = 1; i < 40; i++) {
      const y = (H - (H * i) / 40).toFixed(1), major = i % 4 === 0, len = major ? 14 : 7;
      d += `M8 ${y}L${8 + len} ${y}M${W - 8} ${y}L${W - 8 - len} ${y}`;
    }
    return d;
  }, [W, H]);
  // downshift chevrons: two stacks of three, above and below the centre, sweeping downward
  const chevrons = useMemo(() => {
    let d = '';
    const cx = W / 2, w = 26, h = 14;
    for (const y0 of [H * 0.12, H * 0.72]) for (let k = 0; k < 3; k++) {
      const y = y0 + k * 22;
      d += `M${cx - w} ${y}L${cx} ${y + h}L${cx + w} ${y}`;
    }
    return d;
  }, [W, H]);
  const chevTransform = useDerivedValue(() => [{ translateY: chev.value * 44 }]);
  const chevOpacity = useDerivedValue(() => (mode.value === 3 ? 0.55 - 0.4 * chev.value : 0));

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Canvas style={{ width: W, height: H }}>
        <Rect x={0} y={0} width={W} height={H} color={BG} />
        <Group opacity={fillOpacity}>
          <Rect x={0} y={top} width={W} height={fillH}>
            <LinearGradient start={start} end={end} colors={colors} />
          </Rect>
        </Group>
        {/* bloom riding above the edge, then the crisp edge line */}
        <Group opacity={bloomOpacity}>
          <Rect x={0} y={bloomY} width={W} height={36}>
            <LinearGradient start={bloomStart} end={bloomEnd} colors={bloomColors} />
          </Rect>
          <Rect x={W * 0.08} y={edgeY} width={W * 0.84} height={3} color="#FFFFFF" opacity={0.85}>
            <BlurMask blur={4} style="solid" />
          </Rect>
          <Rect x={0} y={edgeY} width={W} height={3} color={edge}>
            <BlurMask blur={10} style="normal" />
          </Rect>
        </Group>
        <Rect x={0} y={0} width={W} height={H} color="#FFFFFF" opacity={flashOpacity} />
        <Path path={ticks} color="rgba(226,232,240,0.22)" style="stroke" strokeWidth={1} />
        <Group transform={chevTransform} opacity={chevOpacity}>
          <Path path={chevrons} color="#E0F7FF" style="stroke" strokeWidth={5} strokeCap="round" strokeJoin="round">
            <BlurMask blur={2} style="solid" />
          </Path>
        </Group>
      </Canvas>
    </View>
  );
}
