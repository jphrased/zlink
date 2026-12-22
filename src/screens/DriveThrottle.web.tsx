/** Same bounded throttle geometry and heat palette for the web-only component preview. */
import React,{memo} from 'react';
import Svg,{Defs,G,LinearGradient,Path,Stop} from 'react-native-svg';
import {EmissionPath} from './DriveEmission';
import {clamp01,segmentFill,throttleHeatColor} from '../ui/driveCluster';
import { THROTTLE_SEGMENTS as N, THROTTLE_TRACK, THROTTLE_WELL, throttleFlame, throttleLead, throttleSegment } from '../ui/driveThrottle';
export const DriveThrottle=memo(function DriveThrottle({value,heat}:{value:number|null;heat:number}){
  const level=value==null?0:clamp01(value/100), heating=heat>0,color=heating?throttleHeatColor(heat):'#50DEEB';
  const lead=throttleLead(level) ?? 15;
  const {outer:flame}=throttleFlame(lead);
  return <Svg pointerEvents="none" width="100%" height={29} viewBox="0 0 195 29" preserveAspectRatio="none">
    <Defs><LinearGradient id="driveThrottle" x1="0%" y1="0%" x2="100%" y2="100%"><Stop offset="0" stopColor="#2689CF"/><Stop offset=".73" stopColor={heating?color:'#80F2EA'}/><Stop offset="1" stopColor={color}/></LinearGradient><LinearGradient id="flame" x1="0" y1="100%" x2="0" y2="0%"><Stop offset="0" stopColor={color}/><Stop offset=".48" stopColor={heat>.6?'#FFF2C8':'#A6F5FF'}/><Stop offset="1" stopColor={color} stopOpacity={0}/></LinearGradient></Defs>
    {heating&&<G><Path d={flame} fill={color} opacity={heat*.25} stroke={color} strokeWidth={5}/><Path d={flame} fill="url(#flame)" opacity={.35+heat*.55}/></G>}
    <Path d={THROTTLE_TRACK} fill="#203441" stroke="#5A788A" strokeWidth={1.6}/>
    <Path d={THROTTLE_WELL} stroke="#0B1A26" strokeWidth={1.5} fill="none"/>
    {Array.from({length:N},(_,i)=>{const f=segmentFill(level,i,N);return <G key={i}><Path d={throttleSegment(i,1)} fill="#546675" opacity={.2}/>{f>0&&<Path d={throttleSegment(i,f)} fill="url(#driveThrottle)"/>}</G>;})}
    {value!=null&&level>0&&<EmissionPath path={`M${lead} 13 L${lead-5.5} 26`} color={heating?color:'#50DEEB'} width={1.8} kind="edge" core="#F1FFFF"/>}
  </Svg>;
});