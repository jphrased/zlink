/** Native Skia tachometer: machined elliptical rail, measured segment fill, recessed lens pod.
 * Labels are a separate crisp text layer; the GPU draws every gauge surface and light. */
import React, { memo } from 'react';
import { StyleSheet } from 'react-native';
import { BlurMask, Circle, Group, Line, LinearGradient, Path, RadialGradient, vec } from '@shopify/react-native-skia';
import Svg, { Text as SvgText } from 'react-native-svg';
import { C, F } from '../ui/theme';
import { ARC, DRIVE_RPM_MAX, DRIVE_SEGMENTS, arcPath, pointOnArc, rpmFraction, segmentFill, shiftLedCount } from '../ui/driveCluster';
import type { ShiftStage } from '../../packages/telemetry-core/src/shiftLight';
import { DriveCanvas } from './DriveCanvas';
import { driveIce } from './DriveMaterials';
const TICKS = [0, 1000, 2000, 3000, 4000, 5000, 6000, DRIVE_RPM_MAX];
const MINOR_TICKS = Array.from({length:34},(_,i)=>(i+1)*200).filter(v=>v<DRIVE_RPM_MAX&&v%1000!==0);
const SEGMENTS=Array.from({length:DRIVE_SEGMENTS},(_,i)=>({i,from:i/DRIVE_SEGMENTS,to:(i+.86)/DRIVE_SEGMENTS}));
const HEX=Array.from({length:6},(_,i)=>Array.from({length:7},(_,j)=>{
  const x=239+i*14,y=32+j*29+(i%2)*14.5;
  return `M${x} ${y} l7 -4 l7 4 v8 l-7 4 l-7 -4 Z`;
}).join(' ')).join(' ');

