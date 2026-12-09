export const C = {
  bg: '#07080A',
  panel: '#101217',
  panel2: '#161A21',
  line: '#232833',
  text: '#F2F4F8',
  dim: '#8A93A6',
  faint: '#4A5162',
  accent: '#FFB21A', // amber, like the Z's gauge glow
  accent2: '#3DD6FF',
  good: '#35E08A',
  warn: '#FFB21A',
  hot: '#FF3B4E',
};
export const F = { mono: 'monospace' };

/** green -> amber -> red for 0..1 intensity */
export function heat(x: number): string {
  x = Math.max(0, Math.min(1, x));
  const stops = [[53, 224, 138], [255, 210, 26], [255, 120, 30], [255, 40, 70]];
  const p = x * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(p)), f = p - i;
  const c = stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
