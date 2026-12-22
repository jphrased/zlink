/** Portrait Drive-only instruments. Native geometry and material lighting are drawn by Skia.
 * Motion is limited to decorative speed echoes and throttle energy, never the numbers, labels, or controls. */
import React, { memo, useEffect, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { C, F, themed } from '../ui/theme';
import { fmt, type Units } from '../ui/units';
import { drivePowerEffects, gBallPoint, rpmRemaining, thermalFill } from '../ui/driveCluster';
import { DriveLighting } from './DriveLighting';
import { DriveTach } from './DriveTach';
import { DriveThrottle } from './DriveThrottle';
import { DriveThermal } from './DriveThermal';
import { Bevel, driveIce } from './DriveMaterials';
import type { ShiftStage } from '../../packages/telemetry-core/src/shiftLight';

export type Thermal = { key: string; label: string; c: number | null; hot: number; cold?: boolean };
export type ClusterReadings = {
  speedKmh: number | null; rpm: number | null; gear: string; throttle: number | null;
  throttleLabel: 'THROTTLE' | 'PEDAL'; gLon: number | null; gLat: number | null; target: number; activeTarget: number | null;
  stage: ShiftStage; shiftFill: number; sim: boolean; phone: boolean; recording: boolean; thermal: Thermal[];
  effects: boolean; warning: boolean; neutral: boolean;
};
export type DriveClusterProps = {
  width: number; units: Units; r: ClusterReadings; onSheet: (k: string) => void; onCoach?: () => void;
  onBookmark: () => void; onMark: () => void; bookmarked: boolean; marked: boolean; shiftGuide?: React.ReactNode;
};

const fmtN = (v: number) => Math.round(v).toLocaleString('en-US');

function SpeedEcho({ rattle, heat, sim, enabled }: { rattle: boolean; heat: number; sim: boolean; enabled: boolean }) {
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
  if (!enabled) return null;
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, motion, { opacity: 0.28 + heat * 0.48 }]}>
    <Svg width="100%" height="100%" viewBox="0 0 150 85">
      <Defs><LinearGradient id="speedStreak" x1="0%" y1="0%" x2="100%" y2="0%"><Stop offset="0" stopColor={driveIce()} stopOpacity={0}/><Stop offset=".72" stopColor={driveIce()} stopOpacity={.8}/><Stop offset="1" stopColor={driveIce()} stopOpacity={0}/></LinearGradient></Defs>
      <Path d="M 0 22 H 110 M 0 40 H 130 M 5 57 H 103" stroke="url(#speedStreak)" strokeWidth={3.3} strokeLinecap="round"/>
      <Path d="M 1 28 H 89 M 8 48 H 118" stroke="url(#speedStreak)" strokeWidth={1.2}/>
    </Svg>
  </Animated.View>;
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
  const color = !available ? C.faint : hot ? C.hot : t.cold ? C.warn : t.key === 'coolant' && C.bg !== '#EEF2F7' ? '#6FDFD7' : driveIce();
  const f = thermalFill(t.c, t.hot);
  const num = available ? String(Math.round(fmt.temp(t.c!, units))) : '--';
  return <Pressable onPress={() => onSheet(t.key)} style={d.vital} accessibilityLabel={`${t.label} ${num} ${fmt.tempUnit(units)}${hot ? ', above threshold' : t.cold ? ', warming up' : ''}`}>
    <Bevel kind="vital" color={color} active={available}/>
    <Text style={d.vitalLabel} numberOfLines={1} adjustsFontSizeToFit>{t.label}</Text>
    <Text style={[d.vitalStatus, { color }]} numberOfLines={1}>{!available ? 'NO SIGNAL' : hot ? 'ABOVE LIMIT' : t.cold ? 'WARMING UP' : 'BELOW LIMIT'}</Text>
    <View style={d.thermalGraphic}>
      <DriveThermal available={available} f={f} color={color}/>
      <View pointerEvents="none" style={d.thermalIcon}><TempIcon k={t.key} color={color}/></View>
    </View>
    <Text style={[d.vitalValue, { color: available ? C.text : C.faint }]} numberOfLines={1} adjustsFontSizeToFit>{num}<Text style={d.vitalUnit}> {fmt.tempUnit(units)}</Text></Text>
  </Pressable>;
});

