import React, { memo } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Circle, Defs, FeGaussianBlur, Filter, G, Line, LinearGradient, Path, Pattern, RadialGradient, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { C, F } from '../ui/theme';
import { EmissionOrb, EmissionPath } from './DriveEmission';
import { emissionCore, EMISSION } from '../ui/driveEmission';
import { driveIce } from './DriveMaterials';
import { ARC, DRIVE_RPM_MAX, DRIVE_SEGMENTS, arcPath, pointOnArc, rpmFraction, segmentFill, shiftLedCount, tachZone, shiftPodGeometry } from '../ui/driveCluster';
import { DriveRpmArc } from './DriveRpmArc';
import type { ShiftStage } from '../../packages/telemetry-core/src/shiftLight';
const TICKS = [0, 1000, 2000, 3000, 4000, 5000, 6000, DRIVE_RPM_MAX];
const MINOR_TICKS = Array.from({ length: 34 }, (_, i) => (i + 1) * 200).filter(r => r < DRIVE_RPM_MAX && r % 1000 !== 0);
const POD = shiftPodGeometry();
const SEGMENTS = Array.from({ length: DRIVE_SEGMENTS }, (_, i) => ({ i, from: i / DRIVE_SEGMENTS, to: (i + 0.86) / DRIVE_SEGMENTS }));
export const DriveTach = memo(function DriveTach({ rpm, target, stage, fill }: { rpm: number | null; target: number; stage: ShiftStage; fill: number }) {
  const level = rpmFraction(rpm);
  const targetF = rpmFraction(target);
  const marker = pointOnArc(targetF, ARC.radius + 17), inner = pointOnArc(targetF, ARC.radius - 17);
  const currentOuter = pointOnArc(level, ARC.radius + 19), currentInner = pointOnArc(level, ARC.radius - 17);
  const lamps = shiftLedCount(stage, fill, rpm);
  const night = C.bg !== '#EEF2F7';
  const cyan = driveIce();
  const zone = tachZone;
  const streak = pointOnArc(.49, ARC.radius + 40);
  const merged=SEGMENTS.filter(s=>segmentFill(level,s.i,DRIVE_SEGMENTS)>0).map(s=>arcPath(s.from,s.from+(s.to-s.from)*segmentFill(level,s.i,DRIVE_SEGMENTS))).join(' ');
  const sline=(a:{x:number;y:number},b:{x:number;y:number})=>`M${a.x} ${a.y} L${b.x} ${b.y}`;
  return (
    <Svg pointerEvents="none" width="100%" height="100%" viewBox="0 0 360 246" style={StyleSheet.absoluteFill}>
      <Defs><Filter id="arcWide" x="-50%" y="-50%" width="200%" height="200%"><FeGaussianBlur stdDeviation={EMISSION.arc.wide}/></Filter><Filter id="arcMid" x="-30%" y="-30%" width="160%" height="160%"><FeGaussianBlur stdDeviation={EMISSION.arc.tight}/></Filter><LinearGradient id="arcGlow" x1="0%" y1="100%" x2="100%" y2="0%"><Stop offset="0" stopColor="#2A9FEF"/><Stop offset=".34" stopColor="#4DDDF5"/><Stop offset=".55" stopColor="#66E5E3"/><Stop offset=".8" stopColor="#FFC467"/><Stop offset="1" stopColor="#F65C65"/></LinearGradient><Filter id="tachBloom" x="-50%" y="-50%" width="200%" height="200%"><FeGaussianBlur stdDeviation={3.1}/></Filter>
        <LinearGradient id="tachMetal" x1="0%" y1="100%" x2="100%" y2="0%">
          <Stop offset="0" stopColor={night ? '#102636' : '#C4D5E3'}/><Stop offset=".21" stopColor={night ? '#426173' : '#9FB3C4'}/>
          <Stop offset=".47" stopColor={night ? '#111E28' : '#BFD1DE'}/><Stop offset=".78" stopColor={night ? '#7895A4' : '#8199AD'}/>
          <Stop offset="1" stopColor={night ? '#1C3240' : '#C4D5E3'}/>
        </LinearGradient>
        <LinearGradient id="tachRail" x1="0%" y1="100%" x2="100%" y2="0%">
          <Stop offset="0" stopColor="#207BD0" stopOpacity={.17}/><Stop offset=".35" stopColor="#27BCD9" stopOpacity={.9}/>
          <Stop offset=".56" stopColor="#B2FAFF"/><Stop offset=".77" stopColor="#2CBAD8" stopOpacity={.75}/><Stop offset="1" stopColor="#274B5C" stopOpacity={.35}/>
        </LinearGradient>
        <LinearGradient id="tachWell" x1="0%" y1="100%" x2="100%" y2="0%">
          <Stop offset="0" stopColor={night ? '#1B3546' : '#DCE5EB'}/><Stop offset=".48" stopColor={night ? '#0E2534' : '#DEE8EE'}/>
          <Stop offset="1" stopColor={night ? '#2D2730' : '#E2D7D3'}/>
        </LinearGradient>
        <LinearGradient id="tachGlass" x1="0%" y1="100%" x2="100%" y2="0%">
          <Stop offset="0" stopColor="#79C1FD" stopOpacity={.06}/><Stop offset=".5" stopColor="#D8FBFF" stopOpacity={.18}/><Stop offset="1" stopColor="#FFE9BA" stopOpacity={.04}/>
        </LinearGradient>
        <RadialGradient id="tachFlare"><Stop offset="0" stopColor="#B6FAFF" stopOpacity={.65}/><Stop offset=".35" stopColor="#21C9EE" stopOpacity={.25}/><Stop offset="1" stopColor="#21C9EE" stopOpacity={0}/></RadialGradient>
        <LinearGradient id="lampHousing" x1="0%" y1="0%" x2="0%" y2="100%"><Stop offset="0" stopColor="#415864"/><Stop offset=".32" stopColor="#20333F"/><Stop offset="1" stopColor="#08141F"/></LinearGradient>
        <Pattern id="hex" patternUnits="userSpaceOnUse" width={28} height={48}><Path d="M14 0 L28 8 V24 L14 32 L0 24 V8 Z M0 24 L14 32 V48 M28 24 L14 32" fill="none" stroke={cyan} strokeOpacity={.09} strokeWidth={.7}/></Pattern>
        <LinearGradient id="hexFade" x1="0%" y1="0%" x2="100%" y2="0%"><Stop offset="0" stopColor={C.bg} stopOpacity={1}/><Stop offset=".7" stopColor={C.bg} stopOpacity={0}/></LinearGradient>
      </Defs>
      {night && <G><Rect x={232} y={24} width={128} height={222} fill="url(#hex)" opacity={.6}/></G>}
      {/* Deep, stepped instrument rail and illuminated outer lip. */}
      <Path d={arcPath(0, 1, ARC.radius + 8)} stroke="url(#tachWell)" strokeWidth={42} fill="none"/>
      <Path d={arcPath(0, 1, ARC.radius + 26)} stroke="url(#tachMetal)" strokeWidth={3.7} fill="none"/>
      <Path d={arcPath(.04, .68, ARC.radius + 40)} stroke="url(#tachRail)" strokeWidth={2.4} opacity={rpm == null ? .36 : 1} fill="none"/>
      <Path d={arcPath(0.05, .68, ARC.radius + 40)} stroke={cyan} strokeWidth={6} opacity={rpm == null ? .025 : .38} filter="url(#tachBloom)" fill="none"/>
      <Path d={arcPath(0, 1, ARC.radius - 18)} stroke="url(#tachMetal)" strokeWidth={3.1} fill="none"/>
      <Path d={arcPath(0, 1, ARC.radius - 16)} stroke={night ? '#0B1823' : '#BCCDD8'} strokeWidth={1.2} fill="none"/>
      {rpm != null && night && <G>
        <Circle cx={streak.x} cy={streak.y} r={19} fill="url(#tachFlare)"/>
        <Path d={`M ${streak.x-9} ${streak.y+8} L ${streak.x+10} ${streak.y-7}`} stroke="#CEF9FF" strokeWidth={2} opacity={.9} strokeLinecap="round"/>
      </G>}
      {night&&merged&&<G><Path d={merged} fill="none" stroke="url(#arcGlow)" strokeWidth={27} opacity={EMISSION.arc.outerAlpha} filter="url(#arcWide)"/><Path d={merged} fill="none" stroke="url(#arcGlow)" strokeWidth={25} opacity={EMISSION.arc.midAlpha} filter="url(#arcMid)"/></G>}
      {SEGMENTS.map(({ i, from, to }) => {
        const amount = segmentFill(level, i, DRIVE_SEGMENTS);
        const color = zone(from);
        return <G key={i}>
          <Path d={arcPath(from, to)} fill="none" stroke={color} strokeOpacity={rpm == null ? .08 : from >= .65 ? .38 : .22} strokeWidth={25}/>
          {amount > 0 && <G>
            <Path d={arcPath(from, from + (to - from) * amount)} fill="none" stroke={color} strokeOpacity={night ? .86 : .95} strokeWidth={25}/>
            <Path d={arcPath(from, from + (to - from) * amount)} fill="none" stroke="url(#tachGlass)" strokeWidth={24}/>
            <Path d={arcPath(from, from + (to - from) * amount, ARC.radius + 11)} fill="none" stroke={emissionCore(color,.65)} strokeOpacity={.85} strokeWidth={1.3}/>
            <Path d={arcPath(from, from + (to - from) * amount, ARC.radius - 11)} fill="none" stroke={color} opacity={.85} strokeWidth={1.4}/>
          </G>}
        </G>;
      })}
      {MINOR_TICKS.map(v => {
        const f = rpmFraction(v), a = pointOnArc(f, ARC.radius + 14), b = pointOnArc(f, ARC.radius + 19);
        return <Line key={v} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={f > .73 ? zone(f) : C.dim} strokeOpacity={.83} strokeWidth={.7}/>;
      })}
      {TICKS.map(v => {
        const f = rpmFraction(v), a = pointOnArc(f, ARC.radius + 14), b = pointOnArc(f, ARC.radius + 22), p = pointOnArc(f, ARC.radius + 33);
        return <G key={v}>
          <Line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={v === DRIVE_RPM_MAX ? C.hot : f > .73 ? C.warn : C.text} strokeWidth={1.5}/>
          <SvgText x={p.x} y={p.y + 3.4} fill={v === DRIVE_RPM_MAX ? C.hot : C.dim} fontSize={11.6} fontFamily={F.label} textAnchor="middle">{v/1000}</SvgText>
        </G>;
      })}
      <SvgText x={241} y={97} fill={C.dim} fontSize={8.8} fontFamily={F.label} textAnchor="end" rotation={-7} originX={241} originY={97}>×1000 RPM</SvgText>
      {target>0&&(rpm!=null?<EmissionPath path={sline(marker,inner)} color={C.warn} width={2.25} kind="needle" core="#FFF0C7"/>:<Path d={sline(marker,inner)} fill="none" stroke={C.warn} strokeWidth={1.8} opacity={.45}/>)}
      {rpm!=null&&rpm>0&&<EmissionPath path={sline(currentOuter,currentInner)} color={tachZone(level)} width={2.55} kind="needle" core="#F1FFFF"/>}
      {/* Molded sequential shift-light pod. Colored lenses are not fake active shift cues. */}
      <Path d={POD.housing} fill="url(#lampHousing)" stroke={night ? '#5B7380' : '#8BA1AF'} strokeWidth={.75} strokeOpacity={.30} strokeLinejoin="round"/>
      <Path d={POD.highlight} stroke={night ? '#A2BDCA' : '#CBD9E2'} strokeOpacity={.36} strokeWidth={.75} fill="none"/>
      {POD.centers.map(({x,y}, i) => {
        const color = stage === 'overRev' || stage === 'shift' ? C.hot : stage === 'ready' ? C.warn : i < 4 ? '#4DFF86' : i < 7 ? '#FFCD53' : '#FF4659';
        const lit = i < lamps;
        return <G key={i}>
          <Circle cx={x} cy={y} r={5} fill="#040B12"/><Circle cx={x} cy={y} r={4.7} stroke="#8295A0" strokeWidth={.65} strokeOpacity={.22} fill="none"/>
          {lit?<EmissionOrb x={x} y={y} r={3.45} color={color}/>:<Circle cx={x} cy={y} r={3.25} fill={color} opacity={.065}/>}
        </G>;
      })}
      <DriveRpmArc rpm={rpm}/>
    </Svg>
  );
});
