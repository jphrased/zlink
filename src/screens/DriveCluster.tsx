/** Portrait Drive-only instruments. Gauge geometry is live SVG, not artwork or a static screenshot.
 * Motion is limited to decorative speed echoes and throttle energy, never the numbers, labels, or controls. */
import React, { memo, useEffect, useId } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Pattern, Polygon, Rect, Stop, Text as SvgText } from 'react-native-svg';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { C, F, themed } from '../ui/theme';
import { fmt, type Units } from '../ui/units';
import { ARC, DRIVE_RPM_MAX, DRIVE_SEGMENTS, arcPath, clamp01, drivePowerEffects, pointOnArc, rpmFraction, rpmRemaining, segmentFill, shiftLedCount, thermalFill } from '../ui/driveCluster';
import type { ShiftStage } from '../../packages/telemetry-core/src/shiftLight';

export type Thermal = { key: string; label: string; c: number | null; hot: number; cold?: boolean };
export type ClusterReadings = {
  speedKmh: number | null; rpm: number | null; gear: string; throttle: number | null;
  throttleLabel: 'THROTTLE' | 'PEDAL'; gLon: number | null; target: number; activeTarget: number | null;
  stage: ShiftStage; shiftFill: number; sim: boolean; phone: boolean; recording: boolean; thermal: Thermal[];
  effects: boolean; warning: boolean; neutral: boolean;
};
export type DriveClusterProps = {
  width: number; units: Units; r: ClusterReadings; onSheet: (k: string) => void; onCoach?: () => void;
  onBookmark: () => void; onMark: () => void; bookmarked: boolean; marked: boolean; shiftGuide?: React.ReactNode;
};

const TICKS = [0, 1000, 2000, 3000, 4000, 5000, 6000, DRIVE_RPM_MAX];
const MINOR_TICKS = Array.from({ length: 34 }, (_, i) => (i + 1) * 200).filter((rpm) => rpm < DRIVE_RPM_MAX && rpm % 1000 !== 0);
const SEGMENTS = Array.from({ length: DRIVE_SEGMENTS }, (_, i) => ({ i, from: i / DRIVE_SEGMENTS, to: (i + 0.86) / DRIVE_SEGMENTS }));
const fmtN = (v: number) => Math.round(v).toLocaleString('en-US');

const anglePoint = (angle: number, radius: number) => ({ x: 48 + Math.cos(angle) * radius, y: 45 + Math.sin(angle) * radius });
function tempArc(frac: number, radius = 35) {
  const a = anglePoint(Math.PI, radius), b = anglePoint(Math.PI + Math.PI * clamp01(frac), radius);
  return `M ${a.x} ${a.y} A ${radius} ${radius} 0 0 1 ${b.x} ${b.y}`;
}
const framePath = 'M 8 1 H 112 L 119 8 V 47 L 112 54 H 8 L 1 47 V 8 Z';
const widePath = 'M 12 1 H 348 L 359 12 V 43 L 348 54 H 12 L 1 43 V 12 Z';
const vitalPath = 'M 10 1 H 110 Q 119 1 119 10 V 45 Q 119 54 110 54 H 10 Q 1 54 1 45 V 10 Q 1 1 10 1 Z';
const gearPath = 'M 10 1 H 28 L 34 7 H 64 L 70 1 H 88 L 97 10 V 30 L 92 36 V 76 L 97 82 V 108 L 88 117 H 70 L 64 111 H 34 L 28 117 H 10 L 1 108 V 82 L 6 76 V 36 L 1 30 V 10 Z';