function GForceReticle({lat,lon}: {lat:number|null;lon:number|null}) {
  const p=gBallPoint(lat,lon,19);
  const color=driveIce();
  return <View accessible accessibilityLabel={p ? `G force lateral ${lat!.toFixed(2)}, longitudinal ${lon!.toFixed(2)}` : 'G force unavailable'} pointerEvents="none" style={{flex:1}}>
    <Svg width="100%" height="100%" viewBox="0 0 52 52">
      <Defs><RadialGradient id="gReticleGlow"><Stop offset="0" stopColor={color} stopOpacity={p?.20:0}/><Stop offset="1" stopColor={color} stopOpacity={0}/></RadialGradient></Defs>
      <Circle cx={26} cy={26} r={26} fill="url(#gReticleGlow)"/>
      <Circle cx={26} cy={26} r={24} fill="none" stroke={p?color:C.faint} strokeOpacity={.75} strokeWidth={.9}/>
      <Circle cx={26} cy={26} r={14} fill="none" stroke={color} strokeOpacity={.19} strokeWidth={.8}/>
      <Line x1={2} y1={26} x2={50} y2={26} stroke={color} strokeOpacity={.3} strokeWidth={.8}/><Line x1={26} y1={2} x2={26} y2={50} stroke={color} strokeOpacity={.3} strokeWidth={.8}/>
      {p&&<><Circle cx={26+p.x} cy={26+p.y} r={8} fill={color} opacity={.19}/><Circle cx={26+p.x} cy={26+p.y} r={4.3} fill={color}/></>}
    </Svg>
  </View>;
}

function CoachChevrons() {
  return <Svg pointerEvents="none" width={23} height={30} style={{position:'relative'}} viewBox="0 0 24 32"><Path d="M2 10 12 2 22 10 V15 L12 7 2 15Z M2 19 12 11 22 19 V24 L12 16 2 24Z M2 28 12 20 22 28 V32 L12 24 2 32Z" fill={driveIce()} opacity={.63}/></Svg>;
}

