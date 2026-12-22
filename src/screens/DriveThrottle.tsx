/** Skia throttle, with bounded procedural heat trails. The effect is driven by the
 * existing freshness/acceleration/shift/reduced-motion gate; no particle emitter. */
import React, { memo, useEffect, useMemo } from 'react';
import { View } from 'react-native';
import { BlurMask, Group, LinearGradient, Path, Skia, vec } from '@shopify/react-native-skia';
import { cancelAnimation, Easing, useDerivedValue, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { EmissionPath } from './DriveEmission';
import { DriveCanvas } from './DriveCanvas';
import { clamp01, segmentFill, throttleHeatColor } from '../ui/driveCluster';
import { C } from '../ui/theme';
import { THROTTLE_SEGMENTS as N, THROTTLE_TRACK, THROTTLE_WELL, throttleFlame, throttleLead, throttleSegment } from '../ui/driveThrottle';
const W = 195, H = 29;
export const DriveThrottle = memo(function DriveThrottle({value,heat}:{value:number|null;heat:number}){
  const level=value==null?0:clamp01(value/100);
  const heating=heat>0;
  const color=heating?throttleHeatColor(heat):'#50DEEB';
  const phase=useSharedValue(0);
  useEffect(()=>{
    cancelAnimation(phase); phase.value=0;
    if(heating)phase.value=withRepeat(withTiming(1,{duration:430,easing:Easing.inOut(Easing.quad)}),-1,true);
    return ()=>cancelAnimation(phase);
  },[heating,phase]);
  const drift=useDerivedValue(()=>[{translateX:phase.value*1.8},{translateY:-phase.value*1.5}]);
  const lead=throttleLead(level) ?? 15;
  const parse=(d:string)=>Skia.Path.MakeFromSVGString(d)??d;
  const staticPaths=useMemo(()=>({track:parse(THROTTLE_TRACK),well:parse(THROTTLE_WELL),segments:Array.from({length:N},(_,i)=>parse(throttleSegment(i,1)))}),[]);
  const paths=useMemo(()=>{
    const {outer,core}=throttleFlame(lead);
    return {flame:parse(outer),core:parse(core),lead:parse(`M${lead} 13 L${lead-5.5} 26`),segments:Array.from({length:N},(_,i)=>({base:staticPaths.segments[i],fill:segmentFill(level,i,N)>0?parse(throttleSegment(i,segmentFill(level,i,N))):null}))};
  },[lead,level,staticPaths]);
  const shaders=useMemo(()=>({
    main:<LinearGradient start={vec(0,13)} end={vec(195,26)} colors={['#2689CF',heating?color:'#80F2EA',heating?color:'#50DEEB']}/>,
    flame:<LinearGradient start={vec(lead,14)} end={vec(lead,0)} colors={[color,heat>.6?'#FFF2C8':'#A6F5FF','transparent']} positions={[0,.48,1]}/>,
    core:<LinearGradient start={vec(lead,15)} end={vec(lead,2)} colors={['#E7FAFF',color,'transparent']}/>,
  }),[lead,heat,heating,color]);
  return <View pointerEvents="none" style={{height:29}}>
    <DriveCanvas w={W} h={H}>
      {heating&&<Group transform={drift}>
        <Path path={paths.flame} color={color} opacity={Math.min(.74,heat*.83)} blendMode="screen"><BlurMask blur={3.3} style="normal"/></Path>
        <Path path={paths.flame} opacity={Math.min(.9,.35+heat*.55)}>{shaders.flame}</Path>
        <Path path={paths.core} opacity={heat*.8}>{shaders.core}</Path>
      </Group>}
      <Path path={staticPaths.track} color={C.bg==='#EEF2F7'?'#BBCBD6':'#203441'}/>
      <Path path={staticPaths.track} style="stroke" color="#5A788A" strokeWidth={1.6}/>
      <Path path={staticPaths.well} style="stroke" color="#0B1A26" strokeWidth={1.5}/>
      {paths.segments.map((p,i)=><Group key={i}><Path path={p.base} color="#546675" opacity={.2}/>{p.fill&&<Path path={p.fill}>{shaders.main}</Path>}</Group>)}
      {value!=null&&level>0&&<EmissionPath path={paths.lead} color={heating?color:'#50DEEB'} width={1.8} kind="edge" core="#F1FFFF"/>}
    </DriveCanvas>
  </View>;
});
