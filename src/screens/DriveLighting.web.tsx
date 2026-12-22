/** Web preview equivalent of the Android Skia ambient layer. Geometry is shared. */
import React, { memo } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Circle, Defs, Path, RadialGradient, Stop } from 'react-native-svg';
import { ARC, arcPath } from '../ui/driveCluster';

export const DriveLighting = memo(function DriveLighting({ width, height, live, night }: { width: number; height: number; live: boolean; night: boolean }) {
  if (!night) return null;
  return <Svg pointerEvents="none" width={width} height={height} viewBox="0 0 360 246" style={StyleSheet.absoluteFill}>
    <Defs>
      <RadialGradient id="ambientA"><Stop offset="0" stopColor="#0D5375" stopOpacity={0.20}/><Stop offset=".52" stopColor="#0D5375" stopOpacity={0.075}/><Stop offset="1" stopColor="#0D5375" stopOpacity={0}/></RadialGradient>
      <RadialGradient id="ambientB"><Stop offset="0" stopColor="#1A7392" stopOpacity={0.14}/><Stop offset="1" stopColor="#1A7392" stopOpacity={0}/></RadialGradient>
    </Defs>
    <Circle cx={178} cy={117} r={153} fill="url(#ambientA)"/>
    <Circle cx={312} cy={98} r={89} fill="url(#ambientB)"/>
    {live && [15, 10, 6].map((w,i) => <Path key={w} d={arcPath(0.09, 0.72, ARC.radius + 40)} stroke="#20D5FF" strokeWidth={w} strokeOpacity={[.045,.08,.14][i]} fill="none"/>)}
  </Svg>;
});
