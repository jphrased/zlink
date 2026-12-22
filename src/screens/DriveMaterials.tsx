/** Native procedural Skia materials. No textures, sprites, or asset loads. */
import React, { memo } from 'react';
import { BlurMask, Circle, Group, LinearGradient, Path, RadialGradient, vec } from '@shopify/react-native-skia';
import { C } from '../ui/theme';
import { DRIVE_FRAMES, type DriveFrameKind } from '../ui/driveMaterials';
import { DriveCanvas } from './DriveCanvas';

export function driveIce(){ return C.bg === '#EEF2F7' ? C.accent : '#51D9EF'; }

/** Two crossed stripe families in one path each: carbon weave, drawn on GPU and clipped to the instrument. */
const weave = (w:number,h:number,step:number,reverse=false) => Array.from({length:Math.ceil((w+h)/step)},(_,i)=>{
  const x=i*step-h;
  return reverse ? `M ${x} ${h} L ${x+h} 0` : `M ${x} 0 L ${x+h} ${h}`;
}).join(' ');

export const Bevel = memo(function Bevel({color,active=true,kind='panel'}:{color:string;active?:boolean;kind?:DriveFrameKind}){
  const {w,h,d}=DRIVE_FRAMES[kind];
  const night=C.bg !== '#EEF2F7';
  const tone=active?color:night?'#82949E':C.dim;
  const plated=kind==='gear'||kind==='status'||kind==='tab'||kind==='mode';
  const neon=kind==='coach'||kind==='button'||kind==='panel'||kind==='modeActive'||kind==='tab';
  const face=night?(kind==='gear'?'#102331':kind==='status'?'#162B38':kind==='tab'?'#283A45':'#142430'):'#EAF1F7';
  const inset=kind==='gear'?4:3;
  const metalColors=night?['#C8DDE5','#526C7A','#1A2D37','#314855','#6C8795','#20323E']:['#647786','#9EB0BD','#F6F8FA','#9BAEBC','#647482','#9CAFBF'];
  const edgeColors=[tone,night?'#334A58':'#B6C5D0',tone];
  const rail=kind==='coach'?`M19 3 H341 M19 41 H341`:kind==='button'?'M15 3 H159 M15 41 H159':kind==='tab'?'M6 29 H103':'';
  return <DriveCanvas w={w} h={h}>
    {night&&active&&neon&&<Path path={d} style="stroke" strokeWidth={3.5} color={tone} opacity={.36}><BlurMask blur={3} style="normal"/></Path>}
    <Path path={d}><LinearGradient start={vec(0,0)} end={vec(w*.95,h)} colors={[face,night?'#0C1C27':'#F7FAFC',face]} positions={[0,.42,1]}/></Path>
    <Group clip={d}>
      {active&&<Circle cx={kind==='vital'?6:w/2} cy={kind==='vital'?8:h*.95} r={Math.max(w*.64,h*.92)}><RadialGradient c={vec(kind==='vital'?6:w/2,kind==='vital'?8:h*.95)} r={Math.max(w*.64,h*.92)} colors={[tone,'transparent']} /></Circle>}
      {/* Keep the luminous material restrained: a dark tinted coat preserves text contrast. */}
      <Path path={d} color={night?'#07131E':'#F7FAFC'} opacity={active?.76:.24}/>
      {plated&&<Group><Path path={weave(w,h,7)} style="stroke" strokeWidth={3.1} color={night?'#D7F1FF':'#607A8D'} opacity={.055}/><Path path={weave(w,h,7,true)} style="stroke" strokeWidth={.8} color={night?'#020A10':'#95A9B8'} opacity={.24}/></Group>}
      <Path path={d}><LinearGradient start={vec(0,0)} end={vec(w,h)} colors={night?['rgba(214,245,255,0.13)','rgba(214,245,255,0.028)','transparent','rgba(214,245,255,0.025)']:['rgba(255,255,255,0.15)','rgba(255,255,255,0.04)','transparent','transparent']} positions={[0,.43,.46,1]}/></Path>
    </Group>
    <Path path={d} style="stroke" strokeWidth={kind==='gear'?2.8:1.2}><LinearGradient start={vec(0,0)} end={vec(w*.35,h)} colors={plated?metalColors:edgeColors} positions={plated?[0,.18,.34,.66,.87,1]:[0,.48,1]}/></Path>
    <Group transform={[{translateX:inset},{translateY:inset},{scaleX:(w-2*inset)/w},{scaleY:(h-2*inset)/h}]}>
      <Path path={d} style="stroke" strokeWidth={plated?.9:.65} opacity={.76}><LinearGradient start={vec(0,0)} end={vec(w,h)} colors={plated?metalColors:edgeColors}/></Path>
    </Group>
    {active&&neon&&<Group>
      <Path path={d} style="stroke" strokeWidth={1.15} color={tone} opacity={.82}/>
      {!!rail&&<Group><Path path={rail} style="stroke" strokeWidth={2.5} color={tone} opacity={.6}><BlurMask blur={2.2} style="normal"/></Path><Path path={rail} style="stroke" strokeWidth={1.3}><LinearGradient start={vec(0,0)} end={vec(w,0)} colors={[C.dim,tone,C.dim]}/></Path></Group>}
      {kind==='panel'&&<Path path="M119 31 H125 M127 31 H133 M135 31 H141 M143 31 H149 M151 31 H157" style="stroke" strokeWidth={2} color={tone} strokeCap="round"/>}
    </Group>}
    {kind==='vital'&&active&&<Group><Path path="M4 43 V12 Q4 4 12 4 H50 M63 116 H103 Q110 116 110 108 V79" style="stroke" strokeWidth={2.2} color={tone} opacity={.72}><BlurMask blur={2} style="solid"/></Path></Group>}
    {kind==='status'&&<Group><Path path="M5 33 V17 L15 7 H59 M301 45 H344 L354 35 V19" style="stroke" strokeWidth={3.4}><LinearGradient start={vec(0,0)} end={vec(w,h)} colors={metalColors}/></Path><Path path="M62 5 l4 -4 m0 4 l4 -4 m0 4 l4 -4 m0 4 l4 -4 m205 50 l4 -4 m0 4 l4 -4 m0 4 l4 -4 m0 4 l4 -4" style="stroke" strokeWidth={1.9} color="#526C7A"/></Group>}
    {kind==='gear'&&<Group>
      <Path path="M9 40 V73 M75 40 V73 M32 10 H52 M32 106 H52" style="stroke" strokeWidth={active?3:1} color={tone} opacity={active?.95:.18} strokeCap="round">{active&&<BlurMask blur={3} style="solid"/>}</Path>
      {active&&<Path path="M9 46 V67 M75 46 V67 M35 10 H49 M35 106 H49" style="stroke" strokeWidth={1} color="#D2F9FF" strokeCap="round"/>}
    </Group>}
  </DriveCanvas>;
});
