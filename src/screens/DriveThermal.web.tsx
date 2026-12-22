import React,{memo} from 'react';
import Svg,{G,Line,Path} from 'react-native-svg';
import {tempArc,tempPoint} from '../ui/driveThermal';
import {C} from '../ui/theme';
export const DriveThermal=memo(function DriveThermal({available,f,color}:{available:boolean;f:number;color:string}){
  const a=tempPoint(Math.PI+Math.PI*f,40),b=tempPoint(Math.PI+Math.PI*f,29);
  return <Svg pointerEvents="none" width="100%" height="100%" viewBox="0 0 96 53">
    <Path d={tempArc(1,36)} stroke={C.dim} strokeWidth={6.3} strokeOpacity={.22} strokeLinecap="round" fill="none"/>
    <Path d={tempArc(1,29)} stroke={C.dim} strokeWidth={1.5} strokeOpacity={.18} fill="none"/>
    {available&&f>0&&<G><Path d={tempArc(f,36)} stroke={color} strokeWidth={12} opacity={.12} strokeLinecap="round" fill="none"/><Path d={tempArc(f,36)} stroke={color} strokeWidth={5.7} strokeLinecap="round" fill="none"/><Path d={tempArc(f,29)} stroke={color} strokeWidth={1.8} opacity={.95} fill="none"/><Path d={tempArc(f,38)} stroke="#F1FBFF" strokeWidth={.85} opacity={.75} fill="none"/></G>}
    {available&&<Line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={color} strokeWidth={2.4} strokeLinecap="round"/>}
  </Svg>;
});
