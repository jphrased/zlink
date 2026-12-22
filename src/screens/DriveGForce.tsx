import React,{memo,useMemo} from 'react';
import { View } from 'react-native';
import { Circle, Group, Line, RadialGradient, vec } from '@shopify/react-native-skia';
import { C } from '../ui/theme';
import { gBallPoint } from '../ui/driveCluster';
import { DriveCanvas } from './DriveCanvas';
import { EmissionOrb } from './DriveEmission';
import { driveIce } from './DriveMaterials';
/** Only a real measured G-force point illuminates. Static reticle, no invented dot. */
export const DriveGForce=memo(function DriveGForce({lat,lon}:{lat:number|null;lon:number|null}){
  const p=useMemo(()=>gBallPoint(lat,lon,19),[lat,lon]);
  const available=p!=null,color=driveIce(),night=C.bg!=='#EEF2F7';
  const grid=useMemo(()=><Group>
    {available&&night&&<Circle cx={26} cy={26} r={26} blendMode="screen"><RadialGradient c={vec(26,26)} r={26} colors={['rgba(40,184,243,.17)','transparent']}/></Circle>}
    <Circle cx={26} cy={26} r={24} style="stroke" strokeWidth={.85} color={available?color:C.faint} opacity={.66}/>
    <Circle cx={26} cy={26} r={14} style="stroke" strokeWidth={.7} color={color} opacity={.22}/>
    <Line p1={vec(2,26)} p2={vec(50,26)} color={color} strokeWidth={.75} opacity={.26}/>
    <Line p1={vec(26,2)} p2={vec(26,50)} color={color} strokeWidth={.75} opacity={.26}/>
  </Group>,[available,color,night]);
  return <View accessible accessibilityLabel={p?`G force lateral ${lat!.toFixed(2)}, longitudinal ${lon!.toFixed(2)}`:'G force unavailable'} pointerEvents="none" style={{flex:1}}>
    <DriveCanvas w={52} h={52}>{grid}{p&&<EmissionOrb x={26+p.x} y={26+p.y} r={4.1} color={color} kind="dot"/>}</DriveCanvas>
  </View>;
});
