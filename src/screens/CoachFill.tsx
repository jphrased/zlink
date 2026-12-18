/**
 * Coach full-screen shift fill (Jay's 5-panel mockup, 2026-12-18): one continuous vertical gradient that rises from
 * the bottom edge with rpm, with a luminous leading edge riding on top. Drawn by Skia on the GPU; the level is a
 * Reanimated shared value smoothed with withTiming(90 ms), so the horizon glides between OBD-II polls (~7 Hz) and
 * nothing is laid out or animated on the JS thread.
 *
 *   0–45 %   charging   emerald
 *   45–80 %  building   emerald at the base blending into amber-gold at the edge
 *   80–99 %  get ready  amber-orange into red-orange, the edge "breathes"
 *   SHIFT    edge-to-edge emerald, pulsing (starts on the same shift event as the buzz)
 *   OVER-REV edge-to-edge red flash
 *   DOWN     edge-to-edge cyan gradient, translucent chevrons sweeping DOWN above and below the gear
 * Not three.js / WebView on purpose: the cue must land on the same frame as the haptic.
 * The level and the colour stops are pure (src/ui/chargeBar.ts) and tested.
 */
import React, { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { BlurMask, Canvas, Group, LinearGradient, Path, Rect, vec } from '@shopify/react-native-skia';
import { Easing, interpolateColor, useDerivedValue, useSharedValue, withRepeat, withSequence, withTiming, cancelAnimation } from 'react-native-reanimated';
import type { CoachState } from '../../packages/telemetry-core/src/coach';
import { FILL } from '../ui/chargeBar';

const BG = '#0B111E';

export function CoachFill({ state, level, width, height, dim = false }: { state: CoachState; level: number; width: number; height: number; dim?: boolean }) {
  const lvl = useSharedValue(level);
  const pulse = useSharedValue(0); // 0..1, ready breathing / shift + over-rev flash
  const chev = useSharedValue(0); // 0..1 downward chevron sweep
  const full = state === 'shift' || state === 'overRev' || state === 'down';
  const mode = useSharedValue(0); // 0 rising fill, 1 shift, 2 over-rev, 3 downshift

  useEffect(() => { lvl.value = withTiming(full ? 1 : Math.max(0, Math.min(1, level)), { duration: full ? 70 : 90, easing: Easing.out(Easing.quad) }); }, [level, full]);
  useEffect(() => {
    mode.value = state === 'shift' ? 1 : state === 'overRev' ? 2 : state === 'down' ? 3 : 0;
    cancelAnimation(pulse); cancelAnimation(chev);
    pulse.value = 0; chev.value = 0;
    if (state === 'ready') pulse.value = withRepeat(withTiming(1, { duration: 420, easing: Easing.inOut(Easing.sin) }), -1, true);
    // flash starts on the shift event itself, like the buzz: bright first, then ~5 Hz
    if (state === 'shift' || state === 'overRev') pulse.value = withRepeat(withSequence(withTiming(1, { duration: 0 }), withTiming(0, { duration: 110 }), withTiming(1, { duration: 80 })), -1, false);
    if (state === 'down') chev.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.linear }), -1, false);
  }, [state]);

  const H = height, W = width;
  const top = useDerivedValue(() => H * (1 - lvl.value));
  const fillH = useDerivedValue(() => H * lvl.value);
  // colour stops: top edge and base, from the level (FILL thresholds shared with the tests)
  const edge = useDerivedValue(() => {
    if (mode.value === 1) return '#2EE6A0';
    if (mode.value === 2) return '#FF3B30';
    if (mode.value === 3) return '#67E8F9';
    return interpolateColor(lvl.value, [0, FILL.charge, FILL.build, FILL.ready, 1], ['#10B981', '#22C88A', '#F5B400', '#FF7A1A', '#FF3B2F']);
  });
  const base = useDerivedValue(() => {
    if (mode.value === 1) return '#0EA371';
    if (mode.value === 2) return '#B3001B';
    if (mode.value === 3) return '#0891B2';
    return interpolateColor(lvl.value, [0, FILL.build, FILL.ready, 1], ['#059669', '#0E9F6E', '#F08A12', '#F07A12']);
  });
  const colors = useDerivedValue(() => [edge.value, base.value]);
  const start = useDerivedValue(() => vec(0, top.value));
  const end = vec(0, H);
  // leading edge: bright line + soft bloom above it; breathes in Get Ready
  const edgeY = useDerivedValue(() => top.value - 1.5);
  const bloomY = useDerivedValue(() => top.value - 34);
  const bloomOpacity = useDerivedValue(() => (mode.value === 3 || lvl.value <= 0.001 ? 0 : 0.55 + 0.45 * (mode.value === 0 ? pulse.value : 0)));
  const bloomColors = useDerivedValue(() => ['rgba(0,0,0,0)', edge.value]);
  const bloomStart = useDerivedValue(() => vec(0, top.value - 34));
  const bloomEnd = useDerivedValue(() => vec(0, top.value + 2));
  const fillOpacity = useDerivedValue(() => (mode.value === 1 || mode.value === 2 ? 0.72 + 0.28 * pulse.value : 1) * (dim ? 0.72 : 1));
  const flashOpacity = useDerivedValue(() => (mode.value === 1 || mode.value === 2 ? 0.22 * pulse.value : 0));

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
  const chevOpacity = useDerivedValue(() => (mode.value === 3 ? 0.85 - 0.6 * chev.value : 0));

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
