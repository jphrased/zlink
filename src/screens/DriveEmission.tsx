/** Three-layer Skia light source: diffuse bloom, saturated bleed, crisp pastel core.
 * All three are stationary. Animation belongs exclusively to existing UI-thread WOT effects. */
import React, { memo, useMemo } from 'react';
import { BlurMask, Circle, Group, Path, RadialGradient, Skia, vec, type SkPath } from '@shopify/react-native-skia';
import { EMISSION, emissionCore, type EmissionKind } from '../ui/driveEmission';
import { DriveCanvas } from './DriveCanvas';
import { C } from '../ui/theme';

export const EmissionPath = memo(function EmissionPath({path,color,width=2,kind='needle',strength=1,core,round=true}:{path:string|SkPath;color:string;width?:number;kind?:EmissionKind;strength?:number;core?:string;round?:boolean}){
  const p=useMemo(()=>typeof path==='string'?Skia.Path.MakeFromSVGString(path):path,[path]);
  const hot=useMemo(()=>core??emissionCore(color),[core,color]);
  const m=EMISSION[kind],night=C.bg!=='#EEF2F7',cap=round?'round':'butt';
  if(!p||strength<=0)return null;
  return <Group>
    {night&&<><Path path={p} style="stroke" strokeWidth={width+2.4} strokeCap={cap} color={color} opacity={m.outerAlpha*strength} blendMode="screen"><BlurMask blur={m.wide} style="normal"/></Path>
    <Path path={p} style="stroke" strokeWidth={width+1.7} strokeCap={cap} color={color} opacity={m.midAlpha*strength} blendMode="plus"><BlurMask blur={m.tight} style="normal"/></Path></>}
    <Path path={p} style="stroke" strokeWidth={width} strokeCap={cap} color={night?hot:color} opacity={Math.min(1,strength+.20)}/>
  </Group>;
});

export const EmissionOrb = memo(function EmissionOrb({x,y,r,color,kind='led'}:{x:number;y:number;r:number;color:string;kind?:'led'|'dot'}){
  const m=EMISSION[kind],night=C.bg!=='#EEF2F7';
  const shader=useMemo(()=><RadialGradient c={vec(x-r*.22,y-r*.32)} r={r*1.15} colors={[emissionCore(color,.9),emissionCore(color,.5),color]} positions={[0,.45,1]}/>,[x,y,r,color]);
  return <Group>
    {night&&<><Circle cx={x} cy={y} r={r*1.65} color={color} opacity={m.outerAlpha} blendMode="screen"><BlurMask blur={m.wide} style="normal"/></Circle><Circle cx={x} cy={y} r={r*1.05} color={color} opacity={m.midAlpha} blendMode="plus"><BlurMask blur={m.tight} style="normal"/></Circle></>}
    <Circle cx={x} cy={y} r={r}>{shader}</Circle>
    <Circle cx={x-r*.24} cy={y-r*.3} r={r*.32} color="#E9FBFF" opacity={.95}/>
  </Group>;
});

/** Local cyan light behind the numerals, not a full-panel glow or text animation. */
export const DriveHeroGlow = memo(function DriveHeroGlow({kind,active}:{kind:'speed'|'gear';active:boolean}){
  const {w,h,x,y,r}=kind==='speed'?{w:110,h:76,x:37,y:30,r:43}:{w:84,h:116,x:42,y:56,r:36};
  const light=useMemo(()=><>
    <Circle cx={x} cy={y} r={r} blendMode="screen"><RadialGradient c={vec(x,y)} r={r} colors={['rgba(44,202,248,.20)','rgba(24,116,193,.09)','transparent']} positions={[0,.43,1]}/></Circle>
    <Circle cx={x} cy={y} r={r*.72} blendMode="plus"><RadialGradient c={vec(x,y)} r={r*.72} colors={['rgba(65,218,254,.13)','transparent']}/></Circle>
  </>,[x,y,r]);
  if(!active||C.bg==='#EEF2F7')return null;
  return <DriveCanvas w={w} h={h}>{light}</DriveCanvas>;
});