/** Shared mechanical panel treatment. Gradients are UI surfaces, not a baked gauge image. */
export const Bevel = memo(function Bevel({ color, active = true, kind = 'panel' }: { color: string; active?: boolean; kind?: 'panel' | 'gear' | 'tab' | 'wide' | 'vital' | 'button' }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const surface = `surface${uid}`, edge = `edge${uid}`, brushed = `brushed${uid}`;
  const path = kind === 'gear' ? gearPath : kind === 'tab' ? 'M 10 1 H 119 L 109 54 H 1 Z' : kind === 'wide' ? widePath : kind === 'vital' || kind === 'button' ? vitalPath : framePath;
  const box = kind === 'gear' ? '0 0 98 118' : kind === 'wide' ? '0 0 360 55' : '0 0 120 55';
  const strong = kind === 'wide' || kind === 'button' || kind === 'tab';
  return <Svg pointerEvents="none" width="100%" height="100%" viewBox={box} preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
    <Defs>
      <LinearGradient id={surface} x1="0%" y1="0%" x2="0%" y2="100%">
        <Stop offset="0" stopColor={active ? color : C.dim} stopOpacity={active ? 0.30 : 0.075}/>
        <Stop offset="0.37" stopColor={C.bg} stopOpacity={0.96}/><Stop offset="0.76" stopColor={C.bg} stopOpacity={0.96}/>
        <Stop offset="1" stopColor={active ? color : C.dim} stopOpacity={0.08}/>
      </LinearGradient>
      <LinearGradient id={edge} x1="0%" y1="0%" x2="100%" y2="100%">
        <Stop offset="0" stopColor={C.text} stopOpacity={active ? 0.58 : 0.28}/>
        <Stop offset="0.4" stopColor={color} stopOpacity={active ? 0.95 : 0.22}/>
        <Stop offset="0.72" stopColor={C.dim} stopOpacity={0.54}/>
        <Stop offset="1" stopColor={color} stopOpacity={active ? 0.86 : 0.25}/>
      </LinearGradient>
      <Pattern id={brushed} patternUnits="userSpaceOnUse" width={6} height={6} patternTransform="rotate(35)"><Rect width={2} height={6} fill={C.text} opacity={0.08}/></Pattern>
    </Defs>
    <Path d={path} fill={`url(#${surface})`} stroke={`url(#${edge})`} strokeWidth={kind === 'gear' ? 2.4 : 1.2}/>
    {(kind === 'gear' || kind === 'tab') && <Path d={path} fill={`url(#${brushed})`} opacity={0.28}/>}
    <Path d={path} fill="none" stroke={active ? color : C.dim} strokeOpacity={active ? 0.15 : 0.07} strokeWidth={kind === 'gear' ? 9 : strong ? 5.5 : 4}/>
    <Path d={path} fill="none" stroke={C.text} strokeOpacity={active ? 0.2 : 0.12} strokeWidth={kind === 'gear' ? 5.2 : 2.7}/>
    <Path d={path} fill="none" stroke={active ? color : C.dim} strokeOpacity={active ? (strong ? 0.95 : 0.66) : 0.42} strokeWidth={kind === 'gear' ? 1.2 : 0.85}/>
    {strong && active && <Path d={kind === 'wide' ? 'M 22 4 H 338 M 22 51 H 338' : kind === 'tab' ? 'M 7 50 H 108' : 'M 12 4 H 108 M 12 51 H 108'} stroke={color} strokeOpacity={0.92} strokeWidth={1.5} strokeLinecap="round"/>}
    {kind === 'vital' && active && <Path d="M 11 4 H 56 M 64 51 H 108" stroke={color} strokeOpacity={0.8} strokeWidth={1.2} strokeLinecap="round"/>}
    {kind === 'gear' && active && <G><Path d="M 5 40 V 72 M 93 40 V 72" stroke={color} strokeWidth={2.8} strokeLinecap="round"/><Path d="M 36 9 H 62 M 36 109 H 62" stroke={color} strokeWidth={3.2} strokeLinecap="round"/></G>}

  </Svg>;
});

