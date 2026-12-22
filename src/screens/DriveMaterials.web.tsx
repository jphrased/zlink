/** Bespoke Drive-only materials. Each instrument has its own edge geometry,
 * highlights and texture rather than stretching one generic panel everywhere. */
import React, { memo, useId } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Defs, G, LinearGradient, RadialGradient, Path, Pattern, Rect, Stop } from 'react-native-svg';
import { C } from '../ui/theme';
import { GEAR_METAL, GEAR_EMISSION, GEAR_SPECULAR, PANEL_EMISSION, PANEL_HASH } from '../ui/driveEmission';
import { EmissionPath } from './DriveEmission';

import { DRIVE_FRAMES as SHAPES, type DriveFrameKind as Kind } from '../ui/driveMaterials';

export function driveIce() { return C.bg === '#EEF2F7' ? C.accent : '#51D9EF'; }
export const Bevel = memo(function Bevel({ color, active = true, kind = 'panel' }: { color: string; active?: boolean; kind?: Kind }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const id = (name: string) => name + uid;
  const ref = (name: string) => `url(#${id(name)})`;
  const { w, h } = SHAPES[kind];
  const d = kind==='gear'?GEAR_METAL:kind==='panel'?PANEL_EMISSION:SHAPES[kind].d;
  const night = C.bg !== '#EEF2F7';
  const tone = active ? color : night ? '#82949E' : C.dim;
  const plated = kind === 'gear' || kind === 'status' || kind === 'tab' || kind === 'mode';
  const neon = kind === 'coach' || kind === 'button' || kind === 'panel' || kind === 'modeActive' || kind === 'tab';
  const face = night ? (kind === 'gear' ? '#102331' : kind === 'status' ? '#162B38' : kind === 'tab' ? '#283A45' : '#142430') : '#EAF1F7';
  const inset = kind === 'gear' ? 4 : 3;
  const outer = kind === 'gear' ? 3.5 : kind === 'status' ? 1.35 : 1.2;
  const inner = `translate(${inset} ${inset}) scale(${(w-2*inset)/w} ${(h-2*inset)/h})`;
  return <Svg pointerEvents="none" width="100%" height="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
    <Defs>
      <LinearGradient id={id('metal')} x1="0%" y1="0%" x2="35%" y2="100%">
        <Stop offset="0" stopColor={night ? '#C8DDE5' : '#647786'} stopOpacity={plated ? .83 : .6}/>
        <Stop offset=".18" stopColor={night ? '#526C7A' : '#9EB0BD'}/>
        <Stop offset=".34" stopColor={night ? '#1A2D37' : '#F6F8FA'}/>
        <Stop offset=".66" stopColor={night ? '#314855' : '#9BAEBC'}/>
        <Stop offset=".87" stopColor={night ? '#6C8795' : '#647482'}/>
        <Stop offset="1" stopColor={night ? '#20323E' : '#9CAFBF'}/>
      </LinearGradient>
      <LinearGradient id={id('face')} x1="0%" y1="0%" x2="95%" y2="100%">
        <Stop offset="0" stopColor={face}/><Stop offset=".42" stopColor={night ? '#0C1C27' : '#F7FAFC'}/>
        <Stop offset="1" stopColor={face}/>
      </LinearGradient>
      <LinearGradient id={id('sheen')} x1="0%" y1="0%" x2="100%" y2="100%">
        <Stop offset="0" stopColor={night ? '#C6F3FF' : '#FFFFFF'} stopOpacity={plated ? .14 : .08}/>
        <Stop offset=".43" stopColor={night ? '#C6F3FF' : '#FFFFFF'} stopOpacity={.03}/>
        <Stop offset=".46" stopColor={night ? '#C6F3FF' : '#FFFFFF'} stopOpacity={0}/>
        <Stop offset="1" stopColor={night ? '#C6F3FF' : '#FFFFFF'} stopOpacity={.025}/>
      </LinearGradient>
      <RadialGradient id={id('light')} cx={kind === 'vital' ? '6%' : '50%'} cy={kind === 'vital' ? '10%' : '95%'} rx="85%" ry="100%">
        <Stop offset="0" stopColor={tone} stopOpacity={active ? (kind === 'coach' ? .38 : kind === 'button' ? .21 : .16) : 0}/>
        <Stop offset=".35" stopColor={tone} stopOpacity={active ? .105 : 0}/>
        <Stop offset="1" stopColor={tone} stopOpacity={0}/>
      </RadialGradient>
      <LinearGradient id={id('edge')} x1="0%" y1="0%" x2="100%" y2="100%">
        <Stop offset="0" stopColor={tone} stopOpacity={active ? .9 : .24}/>
        <Stop offset=".48" stopColor={night ? '#334A58' : '#B6C5D0'} stopOpacity={.85}/>
        <Stop offset="1" stopColor={tone} stopOpacity={active ? .9 : .28}/>
      </LinearGradient>
      <LinearGradient id={id('rim')} x1="0%" y1="0%" x2="100%" y2="100%">
        <Stop offset="0" stopColor={tone} stopOpacity={0.2}/><Stop offset=".5" stopColor={tone} stopOpacity={1}/><Stop offset="1" stopColor={tone} stopOpacity={.18}/>
      </LinearGradient>
      <Pattern id={id('weave')} patternUnits="userSpaceOnUse" width={7} height={7} patternTransform="rotate(38)">
        <Rect width={3.4} height={7} fill={night ? '#CFEAFF' : '#566D7A'} opacity={.048}/>
        <Rect x={3.4} width={.5} height={7} fill={night ? '#000000' : '#597487'} opacity={.19}/>
      </Pattern>
    </Defs>
    {active && night && neon && kind!=='panel' && <Path d={d} fill="none" stroke={tone} strokeWidth={7} opacity={.13}/>}
    <Path d={d} fill={ref('face')} stroke={plated ? ref('metal') : ref('edge')} strokeWidth={outer}/>
    <Path d={d} fill={ref('light')}/>
    {plated && kind!=='gear' && <Path d={d} fill={ref('weave')}/>}
    {kind==='gear'&&<G><Path d={d} fill={ref('weave')} opacity={.5}/></G>}
    <Path d={d} fill={ref('sheen')}/>
    <Path d={d} transform={inner} fill="none" stroke={plated ? ref('metal') : ref('edge')} strokeWidth={plated ? .9 : .65} opacity={.83}/>
    {neon && active && kind!=='panel' && <G>
      <Path d={d} fill="none" stroke={tone} strokeWidth={4} opacity={.11}/>
      <Path d={d} fill="none" stroke={tone} strokeWidth={1.25} opacity={.85}/>
      {kind === 'coach' && <Path d="M 19 3 H 341 M19 41 H341" stroke={ref('rim')} strokeWidth={2} strokeLinecap="round"/>}
      {kind === 'button' && <Path d="M 15 3 H159 M15 41 H159" stroke={ref('rim')} strokeWidth={1.5} strokeLinecap="round"/>}
      {kind === 'tab' && <Path d="M 6 29 H103" stroke={ref('rim')} strokeWidth={2.8} strokeLinecap="round"/>}
    </G>}
    {kind === 'vital' && active && <G><Path d="M 4 43 V12 Q4 4 12 4 H50 M 63 116 H103 Q110 116 110 108 V79" stroke={ref('rim')} strokeWidth={1.8} strokeLinecap="round" fill="none"/><Path d="M 3 41 V12 Q3 3 12 3 H50 M63 117 H103 Q111 117 111 108 V79" stroke={tone} strokeWidth={4} strokeOpacity={.08} fill="none"/></G>}
    {kind === 'status' && <G><Path d="M 5 33 V17 L 15 7 H59 M 301 45 H344 L354 35 V19" fill="none" stroke={ref('metal')} strokeWidth={3.4}/><Path d="M62 5 l4 -4 m0 4 l4 -4 m0 4 l4 -4 m0 4 l4 -4 m205 50 l4 -4 m0 4 l4 -4 m0 4 l4 -4 m0 4 l4 -4" stroke={ref('metal')} strokeWidth={1.9}/></G>}
    {kind==='panel'&&active&&<G><EmissionPath path={d} color={tone} kind="edge" width={.85} strength={.86} core="#FFD996"/><Path d={PANEL_HASH} fill={tone} opacity={.88}/></G>}
    {kind==='gear'&&<G>
      <Path d={GEAR_SPECULAR} fill="none" stroke="#B5CDD9" strokeWidth={1.1} strokeOpacity={.86}/>
      {active?<EmissionPath path={GEAR_EMISSION} color={tone} kind="edge" width={1.7} strength={.91} core="#C4F9FF"/>:<Path d={GEAR_EMISSION} fill="none" stroke={tone} strokeOpacity={.18} strokeWidth={1}/>}
    </G>}
  </Svg>;
});
