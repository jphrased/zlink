/** Skia throttle, with bounded procedural heat trails. The effect is driven by the
 * existing freshness/acceleration/shift/reduced-motion gate; no particle emitter. */
import React, { memo, useEffect } from 'react';
import { View } from 'react-native';
import { BlurMask, Group, LinearGradient, Path, vec } from '@shopify/react-native-skia';
import { cancelAnimation, Easing, useDerivedValue, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { DriveCanvas } from './DriveCanvas';
import { clamp01, segmentFill, throttleHeatColor } from '../ui/driveCluster';
import { C } from '../ui/theme';
const N = 17, W = 195, H = 36;
const segment = (x:number, f:number) => `M${x} 20 H${x+8.5*f} L${x-5.5+8.5*f} 33 H${x-5.5} Z`;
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
  const lead=Math.max(20,Math.min(183,10+N*10.55*level));
  // Smooth tapered plasma tongues behind the leading edge, with heat-dependent white core.
  const flame=`M${lead-37} 21 C${lead-22} 19 ${lead-32} 11 ${lead-11} 7 Q${lead-14} 13 ${lead-4} 10 Q${lead+1} 6 ${lead+8} 5 Q${lead+2} 12 ${lead+5} 16 L${lead+2} 21 Z`;
  const core=`M${lead-22} 21 Q${lead-18} 14 ${lead-6} 11 Q${lead-7} 16 ${lead+1} 14 L${lead+2} 21 Z`;
  return <View pointerEvents="none" style={{height:36}}>
    <DriveCanvas w={W} h={H}>
      {heating&&<Group transform={drift}>
        <Path path={flame} color={color} opacity={Math.min(.74,heat*.83)}><BlurMask blur={3.3} style="solid"/></Path>
        <Path path={flame} opacity={Math.min(.9,.35+heat*.55)}><LinearGradient start={vec(lead,21)} end={vec(lead,4)} colors={[color,heat>.6?'#FFF2C8':'#A6F5FF','transparent']} positions={[0,.48,1]}/></Path>
        <Path path={core} opacity={heat*.8}><LinearGradient start={vec(lead,22)} end={vec(lead,10)} colors={['#E7FAFF',color,'transparent']}/></Path>
      </Group>}
      <Path path="M12 17 H142 L155 13 H193 L184 35 H1 Z" color={C.bg==='#EEF2F7'?'#BBCBD6':'#203441'}/>
      <Path path="M12 17 H142 L155 13 H193 L184 35 H1 Z" style="stroke" color="#5A788A" strokeWidth={1.6}/>
      <Path path="M14 19 H144 L157 15 H189 L182 33 H5 Z" style="stroke" color="#0B1A26" strokeWidth={1.5}/>
      {Array.from({length:N},(_,i)=>{
        const x=10+i*10.55,f=segmentFill(level,i,N);
        return <Group key={i}>
          <Path path={segment(x,1)} color="#546675" opacity={.2}/>
          {f>0&&<Path path={segment(x,f)}><LinearGradient start={vec(0,20)} end={vec(195,33)} colors={['#2689CF',heating?color:'#80F2EA',heating?color:'#50DEEB']}/></Path>}
        </Group>;
      })}
      {value!=null&&level>0&&<Group><Path path={`M${lead} 20 L${lead-5.5} 33`} style="stroke" strokeWidth={3} color={heating?color:'#78F8F3'} opacity={.85}><BlurMask blur={2.2} style="solid"/></Path><Path path={`M${lead} 20 L${lead-5.5} 33`} style="stroke" strokeWidth={1.6} color="#DCFFFF"/></Group>}
    </DriveCanvas>
  </View>;
});
