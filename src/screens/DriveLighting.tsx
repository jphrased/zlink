/** Drive-only GPU lighting. One stationary canvas; no full-screen flash, no moving readouts.
 * This canvas is mounted only inside the portrait Drive cluster. */
import React, { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Circle, Group, Path, RadialGradient, BlurMask, vec } from '@shopify/react-native-skia';
import { ARC, arcPath } from '../ui/driveCluster';

export const DriveLighting = memo(function DriveLighting({ width, height, live, night }: { width: number; height: number; live: boolean; night: boolean }) {
  if (!night) return null;
  const scale = width / 360;
  return <View pointerEvents="none" style={StyleSheet.absoluteFill}>
    <Canvas style={{ width, height }}>
      <Group transform={[{ scale }]}>
        <Circle cx={178} cy={117} r={153}>
          <RadialGradient c={vec(178, 117)} r={153} colors={['rgba(13,83,117,0.29)', 'rgba(13,83,117,0.12)', 'rgba(13,83,117,0)']} positions={[0, 0.52, 1]}/>
        </Circle>
        <Circle cx={312} cy={98} r={89}>
          <RadialGradient c={vec(312, 98)} r={89} colors={['rgba(26,115,146,0.14)', 'rgba(26,115,146,0)']}/>
        </Circle>
        {live && <Path path={arcPath(0.09, 0.9, ARC.radius + 30)} color="#20D5FF" style="stroke" strokeWidth={4} opacity={0.48}>
          <BlurMask blur={6} style="normal"/>
        </Path>}
      </Group>
    </Canvas>
  </View>;
});