const Tach = memo(function Tach({ rpm, target, stage, fill }: { rpm: number | null; target: number; stage: ShiftStage; fill: number }) {
  const level = rpmFraction(rpm);
  const targetF = rpmFraction(target);
  const marker = pointOnArc(targetF, ARC.radius + 18), inner = pointOnArc(targetF, ARC.radius - 18);
  const currentOuter = pointOnArc(level, ARC.radius + 17), currentInner = pointOnArc(level, ARC.radius - 19);
  const lamps = shiftLedCount(stage, fill, rpm);
  const colors = C;
  const active = stage === 'overRev' ? colors.hot : stage === 'ready' ? colors.warn : stage === 'shift' ? colors.hot : colors.accent;
  return (
    <Svg pointerEvents="none" width="100%" height="100%" viewBox="0 0 360 300" style={StyleSheet.absoluteFill}>
      <Defs>
        <LinearGradient id="tachBezel" x1="0%" y1="100%" x2="100%" y2="0%">
          <Stop offset="0" stopColor={colors.accent} stopOpacity={0.65}/>
          <Stop offset="0.48" stopColor={colors.accent2} stopOpacity={0.86}/>
          <Stop offset="1" stopColor={colors.dim} stopOpacity={0.25}/>
        </LinearGradient>
        <LinearGradient id="tachLive" x1="0%" y1="100%" x2="100%" y2="0%">
          <Stop offset="0" stopColor={active} stopOpacity={0.74}/>
          <Stop offset="1" stopColor={active} stopOpacity={1}/>
        </LinearGradient>
        <LinearGradient id="tachFrame" x1="0%" y1="0%" x2="100%" y2="100%">
          <Stop offset="0" stopColor={colors.accent} stopOpacity={0.25}/>
          <Stop offset="0.6" stopColor={colors.panel2}/>
          <Stop offset="1" stopColor={colors.dim} stopOpacity={0.12}/>
        </LinearGradient>
        <Pattern id="hex" patternUnits="userSpaceOnUse" width={24} height={42}><Path d="M 12 0 L 24 7 V 21 L 12 28 L 0 21 V 7 Z M 0 21 L 12 28 V 42 M 24 21 L 12 28" fill="none" stroke={colors.accent} strokeOpacity={0.06} strokeWidth={0.7}/></Pattern>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#hex)" opacity={0.37}/>
      {/* mechanical arcs: a dark rail, lit rim, segment track, and distinct inner edge */}
      <Path d={arcPath(0, 1, ARC.radius + 11)} stroke="url(#tachFrame)" strokeWidth={43} fill="none"/>
      <Path d={arcPath(0, 1, ARC.radius + 40)} stroke="url(#tachBezel)" strokeWidth={3} fill="none"/>
      <Path d={arcPath(0, 1, ARC.radius + 39)} stroke={colors.accent} strokeOpacity={0.13} strokeWidth={7} fill="none"/>
      <Path d={arcPath(0.06, 0.76, ARC.radius + 40)} stroke={colors.accent} strokeOpacity={rpm == null ? 0.12 : 0.25} strokeWidth={10} fill="none"/>
      <Path d={arcPath(0.06, 0.76, ARC.radius + 40)} stroke={colors.accent2} strokeOpacity={rpm == null ? 0.25 : 0.9} strokeWidth={1.5} fill="none"/>
      <Path d={arcPath(0, 1, ARC.radius - 22)} stroke={colors.dim} strokeOpacity={0.34} strokeWidth={2} fill="none"/>
      {SEGMENTS.map(({ i, from, to }) => {
        const amount = segmentFill(level, i, DRIVE_SEGMENTS);
        const zone = from >= 0.92 ? colors.hot : from >= Math.max(0.72, targetF - 0.18) ? colors.warn : colors.accent;
        return <G key={i}>
          <Path d={arcPath(from, to)} fill="none" stroke={zone} strokeOpacity={from >= 0.72 ? 0.17 : 0.14} strokeWidth={25}/>
          {amount > 0 && <G>
            <Path d={arcPath(from, from + (to - from) * amount)} fill="none" stroke={zone === colors.accent ? 'url(#tachLive)' : zone} strokeWidth={25}/>
            <Path d={arcPath(from, from + (to - from) * amount, ARC.radius + 12)} fill="none" stroke={zone === colors.accent ? colors.accent2 : zone} strokeWidth={1.7}/>
            <Path d={arcPath(from, from + (to - from) * amount, ARC.radius - 12)} fill="none" stroke={zone === colors.accent ? colors.accent2 : zone} opacity={0.8} strokeWidth={1.2}/>
          </G>}
        </G>;
      })}
      {MINOR_TICKS.map((v) => {
        const a = pointOnArc(rpmFraction(v), ARC.radius + 15), b = pointOnArc(rpmFraction(v), ARC.radius + 21);
        return <Line key={v} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={colors.dim} strokeOpacity={0.75} strokeWidth={0.85}/>;
      })}
      {TICKS.map((v) => {
        const a = pointOnArc(rpmFraction(v), ARC.radius + 14), b = pointOnArc(rpmFraction(v), ARC.radius + 23), p = pointOnArc(rpmFraction(v), ARC.radius + 32);
        return <G key={v}>
          <Line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={v === DRIVE_RPM_MAX ? colors.hot : colors.text} strokeWidth={1.65}/>
          <SvgText x={p.x} y={p.y + 4} fill={v === DRIVE_RPM_MAX ? colors.hot : colors.text} fontSize={13} fontFamily={F.label} textAnchor="middle">{v / 1000}</SvgText>
        </G>;
      })}
      <SvgText x={246} y={87} fill={colors.dim} fontSize={9} fontFamily={F.label} textAnchor="end">×1000 RPM</SvgText>
      {/* Amber target is a configured marker; white leading edge only for measured RPM. */}
      {target > 0 && <Line x1={marker.x} y1={marker.y} x2={inner.x} y2={inner.y} stroke={colors.warn} strokeOpacity={0.18} strokeWidth={9} strokeLinecap="round"/>}
      {target > 0 && <Line x1={marker.x} y1={marker.y} x2={inner.x} y2={inner.y} stroke={colors.warn} strokeWidth={3.5} strokeLinecap="round"/>}
      {rpm != null && rpm > 0 && <Line x1={currentOuter.x} y1={currentOuter.y} x2={currentInner.x} y2={currentInner.y} stroke={colors.accent2} strokeOpacity={0.30} strokeWidth={9} strokeLinecap="round"/>}
      {rpm != null && rpm > 0 && <Line x1={currentOuter.x} y1={currentOuter.y} x2={currentInner.x} y2={currentInner.y} stroke={colors.text} strokeWidth={3} strokeLinecap="round"/>}
      <Path d="M 114 34 L 122 20 L 236 1 L 249 10 L 254 15" stroke={colors.dim} strokeOpacity={0.45} strokeWidth={2} fill="none"/>
      {Array.from({ length: 10 }, (_, i) => {
        const x = 131 + i * 11.2, y = 21 - i * 1.35;
        const color = stage === 'overRev' || stage === 'shift' ? colors.hot : stage === 'ready' ? colors.warn : i < 4 ? colors.good : i < 7 ? colors.warn : colors.hot;
        const lit = i < lamps;
        return <G key={i}>
          {lit && <Circle cx={x} cy={y} r={6.4} fill={color} opacity={0.2}/>}
          <Circle cx={x} cy={y} r={3.8} fill={color} fillOpacity={lit ? 1 : 0.13} stroke={color} strokeOpacity={lit ? 1 : 0.34} strokeWidth={1}/>
          {lit && <Circle cx={x-0.8} cy={y-0.9} r={1.45} fill={colors.text} opacity={0.85}/>}
        </G>;
      })}
    </Svg>
  );
});

