/** Native procedural Skia materials. No textures, sprites, or asset loads. */
import React, { memo, useMemo } from 'react';
import { BlurMask, Circle, Group, LinearGradient, Path, RadialGradient, Skia, vec } from '@shopify/react-native-skia';
import { C } from '../ui/theme';
import { GEAR_METAL, GEAR_EMISSION, GEAR_SPECULAR, PANEL_EMISSION, PANEL_HASH, gearWeave } from '../ui/driveEmission';
import { EmissionPath } from './DriveEmission';
import { DRIVE_FRAMES, type DriveFrameKind } from '../ui/driveMaterials';
import { DriveCanvas } from './DriveCanvas';

export function driveIce(){ return C.bg === '#EEF2F7' ? C.accent : '#51D9EF'; }

/** Two crossed stripe families in one path each: carbon weave, drawn on GPU and clipped to the instrument. */
const weave = (w:number,h:number,step:number,reverse=false) => Array.from({length:Math.ceil((w+h)/step)},(_,i)=>{
  const x=i*step-h;
  return reverse ? `M ${x} ${h} L ${x+h} 0` : `M ${x} 0 L ${x+h} ${h}`;
}).join(' ');

export const Bevel = memo(function Bevel({color,active=true,kind='panel'}:{color:string;active?:boolean;kind?:DriveFrameKind}){
  const {w,h}=DRIVE_FRAMES[kind];
  const d=kind==='gear'?GEAR_METAL:kind==='panel'?PANEL_EMISSION:DRIVE_FRAMES[kind].d;
  const path=useMemo(()=>Skia.Path.MakeFromSVGString(d)??d,[d]);
  const stripes=useMemo(()=>[Skia.Path.MakeFromSVGString(gearWeave(w,h)),Skia.Path.MakeFromSVGString(gearWeave(w,h,3.6,true))],[w,h]);
  const night=C.bg !== '#EEF2F7';
  const tone=active?color:night?'#82949E':C.dim;
  const plated=kind==='gear'||kind==='status'||kind==='tab'||kind==='mode';
  const neon=kind==='coach'||kind==='button'||kind==='panel'||kind==='modeActive'||kind==='tab';
  const face=night?(kind==='gear'?'#102331':kind==='status'?'#162B38':kind==='tab'?'#283A45':'#142430'):'#EAF1F7';
  const inset=kind==='gear'?4:3;
  const metalColors=useMemo(()=>night?['#C8DDE5','#526C7A','#1A2D37','#314855','#6C8795','#20323E']:['#647786','#9EB0BD','#F6F8FA','#9BAEBC','#647482','#9CAFBF'],[night]);
  const edgeColors=useMemo(()=>[tone,night?'#334A58':'#B6C5D0',tone],[tone,night]);
  const rail=kind==='coach'?`M19 3 H341 M19 41 H341`:kind==='button'?'M15 3 H159 M15 41 H159':kind==='tab'?'M6 29 H103':'';
  return useMemo(()=><DriveCanvas w={w} h={h}>
    {night&&active&&neon&&kind!=='panel'&&<Path path={path} style="stroke" strokeWidth={3.5} color={tone} opacity={.36}><BlurMask blur={3} style="normal"/></Path>}
    <Path path={path}><LinearGradient start={vec(0,0)} end={vec(w*.95,h)} colors={[face,night?'#0C1C27':'#F7FAFC',face]} positions={[0,.42,1]}/></Path>
    <Group clip={path}>
      {active&&<Circle cx={kind==='vital'?6:w/2} cy={kind==='vital'?8:h*.95} r={Math.max(w*.64,h*.92)}><RadialGradient c={vec(kind==='vital'?6:w/2,kind==='vital'?8:h*.95)} r={Math.max(w*.64,h*.92)} colors={[tone,'transparent']} /></Circle>}
      {/* Keep the luminous material restrained: a dark tinted coat preserves text contrast. */}
      <Path path={path} color={night?'#07131E':'#F7FAFC'} opacity={active?.76:.24}/>
      {plated&&kind!=='gear'&&<Group><Path path={weave(w,h,7)} style="stroke" strokeWidth={3.1} color={night?'#D7F1FF':'#607A8D'} opacity={.055}/><Path path={weave(w,h,7,true)} style="stroke" strokeWidth={.8} color={night?'#020A10':'#95A9B8'} opacity={.24}/></Group>}
      {kind==='gear'&&<Group>{stripes[0]&&<Path path={stripes[0]} style="stroke" strokeWidth={1.45} color="#D7F1FF" opacity={.035}/>} {stripes[1]&&<Path path={stripes[1]} style="stroke" strokeWidth={.65} color="#020A10" opacity={.14}/>}</Group>}
      <Path path={path}><LinearGradient start={vec(0,0)} end={vec(w,h)} colors={night?['rgba(214,245,255,0.13)','rgba(214,245,255,0.028)','transparent','rgba(214,245,255,0.025)']:['rgba(255,255,255,0.15)','rgba(255,255,255,0.04)','transparent','transparent']} positions={[0,.43,.46,1]}/></Path>
    </Group>
    <Path path={path} style="stroke" strokeWidth={kind==='gear'?3.5:1.2}><LinearGradient start={vec(0,0)} end={vec(w*.35,h)} colors={plated?metalColors:edgeColors} positions={plated?[0,.18,.34,.66,.87,1]:[0,.48,1]}/></Path>
    <Group transform={[{translateX:inset},{translateY:inset},{scaleX:(w-2*inset)/w},{scaleY:(h-2*inset)/h}]}>
      <Path path={path} style="stroke" strokeWidth={plated?.9:.65} opacity={.76}><LinearGradient start={vec(0,0)} end={vec(w,h)} colors={plated?metalColors:edgeColors}/></Path>
    </Group>
    {active&&neon&&kind!=='panel'&&<Group>
      <Path path={path} style="stroke" strokeWidth={1.15} color={tone} opacity={.82}/>
      {!!rail&&<Group><Path path={rail} style="stroke" strokeWidth={2.5} color={tone} opacity={.6}><BlurMask blur={2.2} style="normal"/></Path><Path path={rail} style="stroke" strokeWidth={1.3}><LinearGradient start={vec(0,0)} end={vec(w,0)} colors={[C.dim,tone,C.dim]}/></Path></Group>}
    </Group>}
    {kind==='vital'&&active&&<Group><Path path="M4 43 V12 Q4 4 12 4 H50 M63 116 H103 Q110 116 110 108 V79" style="stroke" strokeWidth={2.2} color={tone} opacity={.72}><BlurMask blur={2} style="solid"/></Path></Group>}
    {kind==='status'&&<Group><Path path="M5 33 V17 L15 7 H59 M301 45 H344 L354 35 V19" style="stroke" strokeWidth={3.4}><LinearGradient start={vec(0,0)} end={vec(w,h)} colors={metalColors}/></Path><Path path="M62 5 l4 -4 m0 4 l4 -4 m0 4 l4 -4 m0 4 l4 -4 m205 50 l4 -4 m0 4 l4 -4 m0 4 l4 -4 m0 4 l4 -4" style="stroke" strokeWidth={1.9} color="#526C7A"/></Group>}
    {kind==='panel'&&active&&<Group><EmissionPath path={path} color={tone} kind="edge" width={.85} strength={.86} core="#FFD996"/><Path path={PANEL_HASH} color={tone} opacity={.9}/></Group>}
    {kind==='gear'&&<Group>
      <Path path={GEAR_SPECULAR} style="stroke" color="#B5CDD9" strokeWidth={1.1} opacity={.86}/>
      {active?<EmissionPath path={GEAR_EMISSION} color={tone} kind="edge" width={1.7} strength={.91} core="#C4F9FF"/>:<Path path={GEAR_EMISSION} style="stroke" color={tone} opacity={.18} strokeWidth={1}/>}
    </Group>}
  </DriveCanvas>,[w,h,kind,night,tone,active,path,stripes,plated,neon,face,inset,rail,metalColors,edgeColors]);
});
