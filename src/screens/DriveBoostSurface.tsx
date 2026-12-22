/** Portrait-only boost surface, sized to the former target pill. */
import React, { memo, useMemo } from 'react';
import { LinearGradient, RoundedRect, vec } from '@shopify/react-native-skia';
import { C } from '../ui/theme';
import { DriveCanvas } from './DriveCanvas';
import { emissionCore } from '../ui/driveEmission';

export const DriveBoostSurface = memo(function DriveBoostSurface({fill, color, available}: {fill:number;color:string;available:boolean}) {
  const night = C.bg !== '#EEF2F7';
  const shaders = useMemo(() => ({
    glass: <LinearGradient start={vec(0,0)} end={vec(0,34)} colors={night ? ['#263B49','#0F1B28','#111F2C'] : ['#E5EDF4','#C7D6E1','#E5EDF4']}/>,
    bar: <LinearGradient start={vec(10,0)} end={vec(160,0)} colors={[color,emissionCore(color,.53)]}/>,
  }), [night,color]);
  return <DriveCanvas w={170} h={34}>
    <RoundedRect x={.7} y={.7} width={168.6} height={32.6} r={6}>{shaders.glass}</RoundedRect>
    <RoundedRect x={.7} y={.7} width={168.6} height={32.6} r={6} style="stroke" strokeWidth={1.2} color={night ? '#748895' : '#839AA9'}/>
    <RoundedRect x={2.5} y={2.5} width={165} height={29} r={4.5} style="stroke" strokeWidth={.65} color={available ? color : C.dim} opacity={.48}/>
    <RoundedRect x={9} y={25} width={152} height={4.5} r={2} color={night ? '#263947' : '#A5B6C4'}/>
    {available && fill>0 && <RoundedRect x={9} y={25} width={152*fill} height={4.5} r={Math.min(2,76*fill)}>{shaders.bar}</RoundedRect>}
  </DriveCanvas>;
});