function SpeedEcho({ rattle, heat, sim }: { rattle: boolean; heat: number; sim: boolean }) {
  const move = useSharedValue(0);
  useEffect(() => {
    cancelAnimation(move);
    move.value = 0;
    if (rattle) {
      const px = sim ? 2.5 : 1.2;
      move.value = withSequence(withTiming(px, { duration: 45 }), withTiming(-px, { duration: 48 }), withTiming(px * 0.5, { duration: 50 }), withTiming(0, { duration: 120, easing: Easing.out(Easing.quad) }));
    }
    return () => cancelAnimation(move);
  }, [rattle, sim, move]);
  const motion = useAnimatedStyle(() => ({ transform: [{ translateX: move.value }] }));
  if (!heat && !rattle) return null;
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, motion, { opacity: 0.18 + heat * 0.38 }]}>
    <Svg width="100%" height="100%" viewBox="0 0 150 85">
      <Path d="M 2 22 H 80 M 0 40 H 111 M 15 62 H 92" stroke={C.accent} strokeWidth={2.2} strokeLinecap="round" opacity={0.72}/>
      <Path d="M 1 28 H 51 M 8 48 H 59" stroke={C.accent2} strokeWidth={0.9}/>
    </Svg>
  </Animated.View>;
}

/** Throttle flames are bounded accent silhouettes, not flashes; they never obscure the measured bar or readout. */
function ThrottleMeter({ value, heat }: { value: number | null; heat: number }) {
  const level = value == null ? 0 : clamp01(value / 100);
  const flicker = useSharedValue(0);
  const heating = heat > 0;
  useEffect(() => {
    cancelAnimation(flicker);
    flicker.value = 0;
    if (heating) flicker.value = withRepeat(withTiming(1, { duration: 420, easing: Easing.inOut(Easing.quad) }), -1, true);
    return () => cancelAnimation(flicker);
  }, [heating, flicker]);
  const drift = useAnimatedStyle(() => ({ transform: [{ translateY: -1.4 * flicker.value }, { translateX: 1.2 * flicker.value }] }));
  return <View pointerEvents="none" style={{ height: 26 }}>
    {heating && <Animated.View style={[StyleSheet.absoluteFill, drift]}>
      <Svg width="100%" height="100%" viewBox="0 0 195 26">
        <Defs><LinearGradient id="energy" x1="0%" y1="100%" x2="0%" y2="0%"><Stop offset="0" stopColor={C.accent}/><Stop offset="0.6" stopColor={C.accent2}/><Stop offset="1" stopColor={C.accent2} stopOpacity={0.2}/></LinearGradient></Defs>
        <G opacity={Math.min(0.85, heat * 0.85)}>
          {Array.from({ length: 4 }, (_, i) => {
            const x = 15 + i * 39;
            return <Path key={i} d={`M ${x} 12 Q ${x + 1} 5 ${x + 12} 0 Q ${x + 9} 6 ${x + 18} 2 Q ${x + 18} 8 ${x + 31} 9 Z`} fill="url(#energy)"/>;
          })}
        </G>
      </Svg>
    </Animated.View>}
    <Svg pointerEvents="none" width="100%" height={26} viewBox="0 0 195 26">
    <Defs><LinearGradient id="throttle" x1="0%" y1="0%" x2="100%" y2="0%"><Stop offset="0" stopColor={C.accent}/><Stop offset="1" stopColor={C.accent2}/></LinearGradient></Defs>
    <Path d="M 9 8 H 193 L 184 25 H 1 Z" fill={C.panel2} stroke={C.dim} strokeOpacity={0.48} strokeWidth={1.4}/>
    {Array.from({ length: 17 }, (_, i) => {
      const x = 10 + i * 10.55, f = segmentFill(level, i, 17);
      return <G key={i}>
        <Polygon points={`${x},10 ${x + 8.5},10 ${x + 3},23 ${x - 5.5},23`} fill={C.dim} opacity={0.14}/>
        {f > 0 && <Polygon points={`${x},10 ${x + 8.5*f},10 ${x - 5.5 + 8.5*f},23 ${x - 5.5},23`} fill="url(#throttle)"/>}
      </G>;
    })}
  </Svg></View>;
}

