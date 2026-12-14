import { useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { useSettings } from '../telemetry/settings';

const NIGHT = {
  bg: '#0A0B0C', // near-black (same as the landscape cockpit)
  panel: '#121315', // matte graphite
  panel2: 'rgba(255,255,255,0.06)',
  line: 'rgba(255,255,255,0.07)',
  highlight: 'rgba(255,255,255,0.05)', // inner top edge on cards
  text: '#EDEEF0',
  dim: 'rgba(255,255,255,0.58)',
  faint: 'rgba(255,255,255,0.34)',
  accent: '#F5C400', // Z-Yellow: active mode, RPM sweep, primary controls
  accent2: '#00E5FF', // turbo cyan: boost
  good: '#00E676', // emerald: throttle, optimal grip
  warn: '#F5B800',
  hot: '#FF2A3C', // crimson: redline, braking, high push
  cold: '#4D8DFF',
  violet: '#B57BFF',
};
const DAY: typeof NIGHT = {
  bg: '#F2F3F5', panel: 'rgba(255,255,255,0.92)', panel2: 'rgba(0,0,0,0.05)', line: 'rgba(0,0,0,0.09)', highlight: 'rgba(255,255,255,0.9)',
  text: '#0B0D12', dim: 'rgba(0,0,0,0.58)', faint: 'rgba(0,0,0,0.36)',
  accent: '#C99500', accent2: '#0094B8', good: '#0FA35A', warn: '#C99500', hot: '#E0172C', cold: '#2563EB', violet: '#7C4DDB',
};

/** Fonts: Chakra Petch for headers and labels, JetBrains Mono for every live number. Loaded in App.tsx. */
export const F = {
  head: 'ChakraPetch_700Bold',
  headItalic: 'ChakraPetch_700Bold_Italic',
  label: 'ChakraPetch_600SemiBold',
  mono: 'JetBrainsMono_700Bold',
  monoMed: 'JetBrainsMono_500Medium',
};
export const RADIUS = 14;

/** Current palette. Mutated in place when the theme changes; the app remounts so everything re-reads it. */
export const C = { ...NIGHT };
export function applyTheme(t: 'night' | 'day') { Object.assign(C, t === 'day' ? DAY : NIGHT); }

/** Styles that follow the theme: `const useS = themed(() => StyleSheet.create({...}))`. */
export function themed<T>(mk: () => T) {
  return () => {
    const theme = useSettings().theme;
    return useMemo(mk, [theme]);
  };
}

/** green -> amber -> red for 0..1 intensity */
export function heat(x: number): string {
  x = Math.max(0, Math.min(1, x || 0));
  const stops = [[0, 230, 118], [245, 184, 0], [255, 120, 30], [255, 42, 60]];
  const p = x * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(p)), f = p - i;
  const c = stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export const pushLabel = (score: number) => (score >= 60 ? 'ATTACK' : score >= 35 ? 'SPIRITED' : 'CRUISE');
export const pushColor = (score: number) => (score >= 60 ? C.hot : score >= 35 ? C.accent : C.good);
