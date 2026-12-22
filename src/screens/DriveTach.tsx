/** Native Skia tachometer. Measured segment fill, with two additive halo passes
 * on one combined active path and a crisp specular segment/needle core. */
import React,{memo,useMemo} from 'react';
import {StyleSheet} from 'react-native';
import {BlurMask,Circle,Group,Line,LinearGradient,Path,RadialGradient,Skia,vec} from '@shopify/react-native-skia';
import Svg,{Text as SvgText} from 'react-native-svg';
import {C,F} from '../ui/theme';
import {ARC,DRIVE_RPM_MAX,DRIVE_SEGMENTS,arcPath,pointOnArc,rpmFraction,segmentFill,shiftLedCount,tachZone,shiftPodGeometry} from '../ui/driveCluster';
import {EMISSION,emissionCore} from '../ui/driveEmission';
import { DriveRpmArc } from './DriveRpmArc';
import type {ShiftStage} from '../../packages/telemetry-core/src/shiftLight';
import {DriveCanvas} from './DriveCanvas';
import {driveIce} from './DriveMaterials';
import {EmissionOrb,EmissionPath} from './DriveEmission';
const TICKS=[0,1000,2000,3000,4000,5000,6000,DRIVE_RPM_MAX];
const MINOR_TICKS=Array.from({length:34},(_,i)=>(i+1)*200).filter(v=>v<DRIVE_RPM_MAX&&v%1000!==0);
const compile=(d:string)=>Skia.Path.MakeFromSVGString(d)??d;
const SEGMENTS=Array.from({length:DRIVE_SEGMENTS},(_,i)=>({i,from:i/DRIVE_SEGMENTS,to:(i+.86)/DRIVE_SEGMENTS}));
const HEX=Array.from({length:6},(_,i)=>Array.from({length:7},(_,j)=>{
  const x=239+i*14,y=32+j*29+(i%2)*14.5;
  return `M${x} ${y} l7 -4 l7 4 v8 l-7 4 l-7 -4 Z`;
}).join(' ')).join(' ');
const POD=shiftPodGeometry();
const sline=(a:{x:number;y:number},b:{x:number;y:number})=>`M${a.x} ${a.y} L${b.x} ${b.y}`;
const STREAK=pointOnArc(.49,ARC.radius+40);