function TempIcon({ k, color }: { k: string; color: string }) {
  return <Svg pointerEvents="none" width={24} height={23} viewBox="0 0 24 24">
    {k === 'oil' ? <Path d="M 2 9 H 6 L 8 11 H 15 L 19 7 L 22 8 L 17 17 H 7 Z M 9 8 V 5 H 14 M 12 5 V 9 M 19 18 Q 19 21 21 21 Q 23 21 22 18" fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round"/>
    : k === 'coolant' ? <Path d="M 10 14 V 3 Q 13 0 16 3 V 14 A 4 4 0 1 1 10 14 M 13 6 V 16 M 17 6 H 20 M 17 10 H 20 M 2 22 Q 5 18 8 22 T 14 22 T 20 22" fill="none" stroke={color} strokeWidth={1.55} strokeLinecap="round"/>
    : <Path d="M 2 8 H 15 Q 21 8 19 4 Q 16 1 13 5 M 2 13 H 20 Q 23 13 22 16 Q 21 19 18 17 M 2 18 H 11 Q 15 18 15 21" fill="none" stroke={color} strokeWidth={1.7} strokeLinecap="round"/>}
  </Svg>;
}

const VitalGauge = memo(function VitalGauge({ t, units, onSheet }: { t: Thermal; units: Units; onSheet: (k: string) => void }) {
  const d = useStyle();
  const available = t.c != null;
  const hot = available && t.c! > t.hot;
  const color = !available ? C.faint : hot ? C.hot : t.cold ? C.warn : C.accent;
  const f = thermalFill(t.c, t.hot);
  const markA = anglePoint(Math.PI + Math.PI * f, 39), markB = anglePoint(Math.PI + Math.PI * f, 30);
  const num = available ? String(Math.round(fmt.temp(t.c!, units))) : '--';
  return <Pressable onPress={() => onSheet(t.key)} style={d.vital} accessibilityLabel={`${t.label} ${num} ${fmt.tempUnit(units)}${hot ? ', above threshold' : t.cold ? ', warming up' : ''}`}>
    <Bevel color={color} active={available}/>
    <Text style={d.vitalLabel} numberOfLines={1} adjustsFontSizeToFit>{t.label}</Text>
    <Text style={[d.vitalStatus, { color }]} numberOfLines={1}>{!available ? 'NO SIGNAL' : hot ? 'ABOVE LIMIT' : t.cold ? 'WARMING UP' : 'BELOW LIMIT'}</Text>
    <View style={d.thermalGraphic}>
      <Svg width="100%" height="100%" viewBox="0 0 96 48">
        <Path d={tempArc(1)} fill="none" stroke={C.dim} strokeOpacity={0.23} strokeWidth={5} strokeLinecap="round"/>
        {available && f > 0 && <G><Path d={tempArc(f)} fill="none" stroke={color} strokeWidth={10} strokeOpacity={0.17} strokeLinecap="round"/><Path d={tempArc(f)} fill="none" stroke={color} strokeWidth={5} strokeLinecap="round"/><Path d={tempArc(f, 32)} fill="none" stroke={color} strokeWidth={1.2} strokeOpacity={0.85} strokeLinecap="round"/><Path d={tempArc(f, 37)} fill="none" stroke={C.text} strokeWidth={0.9} strokeOpacity={0.65} strokeLinecap="round"/></G>}
        {available && <Line x1={markA.x} y1={markA.y} x2={markB.x} y2={markB.y} stroke={color} strokeWidth={2.4} strokeLinecap="round"/>}
      </Svg>
      <View pointerEvents="none" style={d.thermalIcon}><TempIcon k={t.key} color={color}/></View>
    </View>
    <Text style={[d.vitalValue, { color: available ? C.text : C.faint }]} numberOfLines={1} adjustsFontSizeToFit>{num}<Text style={d.vitalUnit}> {fmt.tempUnit(units)}</Text></Text>
  </Pressable>;
});

