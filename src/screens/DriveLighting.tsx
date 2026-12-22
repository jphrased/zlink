/** Drive-only GPU lighting. One stationary canvas; no full-screen flash, no moving readouts.
 * This canvas is mounted only inside the portrait Drive cluster. */
import React, { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Circle, Group, Path, RadialGradient, BlurMask, Skia, vec } from '@shopify/react-native-skia';
import { ARC, arcPath } from '../ui/driveCluster';

export const DriveLighting = memo(function DriveLighting({ width, height, live, night }: { width: number; height: number; live: boolean; night: boolean }) {
  const scale = width / 360;
  const rail=useMemo(()=>Skia.Path.MakeFromSVGString(arcPath(.09,.68,ARC.radius+40))??arcPath(.09,.68,ARC.radius+40),[]);
  const lighting=useMemo(()=><Group transform={[{ scale }]}>
        <Circle cx={178} cy={117} r={153}>
          <RadialGradient c={vec(178, 117)} r={153} colors={['rgba(13,83,117,0.20)', 'rgba(13,83,117,0.075)', 'rgba(13,83,117,0)']} positions={[0, 0.52, 1]}/>
        </Circle>
        <Circle cx={312} cy={98} r={89}>
          <RadialGradient c={vec(312, 98)} r={89} colors={['rgba(26,115,146,0.14)', 'rgba(26,115,146,0)']}/>
        </Circle>
        {live && <Path path={rail} color="#20D5FF" style="stroke" strokeWidth={4} opacity={0.38} blendMode="screen">
          <BlurMask blur={6} style="normal"/>
        </Path>}
      </Group>,[scale,live,rail]);
  if(!night)return null;
  return <View pointerEvents="none" style={StyleSheet.absoluteFill}><Canvas style={{width,height}}>{lighting}</Canvas></View>;
});
