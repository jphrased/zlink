import { clamp01 } from './driveCluster';
export const tempPoint = (angle:number,radius:number)=>({x:48+Math.cos(angle)*radius,y:48+Math.sin(angle)*radius});
export function tempArc(frac:number,radius=35) {
  const a=tempPoint(Math.PI,radius),b=tempPoint(Math.PI+Math.PI*clamp01(frac),radius);
  return `M ${a.x} ${a.y} A ${radius} ${radius} 0 0 1 ${b.x} ${b.y}`;
}