export const DriveTach=memo(function DriveTach({rpm,target,stage,fill}:{rpm:number|null;target:number;stage:ShiftStage;fill:number}){
  const level=rpmFraction(rpm),tf=rpmFraction(target),lamps=shiftLedCount(stage,fill,rpm);
  const live=rpm!=null,night=C.bg!=='#EEF2F7',cyan=driveIce(),{dim,hot,warn,text}=C;
  const staticGeometry=useMemo(()=>({
    hex:compile(HEX),well:compile(arcPath(0,1,ARC.radius+8)),outer:compile(arcPath(0,1,ARC.radius+26)),
    rail:compile(arcPath(.04,.68,ARC.radius+40)),inner:compile(arcPath(0,1,ARC.radius-18)),seam:compile(arcPath(0,1,ARC.radius-16)),
    housing:compile(POD.housing),bezel:compile(POD.highlight),
    segments:SEGMENTS.map(s=>({...s,path:compile(arcPath(s.from,s.to)),color:tachZone(s.from)})),
  }),[]);
  const shaders=useMemo(()=>({
    metal:<LinearGradient start={vec(35,222)} end={vec(250,10)} colors={night?['#102636','#426173','#111E28','#7895A4','#1C3240']:['#C4D5E3','#9FB3C4','#BFD1DE','#8199AD','#C4D5E3']}/>,
    well:<LinearGradient start={vec(40,222)} end={vec(241,42)} colors={night?['#1B3546','#0E2534','#2D2730']:['#DCE5EB','#DEE8EE','#E2D7D3']}/>,
    rail:<LinearGradient start={vec(35,222)} end={vec(250,10)} colors={['#175382','#27BCD9','#B2FAFF','#2CBAD8','#274B5C']} positions={[0,.35,.56,.77,1]}/>,
    glow:<LinearGradient start={vec(45,222)} end={vec(241,48)} colors={['#2A9FEF','#4DDDF5','#66E5E3','#FFC467','#F65C65']} positions={[0,.34,.55,.8,1]}/>,
    glass:<LinearGradient start={vec(40,222)} end={vec(241,42)} colors={['rgba(121,193,253,.06)','rgba(216,251,255,.18)','rgba(255,233,186,.04)']}/>,
    pod:<LinearGradient start={vec(0,0)} end={vec(0,45)} colors={['#415864','#20333F','#08141F']} positions={[0,.32,1]}/>,
    flare:<RadialGradient c={STREAK} r={19} colors={['rgba(182,250,255,.65)','rgba(33,201,238,.23)','transparent']}/>,
  }),[night]);
  const fillPaths=useMemo(()=>{
    const active=SEGMENTS.flatMap(({i,from,to})=>{
      const amount=segmentFill(level,i,DRIVE_SEGMENTS);
      if(amount<=0)return [];
      const end=from+(to-from)*amount;
      return [{i,path:compile(arcPath(from,end)),lip:compile(arcPath(from,end,ARC.radius+11)),low:compile(arcPath(from,end,ARC.radius-11)),d:arcPath(from,end),color:tachZone(from)}];
    });
    return {active,merged:active.length?compile(active.map(s=>s.d).join(' ')):null};
  },[level]);
  const targetPath=useMemo(()=>compile(sline(pointOnArc(tf,ARC.radius+17),pointOnArc(tf,ARC.radius-17))),[tf]);
  const needlePath=useMemo(()=>compile(sline(pointOnArc(level,ARC.radius+19),pointOnArc(level,ARC.radius-17))),[level]);
  const ticks=useMemo(()=> <Group>
    {MINOR_TICKS.map(v=>{const f=rpmFraction(v);return <Line key={v} p1={pointOnArc(f,ARC.radius+14)} p2={pointOnArc(f,ARC.radius+19)} color={f>.73?tachZone(f):dim} strokeWidth={.7} opacity={.83}/>;})}
    {TICKS.map(v=>{const f=rpmFraction(v);return <Line key={v} p1={pointOnArc(f,ARC.radius+14)} p2={pointOnArc(f,ARC.radius+22)} color={v===DRIVE_RPM_MAX?hot:f>.73?warn:text} strokeWidth={1.5}/>;})}
  </Group>,[dim,hot,warn,text]);
  const lens=useMemo(()=>POD.centers.map(({x,y},i)=>{
    const color=stage==='overRev'||stage==='shift'?hot:stage==='ready'?warn:i<4?'#4DFF86':i<7?'#FFCD53':'#FF4659';
    return <Group key={i}><Circle cx={x} cy={y} r={5.0} color="#040B12"/><Circle cx={x} cy={y} r={4.7} style="stroke" strokeWidth={.65} color="#8295A0" opacity={.22}/>{i<lamps?<EmissionOrb x={x} y={y} r={3.45} color={color}/>:<Circle cx={x} cy={y} r={3.25} color={color} opacity={.065}/>}</Group>;
  }),[stage,lamps,hot,warn]);
  return <>
    <DriveCanvas w={360} h={246}>
      {night&&<Path path={staticGeometry.hex} style="stroke" strokeWidth={.7} color={cyan} opacity={.045}/>}
      <Path path={staticGeometry.well} style="stroke" strokeWidth={42}>{shaders.well}</Path>
      <Path path={staticGeometry.outer} style="stroke" strokeWidth={3.7}>{shaders.metal}</Path>
      {live&&night&&<Path path={staticGeometry.rail} style="stroke" strokeWidth={3.8} color={cyan} opacity={.38} blendMode="screen"><BlurMask blur={5} style="normal"/></Path>}
      <Path path={staticGeometry.rail} style="stroke" strokeWidth={2.3} opacity={live?.93:.22}>{shaders.rail}</Path>
      <Path path={staticGeometry.inner} style="stroke" strokeWidth={3.1}>{shaders.metal}</Path>
      <Path path={staticGeometry.seam} style="stroke" strokeWidth={1.2} color={night?'#0B1823':'#BCCDD8'}/>
      {live&&night&&<Group><Circle cx={STREAK.x} cy={STREAK.y} r={19} blendMode="screen">{shaders.flare}</Circle><Line p1={vec(STREAK.x-9,STREAK.y+8)} p2={vec(STREAK.x+10,STREAK.y-7)} color="#CEF9FF" strokeWidth={2} strokeCap="round"/></Group>}
      {staticGeometry.segments.map(s=><Path key={s.i} path={s.path} style="stroke" color={s.color} opacity={!live?.08:s.from>=.65?.35:.19} strokeWidth={25}/>)}
      {night&&fillPaths.merged&&<Group>
        <Path path={fillPaths.merged} style="stroke" strokeWidth={27} blendMode="screen" opacity={EMISSION.arc.outerAlpha}>{shaders.glow}<BlurMask blur={EMISSION.arc.wide} style="normal"/></Path>
        <Path path={fillPaths.merged} style="stroke" strokeWidth={25} blendMode="plus" opacity={EMISSION.arc.midAlpha}>{shaders.glow}<BlurMask blur={EMISSION.arc.tight} style="normal"/></Path>
      </Group>}
      {fillPaths.active.map(s=><Group key={s.i}>
        <Path path={s.path} style="stroke" strokeWidth={24} color={s.color} opacity={.95}/>
        <Path path={s.path} style="stroke" strokeWidth={23}>{shaders.glass}</Path>
        <Path path={s.lip} style="stroke" strokeWidth={1.05} color={emissionCore(s.color,.65)} opacity={.92}/>
        <Path path={s.low} style="stroke" strokeWidth={1.3} color={s.color} opacity={.98}/>
      </Group>)}
      {ticks}
      {target>0&&(live?<EmissionPath path={targetPath} color={C.warn} width={2.25} kind="needle" core="#FFF0C7"/>:<Path path={targetPath} style="stroke" strokeWidth={1.8} color={C.warn} opacity={.45}/>)}
      {live&&level>0&&<EmissionPath path={needlePath} color={tachZone(level)} width={2.55} kind="needle" core="#F1FFFF"/>}
      <Path path={staticGeometry.housing}>{shaders.pod}</Path>
      <Path path={staticGeometry.housing} style="stroke" strokeJoin="round" color="#78929E" strokeWidth={.75} opacity={.30}/>
      <Path path={staticGeometry.bezel} style="stroke" color="#A2BDCA" strokeWidth={.75} opacity={.36}/>
      {lens}
    </DriveCanvas>
    <Svg pointerEvents="none" width="100%" height="100%" viewBox="0 0 360 246" style={StyleSheet.absoluteFill}>
      {TICKS.map(v=>{const p=pointOnArc(rpmFraction(v),ARC.radius+33);return <SvgText key={v} x={p.x} y={p.y+3.4} fill={v===DRIVE_RPM_MAX?C.hot:C.dim} fontSize={11.6} fontFamily={F.label} textAnchor="middle">{v/1000}</SvgText>;})}
      <SvgText x={241} y={102} fill={C.dim} fontSize={8.8} fontFamily={F.label} textAnchor="end" rotation={-7} originX={241} originY={102}>×1000 RPM</SvgText>
      <DriveRpmArc rpm={rpm}/>
    </Svg>
  </>;
});