export const DriveTach=memo(function DriveTach({rpm,target,stage,fill}:{rpm:number|null;target:number;stage:ShiftStage;fill:number}){
  const level=rpmFraction(rpm), tf=rpmFraction(target), lamps=shiftLedCount(stage,fill,rpm);
  const night=C.bg!=='#EEF2F7', cyan=driveIce();
  const zone=(f:number)=>f>=.92?'#FB5264':f>=Math.max(.72,tf-.18)?'#F5A524':f<.27?'#3195D7':f<.52?'#35C6EB':'#69DDDF';
  const marker=pointOnArc(tf,ARC.radius+17), inner=pointOnArc(tf,ARC.radius-17);
  const head=pointOnArc(level,ARC.radius+19), tail=pointOnArc(level,ARC.radius-17);
  const streak=pointOnArc(.49,ARC.radius+30);
  const railColors=night?['#102636','#426173','#111E28','#7895A4','#1C3240']:['#C4D5E3','#9FB3C4','#BFD1DE','#8199AD','#C4D5E3'];
  return <>
    <DriveCanvas w={360} h={246}>
      {night&&<Path path={HEX} style="stroke" strokeWidth={.7} color={cyan} opacity={.045}/>}
      <Path path={arcPath(0,1,ARC.radius+8)} style="stroke" strokeWidth={42}><LinearGradient start={vec(40,222)} end={vec(241,42)} colors={night?['#1B3546','#0E2534','#2D2730']:['#DCE5EB','#DEE8EE','#E2D7D3']}/></Path>
      <Path path={arcPath(0,1,ARC.radius+28)} style="stroke" strokeWidth={5.8}><LinearGradient start={vec(35,222)} end={vec(250,10)} colors={railColors}/></Path>
      <Path path={arcPath(0,1,ARC.radius+30)} style="stroke" strokeWidth={2.1} opacity={rpm==null?.36:1}><LinearGradient start={vec(35,222)} end={vec(250,10)} colors={['#175382','#27BCD9','#B2FAFF','#2CBAD8','#274B5C']} positions={[0,.35,.56,.77,1]}/></Path>
      {rpm!=null&&night&&<Path path={arcPath(.05,.85,ARC.radius+29)} style="stroke" strokeWidth={3.4} color={cyan} opacity={.41}><BlurMask blur={4} style="normal"/></Path>}
      <Path path={arcPath(0,1,ARC.radius-18)} style="stroke" strokeWidth={3.1}><LinearGradient start={vec(35,222)} end={vec(250,10)} colors={railColors}/></Path>
      <Path path={arcPath(0,1,ARC.radius-16)} style="stroke" strokeWidth={1.2} color={night?'#0B1823':'#BCCDD8'}/>
      {rpm!=null&&night&&<Group><Circle cx={streak.x} cy={streak.y} r={16}><RadialGradient c={streak} r={16} colors={['rgba(182,250,255,0.65)','rgba(33,201,238,0.23)','transparent']}/></Circle><Line p1={vec(streak.x-9,streak.y+8)} p2={vec(streak.x+10,streak.y-7)} color="#CEF9FF" strokeWidth={2} strokeCap="round"/></Group>}
      {SEGMENTS.map(({i,from,to})=>{
        const amount=segmentFill(level,i,DRIVE_SEGMENTS), color=zone(from), end=from+(to-from)*amount;
        return <Group key={i}>
          <Path path={arcPath(from,to)} style="stroke" color={color} opacity={rpm==null?.08:from>=.72?.35:.14} strokeWidth={24}/>
          {amount>0&&<Group>
            <Path path={arcPath(from,end)} style="stroke" strokeWidth={24} color={color} opacity={.9}/>
            <Path path={arcPath(from,end)} style="stroke" strokeWidth={23}><LinearGradient start={vec(40,222)} end={vec(241,42)} colors={['rgba(121,193,253,.06)','rgba(216,251,255,.18)','rgba(255,233,186,.04)']}/></Path>
            <Path path={arcPath(from,end,ARC.radius+11)} style="stroke" strokeWidth={1} color={from<.7?'#B0F4FF':color} opacity={.85}/>
            <Path path={arcPath(from,end,ARC.radius-11)} style="stroke" strokeWidth={1.4} color={from<.7?cyan:color} opacity={.85}/>
          </Group>}
        </Group>;
      })}
      {MINOR_TICKS.map(v=>{ const f=rpmFraction(v),a=pointOnArc(f,ARC.radius+14),b=pointOnArc(f,ARC.radius+19);return <Line key={v} p1={a} p2={b} color={f>.73?zone(f):C.dim} strokeWidth={.7} opacity={.83}/>; })}
      {TICKS.map(v=>{const f=rpmFraction(v),a=pointOnArc(f,ARC.radius+14),b=pointOnArc(f,ARC.radius+22);return <Line key={v} p1={a} p2={b} color={v===DRIVE_RPM_MAX?C.hot:f>.73?C.warn:C.text} strokeWidth={1.5}/>;})}
      {target>0&&<Group><Line p1={marker} p2={inner} color={C.warn} strokeWidth={4} strokeCap="round" opacity={.6}><BlurMask blur={3} style="solid"/></Line><Line p1={marker} p2={inner} color="#FFB84E" strokeWidth={2.7} strokeCap="round"/></Group>}
      {rpm!=null&&rpm>0&&<Group><Line p1={head} p2={tail} strokeWidth={6} color={cyan} opacity={.63}><BlurMask blur={3} style="normal"/></Line><Line p1={head} p2={tail} color={night?'#E4FAFF':'#126A8B'} strokeWidth={2.8} strokeCap="round"/></Group>}
      <Path path="M113 42 L127 23 L157 12 L230 1 L241 9 L249 11 L254 14 Q179 14 113 45 Z"><LinearGradient start={vec(0,0)} end={vec(0,45)} colors={['#637F8F','#263C4A','#08141F']} positions={[0,.32,1]}/></Path>
      <Path path="M118 39 L129 25 L158 15 L230 4" style="stroke" color="#A2BDCA" strokeWidth={.9} opacity={.55}/>
      {Array.from({length:10},(_,i)=>{const x=136+i*9.6,y=29-2*i-.07*i*i,color=stage==='overRev'||stage==='shift'?C.hot:stage==='ready'?C.warn:i<4?'#4DFF86':i<7?'#FFCD53':'#FF4659',lit=i<lamps;
        return <Group key={i}><Circle cx={x} cy={y} r={4.6} color="#08121B"/><Circle cx={x} cy={y} r={3.5} color={color} opacity={lit?1:.22}>{lit&&<BlurMask blur={3} style="solid"/>}</Circle><Circle cx={x-.8} cy={y-1} r={1.2} color="#E7F8FC" opacity={lit?.87:.13}/></Group>;})}
    </DriveCanvas>
    <Svg pointerEvents="none" width="100%" height="100%" viewBox="0 0 360 246" style={StyleSheet.absoluteFill}>
      {TICKS.map(v=>{const p=pointOnArc(rpmFraction(v),ARC.radius+31);return <SvgText key={v} x={p.x} y={p.y+3.4} fill={v===DRIVE_RPM_MAX?C.hot:C.dim} fontSize={11.6} fontFamily={F.label} textAnchor="middle">{v/1000}</SvgText>;})}
      <SvgText x={241} y={102} fill={C.dim} fontSize={8.8} fontFamily={F.label} textAnchor="end" rotation={-7} originX={241} originY={102}>×1000 RPM</SvgText>
    </Svg>
  </>;
});
