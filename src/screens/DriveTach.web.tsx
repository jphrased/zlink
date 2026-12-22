import React, { memo } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Pattern, RadialGradient, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { C, F } from '../ui/theme';
import { driveIce } from './DriveMaterials';
import { ARC, DRIVE_RPM_MAX, DRIVE_SEGMENTS, arcPath, pointOnArc, rpmFraction, segmentFill, shiftLedCount } from '../ui/driveCluster';
import type { ShiftStage } from '../../packages/telemetry-core/src/shiftLight';
const TICKS = [0, 1000, 2000, 3000, 4000, 5000, 6000, DRIVE_RPM_MAX];
const MINOR_TICKS = Array.from({ length: 34 }, (_, i) => (i + 1) * 200).filter(r => r < DRIVE_RPM_MAX && r % 1000 !== 0);
const SEGMENTS = Array.from({ length: DRIVE_SEGMENTS }, (_, i) => ({ i, from: i / DRIVE_SEGMENTS, to: (i + 0.86) / DRIVE_SEGMENTS }));
export const DriveTach = memo(function DriveTach({ rpm, target, stage, fill }: { rpm: number | null; target: number; stage: ShiftStage; fill: number }) {
  const level = rpmFraction(rpm);
  const targetF = rpmFraction(target);
  const marker = pointOnArc(targetF, ARC.radius + 17), inner = pointOnArc(targetF, ARC.radius - 17);
  const currentOuter = pointOnArc(level, ARC.radius + 19), currentInner = pointOnArc(level, ARC.radius - 17);
  const lamps = shiftLedCount(stage, fill, rpm);
  const night = C.bg !== '#EEF2F7';
  const cyan = driveIce();
  const zone = (f: number) => f >= .92 ? '#FB5264' : f >= Math.max(.72, targetF - .18) ? '#F5A524' : f < .27 ? '#3195D7' : f < .52 ? '#35C6EB' : '#69DDDF';
  const streak = pointOnArc(.49, ARC.radius + 30);
  return (
    <Svg pointerEvents="none" width="100%" height="100%" viewBox="0 0 360 246" style={StyleSheet.absoluteFill}>
      <Defs>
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
        <LinearGradient id="lampHousing" x1="0%" y1="0%" x2="0%" y2="100%"><Stop offset="0" stopColor="#637F8F"/><Stop offset=".32" stopColor="#263C4A"/><Stop offset="1" stopColor="#08141F"/></LinearGradient>
        <Pattern id="hex" patternUnits="userSpaceOnUse" width={28} height={48}><Path d="M14 0 L28 8 V24 L14 32 L0 24 V8 Z M0 24 L14 32 V48 M28 24 L14 32" fill="none" stroke={cyan} strokeOpacity={.09} strokeWidth={.7}/></Pattern>
        <LinearGradient id="hexFade" x1="0%" y1="0%" x2="100%" y2="0%"><Stop offset="0" stopColor={C.bg} stopOpacity={1}/><Stop offset=".7" stopColor={C.bg} stopOpacity={0}/></LinearGradient>
      </Defs>
      {night && <G><Rect x={232} y={24} width={128} height={222} fill="url(#hex)" opacity={.6}/></G>}
      {/* Deep, stepped instrument rail and illuminated outer lip. */}
      <Path d={arcPath(0, 1, ARC.radius + 8)} stroke="url(#tachWell)" strokeWidth={42} fill="none"/>
      <Path d={arcPath(0, 1, ARC.radius + 28)} stroke="url(#tachMetal)" strokeWidth={5.8} fill="none"/>
      <Path d={arcPath(0, 1, ARC.radius + 30)} stroke="url(#tachRail)" strokeWidth={2.1} opacity={rpm == null ? .36 : 1} fill="none"/>
      <Path d={arcPath(0.05, .85, ARC.radius + 29)} stroke={cyan} strokeWidth={7} opacity={rpm == null ? .025 : .10} fill="none"/>
      <Path d={arcPath(0, 1, ARC.radius - 18)} stroke="url(#tachMetal)" strokeWidth={3.1} fill="none"/>
      <Path d={arcPath(0, 1, ARC.radius - 16)} stroke={night ? '#0B1823' : '#BCCDD8'} strokeWidth={1.2} fill="none"/>
      {rpm != null && night && <G>
        <Circle cx={streak.x} cy={streak.y} r={16} fill="url(#tachFlare)"/>
        <Path d={`M ${streak.x-9} ${streak.y+8} L ${streak.x+10} ${streak.y-7}`} stroke="#CEF9FF" strokeWidth={2} opacity={.9} strokeLinecap="round"/>
      </G>}
      {SEGMENTS.map(({ i, from, to }) => {
        const amount = segmentFill(level, i, DRIVE_SEGMENTS);
        const color = zone(from);
        return <G key={i}>
          <Path d={arcPath(from, to)} fill="none" stroke={color} strokeOpacity={rpm == null ? .08 : from >= .72 ? .35 : .14} strokeWidth={24}/>
          {amount > 0 && <G>
            <Path d={arcPath(from, from + (to - from) * amount)} fill="none" stroke={color} strokeOpacity={night ? .86 : .95} strokeWidth={24}/>
            <Path d={arcPath(from, from + (to - from) * amount)} fill="none" stroke="url(#tachGlass)" strokeWidth={23}/>
            <Path d={arcPath(from, from + (to - from) * amount, ARC.radius + 11)} fill="none" stroke={from < .7 ? '#B0F4FF' : color} strokeOpacity={.85} strokeWidth={1}/>
            <Path d={arcPath(from, from + (to - from) * amount, ARC.radius - 11)} fill="none" stroke={from < .7 ? cyan : color} opacity={.85} strokeWidth={1.4}/>
          </G>}
        </G>;
      })}
      {MINOR_TICKS.map(v => {
        const f = rpmFraction(v), a = pointOnArc(f, ARC.radius + 14), b = pointOnArc(f, ARC.radius + 19);
        return <Line key={v} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={f > .73 ? zone(f) : C.dim} strokeOpacity={.83} strokeWidth={.7}/>;
      })}
      {TICKS.map(v => {
        const f = rpmFraction(v), a = pointOnArc(f, ARC.radius + 14), b = pointOnArc(f, ARC.radius + 22), p = pointOnArc(f, ARC.radius + 31);
        return <G key={v}>
          <Line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={v === DRIVE_RPM_MAX ? C.hot : f > .73 ? C.warn : C.text} strokeWidth={1.5}/>
          <SvgText x={p.x} y={p.y + 3.4} fill={v === DRIVE_RPM_MAX ? C.hot : C.dim} fontSize={11.6} fontFamily={F.label} textAnchor="middle">{v/1000}</SvgText>
        </G>;
      })}
      <SvgText x={241} y={102} fill={C.dim} fontSize={8.8} fontFamily={F.label} textAnchor="end" rotation={-7} originX={241} originY={102}>×1000 RPM</SvgText>
      {target > 0 && <G>
        <Line x1={marker.x} y1={marker.y} x2={inner.x} y2={inner.y} stroke={C.warn} strokeOpacity={.2} strokeWidth={9} strokeLinecap="round"/>
        <Line x1={marker.x} y1={marker.y} x2={inner.x} y2={inner.y} stroke="#FFB84E" strokeWidth={3} strokeLinecap="round"/>
      </G>}
      {rpm != null && rpm > 0 && <G>
        <Line x1={currentOuter.x} y1={currentOuter.y} x2={currentInner.x} y2={currentInner.y} stroke={cyan} strokeOpacity={.29} strokeWidth={8} strokeLinecap="round"/>
        <Line x1={currentOuter.x} y1={currentOuter.y} x2={currentInner.x} y2={currentInner.y} stroke={night ? '#E4FAFF' : '#126A8B'} strokeWidth={2.8} strokeLinecap="round"/>
      </G>}
      {/* Molded sequential shift-light pod. Colored lenses are not fake active shift cues. */}
      <Path d="M 113 42 L 127 23 L 157 12 L 230 1 L 241 9 L 249 11 L 254 14 Q 179 14 113 45 Z" fill="url(#lampHousing)" stroke={night ? '#5B7380' : '#8BA1AF'} strokeWidth={1.15}/>
      <Path d="M 118 39 L 129 25 L 158 15 L 230 4" stroke={night ? '#A2BDCA' : '#CBD9E2'} strokeOpacity={.55} strokeWidth={.9} fill="none"/>
      {Array.from({ length: 10 }, (_, i) => {
        const x = 136 + i * 9.6, y = 29 - 2.0 * i - .07*i*i;
        const color = stage === 'overRev' || stage === 'shift' ? C.hot : stage === 'ready' ? C.warn : i < 4 ? '#4DFF86' : i < 7 ? '#FFCD53' : '#FF4659';
        const lit = i < lamps;
        return <G key={i}>
          {lit && <Circle cx={x} cy={y} r={7} fill={color} opacity={.20}/>}
          <Circle cx={x} cy={y} r={4.6} fill="#08121B" stroke="#5A7482" strokeWidth={.65}/>
          <Circle cx={x} cy={y} r={3.5} fill={color} fillOpacity={lit ? 1 : .22} stroke={color} strokeOpacity={lit ? .9 : .38} strokeWidth={.65}/>
          <Circle cx={x-.8} cy={y-1} r={1.2} fill="#E7F8FC" opacity={lit ? .87 : .13}/>
        </G>;
      })}
    </Svg>
  );
});
