/** Same bounded throttle geometry and heat palette for the web-only component preview. */
import React,{memo} from 'react';
import Svg,{Defs,G,LinearGradient,Path,Stop} from 'react-native-svg';
import {clamp01,segmentFill,throttleHeatColor} from '../ui/driveCluster';
const N=17;
const segment=(x:number,f:number)=>`M${x} 20 H${x+8.5*f} L${x-5.5+8.5*f} 33 H${x-5.5} Z`;
export const DriveThrottle=memo(function DriveThrottle({value,heat}:{value:number|null;heat:number}){
  const level=value==null?0:clamp01(value/100), heating=heat>0,color=heating?throttleHeatColor(heat):'#50DEEB';
  const lead=Math.max(20,Math.min(183,10+N*10.55*level));
  const flame=`M${lead-37} 21 C${lead-22} 19 ${lead-32} 11 ${lead-11} 7 Q${lead-14} 13 ${lead-4} 10 Q${lead+1} 6 ${lead+8} 5 Q${lead+2} 12 ${lead+5} 16 L${lead+2} 21 Z`;
  return <Svg pointerEvents="none" width="100%" height={36} viewBox="0 0 195 36" preserveAspectRatio="none">
    <Defs><LinearGradient id="driveThrottle" x1="0%" y1="0%" x2="100%" y2="100%"><Stop offset="0" stopColor="#2689CF"/><Stop offset=".73" stopColor={heating?color:'#80F2EA'}/><Stop offset="1" stopColor={color}/></LinearGradient><LinearGradient id="flame" x1="0" y1="100%" x2="0" y2="0%"><Stop offset="0" stopColor={color}/><Stop offset=".48" stopColor={heat>.6?'#FFF2C8':'#A6F5FF'}/><Stop offset="1" stopColor={color} stopOpacity={0}/></LinearGradient></Defs>
    {heating&&<G><Path d={flame} fill={color} opacity={heat*.25} stroke={color} strokeWidth={5}/><Path d={flame} fill="url(#flame)" opacity={.35+heat*.55}/></G>}
    <Path d="M12 17 H142 L155 13 H193 L184 35 H1 Z" fill="#203441" stroke="#5A788A" strokeWidth={1.6}/>
    <Path d="M14 19 H144 L157 15 H189 L182 33 H5 Z" stroke="#0B1A26" strokeWidth={1.5} fill="none"/>
    {Array.from({length:N},(_,i)=>{const x=10+i*10.55,f=segmentFill(level,i,N);return <G key={i}><Path d={segment(x,1)} fill="#546675" opacity={.2}/>{f>0&&<Path d={segment(x,f)} fill="url(#driveThrottle)"/>}</G>;})}
    {value!=null&&level>0&&<G><Path d={`M${lead} 20 L${lead-5.5} 33`} stroke={color} strokeWidth={4} opacity={.4}/><Path d={`M${lead} 20 L${lead-5.5} 33`} stroke="#DCFFFF" strokeWidth={1.6}/></G>}
  </Svg>;
});
