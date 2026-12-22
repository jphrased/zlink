import React,{memo,useId} from 'react';
import {View} from 'react-native';
import Svg,{Circle,Defs,Line,RadialGradient,Stop} from 'react-native-svg';
import { C } from '../ui/theme';
import { gBallPoint } from '../ui/driveCluster';
import { EmissionOrb } from './DriveEmission';
import { driveIce } from './DriveMaterials';
export const DriveGForce=memo(function DriveGForce({lat,lon}:{lat:number|null;lon:number|null}){
  const p=gBallPoint(lat,lon,19),color=driveIce(),id=useId().replace(/[^a-zA-Z0-9_-]/g,'');
  return <View accessible accessibilityLabel={p?`G force lateral ${lat!.toFixed(2)}, longitudinal ${lon!.toFixed(2)}`:'G force unavailable'} pointerEvents="none" style={{flex:1}}><Svg width="100%" height="100%" viewBox="0 0 52 52">
    <Defs><RadialGradient id={'g'+id}><Stop offset="0" stopColor={color} stopOpacity={p?.17:0}/><Stop offset="1" stopColor={color} stopOpacity={0}/></RadialGradient></Defs>
    <Circle cx={26} cy={26} r={26} fill={'url(#g'+id+')'}/>
    <Circle cx={26} cy={26} r={24} fill="none" stroke={p?color:C.faint} strokeOpacity={.66} strokeWidth={.85}/>
    <Circle cx={26} cy={26} r={14} fill="none" stroke={color} strokeOpacity={.22} strokeWidth={.7}/>
    <Line x1={2} y1={26} x2={50} y2={26} stroke={color} strokeOpacity={.26} strokeWidth={.75}/><Line x1={26} y1={2} x2={26} y2={50} stroke={color} strokeOpacity={.26} strokeWidth={.75}/>
    {p&&<EmissionOrb x={26+p.x} y={26+p.y} r={4.1} color={color} kind="dot"/>}
  </Svg></View>;
});