export function DriveCluster({ width, units, r, onSheet, onCoach, onBookmark, onMark, bookmarked, marked, shiftGuide }: DriveClusterProps) {
  const d = useStyle();
  const reduced = useReducedMotion();
  const active = r.rpm != null && r.activeTarget != null;
  const remain = rpmRemaining(r.rpm, r.activeTarget);
  const targetText = fmtN(r.activeTarget ?? r.target);
  const fx = drivePowerEffects({ enabled: r.effects, reduced, speedKmh: r.speedKmh, rpm: r.rpm, throttle: r.throttle, gLon: r.gLon, stage: r.stage, warning: r.warning });
  const speed = r.speedKmh == null ? '--' : String(Math.round(fmt.speed(r.speedKmh, units)));
  const cueText = r.stage === 'overRev' ? 'OVER-REV' : r.stage === 'shift' ? 'SHIFT NOW' : r.stage === 'ready' ? 'GET READY' : active ? 'SHIFT COACH ACTIVE' : r.phone ? 'RPM NEEDS OBD' : 'SHIFT COACH STANDBY';
  const cueColor = r.stage === 'overRev' || r.stage === 'shift' ? C.hot : r.stage === 'ready' ? C.warn : C.accent;
  const scale = width / 360;
  const throttleValue = r.throttle == null ? '--' : `${Math.round(r.throttle)}%`;
  return <View style={{ width }}>
    {r.sim && <Text style={d.demo}>DEMO · SIMULATED</Text>}
    <View style={[d.instruments, { height: 300 * scale }]}>
      <Tach rpm={r.rpm} target={r.activeTarget ?? r.target} stage={r.stage} fill={r.shiftFill}/>
      <Pressable onPress={() => onSheet('speed')} style={[d.speedBox, { left: 9 * scale, top: 5 * scale, width: 127 * scale, height: 83 * scale }]} accessibilityLabel={`Speed ${speed} ${fmt.speedUnit(units)}${r.phone ? ', from GPS' : ''}`}>
        <SpeedEcho rattle={fx.rattle} heat={fx.heat} sim={r.sim}/>
        <Text style={[d.speed, { fontSize: 65 * scale, lineHeight: 68 * scale, color: r.speedKmh == null ? C.faint : C.text, textShadowRadius: r.speedKmh == null ? 0 : 7 }]} numberOfLines={1} adjustsFontSizeToFit>{speed}</Text>
        <Text style={[d.unit, { fontSize: 12 * scale }]}>{fmt.speedUnit(units).toUpperCase()}{r.phone ? ' · GPS' : r.sim ? ' · SIM' : ''}</Text>
      </Pressable>
      <Pressable style={[d.gearBox, { left: 271 * scale, top: 42 * scale, width: 80 * scale, height: 104 * scale }]} onPress={() => onSheet('rpm')} accessibilityLabel={`Gear ${r.gear}`}>
        <Bevel kind="gear" color={C.accent} active={r.gear !== '--'}/>
        <Text style={[d.gearLabel, { fontSize: 10 * scale }]}>GEAR</Text>
        <Text style={[d.gear, { fontSize: 50 * scale, lineHeight: 54 * scale, color: r.gear === '--' ? C.faint : C.text, textShadowRadius: r.gear === '--' ? 0 : 5 }]} numberOfLines={1} adjustsFontSizeToFit>{r.gear}</Text>
        <View style={d.gearDots}>{[0,1,2].map(i => <View key={i} style={[d.gearDot, { backgroundColor: r.gear !== '--' && i < 2 ? C.accent : C.panel2 }]}/>)}</View>
      </Pressable>
      <Pressable onPress={() => onSheet('rpm')} style={[d.rpmBox, { left: 135 * scale, top: 157 * scale, width: 211 * scale }]} accessibilityLabel={`Engine speed ${r.rpm == null ? 'unavailable' : fmtN(r.rpm)} RPM`}>
        <Text style={[d.rpm, { fontSize: 25 * scale, color: r.rpm == null ? C.faint : C.text }]} numberOfLines={1} adjustsFontSizeToFit>{r.rpm == null ? '--' : fmtN(r.rpm)} <Text style={[d.rpmUnit, { fontSize: 14 * scale }]}>RPM</Text></Text>
      </Pressable>
      <View style={[d.target, { left: 143 * scale, top: 191 * scale, width: 208 * scale, height: 42 * scale }]}>
        <Bevel color={C.warn} active={active}/>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          {active && <Svg width={12 * scale} height={12 * scale} viewBox="0 0 16 16" style={{ position: 'relative' }}><Path d="M8 1 15 14 H1 Z" fill={C.warn}/><Path d="M8 5 V9 M8 11 V12" stroke={C.bg} strokeWidth={1.6} strokeLinecap="round"/></Svg>}
          <Text style={[d.targetTitle, { flex: 1, fontSize: 11 * scale, color: active ? C.warn : C.dim }]} numberOfLines={1} adjustsFontSizeToFit>{active ? 'SHIFT TARGET' : 'SHIFT SETTING'}: {targetText} RPM</Text>
        </View>
        <Text style={[d.targetSub, { fontSize: 9 * scale }]} numberOfLines={1}>{remain == null ? 'WAITING FOR LIVE RPM' : `${fmtN(remain)} RPM TO GO`}</Text>
      </View>
      <Pressable onPress={() => onSheet('throttle')} style={[d.throttleBox, { left: 114 * scale, top: 240 * scale, width: 237 * scale }]} accessibilityLabel={`${r.throttleLabel} ${throttleValue}`}>
        <View style={d.throttleLabels}><Text style={d.throttleLabel}>{r.throttleLabel}</Text><Text style={[d.throttleLabel, { color: r.throttle == null ? C.faint : C.text }]}>{throttleValue}</Text></View>
        <ThrottleMeter value={r.throttle} heat={fx.heat}/>
      </Pressable>
    </View>
    <View style={d.status}><Bevel kind="wide" color={cueColor} active={active}/>
      <View style={d.statusRow}><View style={d.statusIcon}><Svg width={21} height={21} viewBox="0 0 24 24"><Path d="M 4 13 V 10 A 8 8 0 0 1 20 10 V 13 M 4 10 H 7 V 16 H 4 Z M 17 10 H 20 V 16 H 17 Z M 17 16 Q 16 20 11 20 M 10 20 H 13" stroke={cueColor} strokeWidth={1.8} fill="none" strokeLinecap="round"/></Svg></View>
      <View style={{ flex: 1, minWidth: 0 }}><Text style={[d.statusTitle, { color: cueColor }]} numberOfLines={1}>{cueText}</Text><Text style={d.statusSub} numberOfLines={1}>{active ? `Target ${targetText} RPM` : r.neutral ? 'No ratio match' : r.rpm != null ? 'Shift target not armed' : 'Waiting for vehicle data'}</Text></View></View>
      {shiftGuide}
    </View>
    {onCoach && <Pressable onPress={onCoach} style={d.coach} accessibilityLabel="Open the full-screen Coach"><Bevel kind="wide" color={C.accent}/>
      <Svg width={19} height={20} style={{ position: 'relative' }} viewBox="0 0 24 24"><Path d="M12 19V5M6 11l6-6 6 6" stroke={C.accent2} strokeWidth={2.6} fill="none" strokeLinecap="round" strokeLinejoin="round"/></Svg>
      <Text style={d.coachText} numberOfLines={1} adjustsFontSizeToFit>OPEN FULL SCREEN SHIFT COACH</Text>
    </Pressable>}
    <View style={d.vitals}>{r.thermal.map(t => <VitalGauge key={t.key} t={t} units={units} onSheet={onSheet}/>)}</View>
    <View style={d.actions}>
      <Pressable onPress={onBookmark} style={d.action} accessibilityLabel={r.recording ? 'Bookmark this moment' : 'Bookmark (needs a recording trip)'}><Bevel kind="button" color={C.warn} active={r.recording}/>
        <Svg width={15} height={17} style={{ position: 'relative' }} viewBox="0 0 16 18"><Path d="M3 1H13V16L8 12 3 16Z" fill={r.recording ? C.warn : C.faint}/></Svg>
        <Text style={[d.actionText, { color: r.recording ? C.warn : C.faint }]} numberOfLines={1} adjustsFontSizeToFit>{bookmarked ? r.recording ? 'BOOKMARKED' : 'NOT RECORDING' : 'BOOKMARK'}</Text>
      </Pressable>
      <Pressable onPress={onMark} style={d.action} accessibilityLabel="Mark issue in the drive black box"><Bevel kind="button" color={C.hot}/>
        <Svg width={15} height={17} style={{ position: 'relative' }} viewBox="0 0 16 18"><Path d="M3 17V1L14 3 14 10 3 8" fill={C.hot}/></Svg>
        <Text style={[d.actionText, { color: C.hot }]} numberOfLines={1}>{marked ? 'LOGGED' : 'MARK ISSUE'}</Text>
      </Pressable>
    </View>
  </View>;
}

