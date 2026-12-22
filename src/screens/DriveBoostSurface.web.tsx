/** Matching web preview of the native boost surface. */
import React, { memo } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { C } from '../ui/theme';
import { emissionCore } from '../ui/driveEmission';

export const DriveBoostSurface = memo(function DriveBoostSurface({fill,color,available}:{fill:number;color:string;available:boolean}) {
  const night = C.bg !== '#EEF2F7';
  return <Svg width="100%" height="100%" pointerEvents="none" style={StyleSheet.absoluteFill} viewBox="0 0 170 34">
    <Defs><LinearGradient id="boostGlass" x1="0%" y1="0%" x2="0%" y2="100%"><Stop offset="0" stopColor={night?'#263B49':'#E5EDF4'}/><Stop offset=".5" stopColor={night?'#0F1B28':'#C7D6E1'}/><Stop offset="1" stopColor={night?'#111F2C':'#E5EDF4'}/></LinearGradient><LinearGradient id="boostFill"><Stop offset="0" stopColor={color}/><Stop offset="1" stopColor={emissionCore(color,.53)}/></LinearGradient></Defs>
    <Rect x={.7} y={.7} width={168.6} height={32.6} rx={6} fill="url(#boostGlass)" stroke={night?'#748895':'#839AA9'} strokeWidth={1.2}/>
    <Rect x={2.5} y={2.5} width={165} height={29} rx={4.5} fill="none" stroke={available?color:C.dim} strokeWidth={.65} strokeOpacity={.48}/>
    <Rect x={9} y={25} width={152} height={4.5} rx={2} fill={night?'#263947':'#A5B6C4'}/>
    {available&&fill>0&&<Rect x={9} y={25} width={152*fill} height={4.5} rx={Math.min(2,76*fill)} fill="url(#boostFill)"/>}
  </Svg>;
});
