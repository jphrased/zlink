/** Web QA equivalent: SVG Gaussian bloom, matched to the Skia emission recipe. */
import React,{memo,useId} from 'react';
import {StyleSheet} from 'react-native';
import Svg,{Circle,Defs,FeGaussianBlur,Filter,G,Path,RadialGradient,Stop} from 'react-native-svg';
import {EMISSION,emissionCore,type EmissionKind} from '../ui/driveEmission';
import {C} from '../ui/theme';
const useID=()=>useId().replace(/[^a-zA-Z0-9_-]/g,'');
export const EmissionPath=memo(function EmissionPath({path,color,width=2,kind='needle',strength=1,core,round=true}:{path:string;color:string;width?:number;kind?:EmissionKind;strength?:number;core?:string;round?:boolean}){
  const id=useID(),m=EMISSION[kind],night=C.bg!=='#EEF2F7';
  if(strength<=0)return null;
  return <G>
    <Defs><Filter id={'wide'+id} x="-200%" y="-200%" width="500%" height="500%"><FeGaussianBlur stdDeviation={m.wide}/></Filter><Filter id={'tight'+id} x="-200%" y="-200%" width="500%" height="500%"><FeGaussianBlur stdDeviation={m.tight}/></Filter></Defs>
    {night&&<><Path d={path} fill="none" stroke={color} strokeWidth={width+2.4} strokeLinecap={round?'round':'butt'} opacity={m.outerAlpha*strength} filter={'url(#wide'+id+')'}/><Path d={path} fill="none" stroke={color} strokeWidth={width+1.7} strokeLinecap={round?'round':'butt'} opacity={m.midAlpha*strength} filter={'url(#tight'+id+')'}/></>}
    <Path d={path} fill="none" stroke={night?core??emissionCore(color):color} strokeWidth={width} strokeLinecap={round?'round':'butt'} opacity={Math.min(1,strength+.20)}/>
  </G>;
});
export const EmissionOrb=memo(function EmissionOrb({x,y,r,color,kind='led'}:{x:number;y:number;r:number;color:string;kind?:'led'|'dot'}){
  const id=useID(),m=EMISSION[kind],night=C.bg!=='#EEF2F7';
  return <G><Defs><Filter id={'wide'+id} x="-200%" y="-200%" width="500%" height="500%"><FeGaussianBlur stdDeviation={m.wide}/></Filter><Filter id={'tight'+id} x="-200%" y="-200%" width="500%" height="500%"><FeGaussianBlur stdDeviation={m.tight}/></Filter><RadialGradient id={'orb'+id} cx="27%" cy="22%" rx="100%" ry="100%"><Stop offset="0" stopColor={emissionCore(color,.9)}/><Stop offset=".45" stopColor={emissionCore(color,.5)}/><Stop offset="1" stopColor={color}/></RadialGradient></Defs>
    {night&&<><Circle cx={x} cy={y} r={r*1.65} fill={color} opacity={m.outerAlpha} filter={'url(#wide'+id+')'}/><Circle cx={x} cy={y} r={r*1.05} fill={color} opacity={m.midAlpha} filter={'url(#tight'+id+')'}/></>}
    <Circle cx={x} cy={y} r={r} fill={'url(#orb'+id+')'}/><Circle cx={x-r*.24} cy={y-r*.3} r={r*.32} fill="#E9FBFF" opacity={.95}/>
  </G>;
});
export const DriveHeroGlow=memo(function DriveHeroGlow({kind,active}:{kind:'speed'|'gear';active:boolean}){
  const id=useID();
  if(!active||C.bg==='#EEF2F7')return null;
  const {w,h,x,y,r}=kind==='speed'?{w:110,h:76,x:37,y:30,r:43}:{w:84,h:116,x:42,y:56,r:36};
  return <Svg pointerEvents="none" width="100%" height="100%" viewBox={`0 0 ${w} ${h}`} style={StyleSheet.absoluteFill}><Defs><RadialGradient id={'hero'+id}><Stop offset="0" stopColor="#2CCAF8" stopOpacity={.30}/><Stop offset=".43" stopColor="#1874C1" stopOpacity={.09}/><Stop offset="1" stopColor="#1874C1" stopOpacity={0}/></RadialGradient></Defs><Circle cx={x} cy={y} r={r} fill={'url(#hero'+id+')'}/></Svg>;
});
