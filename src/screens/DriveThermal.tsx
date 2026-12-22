import React,{memo} from 'react';
import {BlurMask,Group,Line,Path,LinearGradient,vec} from '@shopify/react-native-skia';
import {DriveCanvas} from './DriveCanvas';
import {tempArc,tempPoint} from '../ui/driveThermal';
import {C} from '../ui/theme';
export const DriveThermal=memo(function DriveThermal({available,f,color}:{available:boolean;f:number;color:string}){
  const a=tempPoint(Math.PI+Math.PI*f,40),b=tempPoint(Math.PI+Math.PI*f,29);
  return <DriveCanvas w={96} h={53} contain>
    <Path path={tempArc(1,36)} style="stroke" strokeWidth={6.3} color={C.dim} opacity={.22} strokeCap="round"/>
    <Path path={tempArc(1,29)} style="stroke" strokeWidth={1.5} color={C.dim} opacity={.18}/>
    {available&&f>0&&<Group>
      <Path path={tempArc(f,36)} style="stroke" strokeWidth={5} color={color} opacity={.6}><BlurMask blur={4} style="normal"/></Path>
      <Path path={tempArc(f,36)} style="stroke" strokeWidth={5.7} strokeCap="round"><LinearGradient start={vec(0,48)} end={vec(76,0)} colors={[color,'#C2F4F6',color]}/></Path>
      <Path path={tempArc(f,29)} style="stroke" strokeWidth={1.8} color={color} opacity={.95}/>
      <Path path={tempArc(f,38)} style="stroke" strokeWidth={.85} color="#F1FBFF" opacity={.75}/>
    </Group>}
    {available&&<Group><Line p1={a} p2={b} color={color} strokeWidth={4} opacity={.6}><BlurMask blur={2.2} style="solid"/></Line><Line p1={a} p2={b} color={color} strokeWidth={2.4} strokeCap="round"/></Group>}
  </DriveCanvas>;
});