const useStyle = themed(() => StyleSheet.create({
  demo: { fontFamily: F.label, color: C.warn, fontSize: 9, letterSpacing: 0.8, marginTop: 4, alignSelf: 'flex-end' },
  instruments: { position: 'relative', marginTop: 6 },
  speedBox: { position: 'absolute', justifyContent: 'center' },
  speed: { fontFamily: F.headItalic, fontVariant: ['tabular-nums'], letterSpacing: -1.5, textShadowColor: 'rgba(56,189,248,0.55)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 7 },
  unit: { color: C.dim, fontFamily: F.head, letterSpacing: 1.1, marginLeft: 4 },
  gearBox: { position: 'absolute', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  gearLabel: { color: C.dim, fontFamily: F.head, letterSpacing: 1.6 },
  gear: { fontFamily: F.headItalic, fontVariant: ['tabular-nums'], textShadowColor: 'rgba(56,189,248,0.45)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 5 },
  gearDots: { flexDirection: 'row', gap: 3, marginTop: 3 },
  gearDot: { height: 3, width: 8, borderRadius: 2 },
  rpmBox: { position: 'absolute' },
  rpm: { color: C.text, fontFamily: F.headItalic, fontVariant: ['tabular-nums'] },
  rpmUnit: { color: C.dim, fontFamily: F.headItalic },
  target: { position: 'absolute', justifyContent: 'center', paddingHorizontal: 9 },
  targetTitle: { color: C.warn, fontFamily: F.head, letterSpacing: 0.3 },
  targetSub: { color: C.dim, fontFamily: F.label, marginTop: 1 },
  throttleBox: { position: 'absolute' },
  throttleLabels: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 3 },
  throttleLabel: { color: C.dim, fontFamily: F.head, fontSize: 11, letterSpacing: 0.8 },
  status: { minHeight: 44, paddingVertical: 6, paddingHorizontal: 11, marginTop: 2 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  statusIcon: { width: 29, alignItems: 'center', justifyContent: 'center', borderRightWidth: 1, borderRightColor: C.line },
  statusTitle: { color: C.text, fontFamily: F.head, fontSize: 11.5, letterSpacing: 0.8 },
  statusSub: { color: C.dim, fontFamily: F.label, fontSize: 10 },
  coach: { minHeight: 48, marginTop: 10, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  coachText: { fontFamily: F.head, color: C.text, fontSize: 13, letterSpacing: 0.35, flexShrink: 1 },
  vitals: { flexDirection: 'row', gap: 7, marginTop: 10 },
  vital: { flex: 1, minWidth: 0, paddingVertical: 7, paddingHorizontal: 7, alignItems: 'center' },
  vitalLabel: { alignSelf: 'stretch', color: C.text, fontFamily: F.head, fontSize: 11, letterSpacing: 0.4 },
  vitalStatus: { alignSelf: 'stretch', fontFamily: F.label, fontSize: 8.5 },
  thermalGraphic: { height: 49, width: '100%', maxWidth: 109, marginTop: 3, position: 'relative' },
  thermalIcon: { position: 'absolute', left: 0, right: 0, bottom: 6, alignItems: 'center' },
  vitalValue: { fontSize: 21, fontFamily: F.head, fontVariant: ['tabular-nums'], marginTop: 0 },
  vitalUnit: { fontSize: 10.5, fontFamily: F.label, color: C.dim },
  actions: { flexDirection: 'row', gap: 9, marginTop: 10 },
  action: { flex: 1, minHeight: 44, paddingHorizontal: 9, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 7 },
  actionText: { fontFamily: F.head, fontSize: 13, letterSpacing: 0.5, flexShrink: 1 },
}));
