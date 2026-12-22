/** Portrait Drive only: bounded, stationary light recipes. No global theme changes. */
export const EMISSION = {
  led: { wide: 6.5, tight: 2.6, outerAlpha: .34, midAlpha: .88 },
  needle: { wide: 5.0, tight: 1.8, outerAlpha: .35, midAlpha: .83 },
  arc: { wide: 4.5, tight: 1.8, outerAlpha: .19, midAlpha: .48 },
  edge: { wide: 4.2, tight: 1.3, outerAlpha: .30, midAlpha: .76 },
  dot: { wide: 6, tight: 2.3, outerAlpha: .35, midAlpha: .83 },
} as const;
export type EmissionKind = keyof typeof EMISSION;
export function emissionCore(color: string, t = .72) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return '#EAFBFF';
  const v = parseInt(color.slice(1),16);
  return '#' + [v>>16,(v>>8)&255,v&255].map(c=>Math.round(c+(255-c)*t).toString(16).padStart(2,'0')).join('');
}
export const GEAR_METAL = 'M12 2 H25 L32 9 H52 L59 2 H72 Q77 2 81 10 L82 12 V30 L76 39 V77 L82 86 V104 Q82 109 73 114 H59 L52 107 H32 L25 114 H12 Q5 114 2 104 V86 L8 77 V39 L2 30 V12 Q2 5 12 2 Z';
export const GEAR_EMISSION = 'M10 39 L13 43 V73 L10 77 M74 39 L71 43 V73 L74 77 M32 9 H52 M32 107 H52';
export const GEAR_SPECULAR = 'M5 24 V12 Q7 7 13 5 H24 L30 11 M60 5 H72 Q77 5 79 12 M77 98 V104 L71 110 H62 M12 110 H22';
export const PANEL_EMISSION = 'M9 2 H167 Q174 2 174 9 V22 Q174 28 167 28 H115 L108 32 H9 Q2 32 2 25 V9 Q2 2 9 2 Z';
export const PANEL_HASH = 'M119 30 l5 -3 h3 l-5 3 z M127 30 l5 -3 h3 l-5 3 z M135 30 l5 -3 h3 l-5 3 z M143 30 l5 -3 h3 l-5 3 z M151 30 l5 -3 h3 l-5 3 z';
/** Faint procedural weave, drawn only within the gear lens. */
export function gearWeave(w:number,h:number,step=3.6,reverse=false) {
  return Array.from({length:Math.ceil((w+h)/step)},(_,i)=>{
    const x=i*step-h;
    return reverse?`M${x} ${h} L${x+h} 0`:`M${x} 0 L${x+h} ${h}`;
  }).join(' ');
}