export function DriveCluster({ width, units, r, onSheet, onCoach, onBookmark, onMark, bookmarked, marked, shiftGuide }: DriveClusterProps) {
  const d = useStyle();
  const initialReduced = useReducedMotion();
  const [reduced, setReduced] = useState(initialReduced);
  useEffect(() => {
    let active = true;
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    AccessibilityInfo.isReduceMotionEnabled().then(value => { if (active) setReduced(value); }).catch(() => undefined);
    return () => { active = false; sub.remove(); };
  }, []);
  const oilCold = r.thermal.some(t=>t.key==='oil'&&t.cold);
  const active = r.rpm != null && r.activeTarget != null;
  const remain = rpmRemaining(r.rpm, r.activeTarget);
  const targetText = fmtN(r.activeTarget ?? r.target);
  const fx = drivePowerEffects({ enabled: r.effects, reduced, speedKmh: r.speedKmh, rpm: r.rpm, throttle: r.throttle, gLon: r.gLon, stage: r.stage, warning: r.warning || r.neutral || oilCold || r.gear === '--' || r.gear === 'N' });
  const speed = r.speedKmh == null ? '--' : String(Math.round(fmt.speed(r.speedKmh, units)));
  const urgent = r.stage === 'overRev' || r.stage === 'shift' || r.stage === 'ready';
  const cueText = r.stage === 'overRev' ? 'OVER-REV' : r.stage === 'shift' ? 'SHIFT NOW' : r.stage === 'ready' ? 'GET READY' : 'PERSONAL RACE ENGINEER';
  const cueColor = r.stage === 'overRev' || r.stage === 'shift' ? C.hot : r.stage === 'ready' ? C.warn : driveIce();
  const scale = width / 360;
  const throttleValue = r.throttle == null ? '--' : `${Math.round(r.throttle)}%`;
  return <View style={{ width, backgroundColor: C.bg === '#EEF2F7' ? C.bg : '#0A1420' }}>
    {r.sim && <Text style={d.demo}>DEMO · SIMULATED</Text>}
    <View style={[d.instruments, { height: 246 * scale }]}>
      <DriveLighting width={width} height={246*scale} live={r.rpm!=null} night={C.bg!=='#EEF2F7'}/>
      <DriveTach rpm={r.rpm} target={r.activeTarget ?? r.target} stage={r.stage} fill={r.shiftFill}/>
      <Pressable onPress={() => onSheet('speed')} style={[d.speedBox, { left: 14 * scale, top: 10 * scale, width: 110 * scale, height: 76 * scale }]} accessibilityLabel={`Speed ${speed} ${fmt.speedUnit(units)}${r.phone ? ', from GPS' : ''}`}>
        <SpeedEcho rattle={fx.rattle} heat={fx.heat} sim={r.sim} enabled={fx.heat > 0}/>
        <Text style={[d.speed, { fontSize: 57 * scale, lineHeight: 60 * scale, color: r.speedKmh == null ? C.faint : C.text, textShadowRadius: r.speedKmh == null ? 0 : 7 }]} numberOfLines={1} adjustsFontSizeToFit>{speed}</Text>
        <Text style={[d.unit, { fontSize: 12 * scale }]}>{fmt.speedUnit(units).toUpperCase()}{r.phone ? ' · GPS' : r.sim ? ' · SIM' : ''}</Text>
      </Pressable>
      <Pressable style={[d.gearBox, { left: 264 * scale, top: 19 * scale, width: 82 * scale, height: 112 * scale }]} onPress={() => onSheet('rpm')} accessibilityLabel={`Gear ${r.gear}`}>
        <Bevel kind="gear" color={driveIce()} active={r.gear !== '--'}/>
        <Text style={[d.gearLabel, { fontSize: 10 * scale }]}>GEAR</Text>
        <Text style={[d.gear, { fontSize: 53 * scale, lineHeight: 59 * scale, color: r.gear === '--' ? C.faint : C.text, textShadowRadius: r.gear === '--' ? 0 : 5 }]} numberOfLines={1} adjustsFontSizeToFit>{r.gear}</Text>
        <View style={d.gearDots}>{[0,1,2].map(i => <View key={i} style={[d.gearDot, { backgroundColor: r.gear !== '--' && i < 2 ? C.accent : C.panel2 }]}/>)}</View>
      </Pressable>
      <Pressable onPress={() => onSheet('rpm')} style={[d.rpmBox, { left: 68 * scale, top: 128 * scale, width: 137 * scale, height: 24 * scale, transform: [{rotate: '-47deg'}] }]} accessibilityLabel={`Engine speed ${r.rpm == null ? 'unavailable' : fmtN(r.rpm)} RPM`}>
        <Text style={[d.rpm, { fontSize: 21 * scale, color: r.rpm == null ? C.faint : C.text }]} numberOfLines={1} adjustsFontSizeToFit>{r.rpm == null ? '--' : fmtN(r.rpm)} <Text style={[d.rpmUnit, { fontSize: 11 * scale }]}>RPM</Text></Text>
      </Pressable>
      <View style={[d.target, { left: 178 * scale, top: 145 * scale, width: 170 * scale, height: 34 * scale }]}>
        <Bevel color={C.warn} active={active}/>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          {active && <Svg width={12 * scale} height={12 * scale} viewBox="0 0 16 16" style={{ position: 'relative' }}><Path d="M8 1 15 14 H1 Z" fill={C.warn}/><Path d="M8 5 V9 M8 11 V12" stroke={C.bg} strokeWidth={1.6} strokeLinecap="round"/></Svg>}
          <Text style={[d.targetTitle, { flex: 1, fontSize: 10.2 * scale, color: active ? C.warn : C.dim }]} numberOfLines={1} adjustsFontSizeToFit>{active ? 'SHIFT TARGET' : 'SHIFT SETTING'}: {targetText} RPM</Text>
        </View>
        <Text style={[d.targetSub, { fontSize: 8.5 * scale }]} numberOfLines={1}>{remain == null ? 'WAITING FOR LIVE RPM' : `${fmtN(remain)} RPM TO GO`}</Text>
      </View>
      <Pressable onPress={() => onSheet('throttle')} style={[d.throttleBox, { left: 118 * scale, top: 188 * scale, width: 166 * scale }]} accessibilityLabel={`${r.throttleLabel} ${throttleValue}`}>
        <View style={d.throttleLabels}><Text style={d.throttleLabel}>{r.throttleLabel}</Text><Text style={[d.throttleLabel, { color: r.throttle == null ? C.faint : C.text }]}>{throttleValue}</Text></View>
        <DriveThrottle value={r.throttle} heat={fx.heat}/>
      </Pressable>
      <View style={{position:'absolute',left:295*scale,top:182*scale,width:48*scale,height:48*scale}}><GForceReticle lat={r.gLat} lon={r.gLon}/></View>
    </View>
    <View style={d.status}><Bevel kind="status" color={cueColor} active={active}/>
      <View style={d.statusRow}><View style={d.statusIcon}><Svg width={21} height={21} viewBox="0 0 24 24"><Path d="M 4 13 V 10 A 8 8 0 0 1 20 10 V 13 M 4 10 H 7 V 16 H 4 Z M 17 10 H 20 V 16 H 17 Z M 17 16 Q 16 20 11 20 M 10 20 H 13" stroke={cueColor} strokeWidth={1.8} fill="none" strokeLinecap="round"/></Svg></View>
      <View style={{ flex: 1, minWidth: 0 }}><Text style={[d.statusTitle, { color: urgent ? cueColor : C.text }]} numberOfLines={1}>{cueText}</Text><Text style={d.statusSub} numberOfLines={1} adjustsFontSizeToFit>{oilCold ? `Oil warming · Target ${targetText} RPM` : active ? `Shift coach active · Target ${targetText} RPM` : r.neutral ? 'No ratio match' : r.phone ? 'RPM needs OBD' : r.rpm != null ? 'Shift target not armed' : 'Waiting for vehicle data'}</Text></View></View>
      {shiftGuide}
    </View>
    {onCoach && <Pressable onPress={onCoach} style={d.coach} accessibilityLabel="Open the full-screen Coach"><Bevel kind="coach" color={driveIce()}/><CoachChevrons/>
      <Svg width={19} height={20} style={{ position: 'relative' }} viewBox="0 0 24 24"><Path d="M12 19V5M6 11l6-6 6 6" stroke={C.accent2} strokeWidth={2.6} fill="none" strokeLinecap="round" strokeLinejoin="round"/></Svg>
      <Text style={d.coachText} numberOfLines={1} adjustsFontSizeToFit>OPEN FULL SCREEN SHIFT COACH</Text><CoachChevrons/>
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
  status: { minHeight: 52, paddingVertical: 8, paddingHorizontal: 14, justifyContent: 'center', marginTop: 4 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  statusIcon: { width: 34, alignItems: 'center', justifyContent: 'center', borderRightWidth: 1, borderRightColor: C.line },
  statusTitle: { color: C.text, fontFamily: F.head, fontSize: 13, letterSpacing: 0.4 },
  statusSub: { color: C.dim, fontFamily: F.label, fontSize: 11 },
  coach: { minHeight: 44, marginTop: 12, paddingHorizontal: 11, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  coachText: { fontFamily: F.head, color: C.text, fontSize: 13.3, letterSpacing: 0.1, flexShrink: 1, textAlign: 'center' },
  vitals: { flexDirection: 'row', gap: 7, marginTop: 12 },
  vital: { flex: 1, minWidth: 0, minHeight: 117, paddingVertical: 8, paddingHorizontal: 9, alignItems: 'center' },
  vitalLabel: { alignSelf: 'stretch', color: C.text, fontFamily: F.head, fontSize: 11, letterSpacing: 0.4 },
  vitalStatus: { alignSelf: 'stretch', fontFamily: F.label, fontSize: 8.5 },
  thermalGraphic: { height: 53, width: '100%', maxWidth: 109, marginTop: 3, position: 'relative' },
  thermalIcon: { position: 'absolute', left: 0, right: 0, bottom: 6, alignItems: 'center' },
  vitalValue: { fontSize: 22, fontFamily: F.head, fontVariant: ['tabular-nums'], marginTop: 0 },
  vitalUnit: { fontSize: 10.5, fontFamily: F.label, color: C.dim },
  actions: { flexDirection: 'row', gap: 9, marginTop: 12 },
  action: { flex: 1, minHeight: 44, paddingHorizontal: 9, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 7 },
  actionText: { fontFamily: F.head, fontSize: 13, letterSpacing: 0.5, flexShrink: 1 },
}));
