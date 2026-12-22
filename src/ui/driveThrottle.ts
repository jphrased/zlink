import { clamp01, segmentFill } from './driveCluster';

export const THROTTLE_SEGMENTS = 17;
export const THROTTLE_TRACK = 'M12 10 H142 L155 6 H193 L184 28 H1 Z';
export const THROTTLE_WELL = 'M14 12 H144 L157 8 H189 L182 26 H5 Z';
const xAt = (i:number) => 15 + i * 10;
export function throttleSegment(i:number, fill:number) {
  const x=xAt(i), end=x+8*clamp01(fill);
  return `M${x} 13 H${end} L${end-5.5} 26 H${x-5.5} Z`;
}
/** Match the visible partial segment exactly; the pointer never indicates a larger pedal value. */
export function throttleLead(level:number) {
  const n=clamp01(level)*THROTTLE_SEGMENTS;
  if(n===0)return null;
  const i=Math.min(THROTTLE_SEGMENTS-1,Math.ceil(n)-1);
  return xAt(i)+8*segmentFill(level,i,THROTTLE_SEGMENTS);
}
export function throttleFlame(lead:number) {
  const x=Math.max(40,Math.min(183,lead));
  return { outer:`M${x-36} 13 C${x-26} 10 ${x-28} 5 ${x-15} 3 Q${x-17} 10 ${x-8} 6 Q${x-1} 4 ${x+7} 2 Q${x+2} 8 ${x+3} 12 L${x+1} 14 Z`,
    core:`M${x-20} 13 Q${x-14} 9 ${x-5} 6 Q${x-7} 10 ${x+1} 10 L${x+2} 13 Z`};
}
