import { useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { useSettings } from '../telemetry/settings';

const NIGHT = {
  bg: '#000000', // true black for OLED
  panel: '#0E1014',
  panel2: '#161A21',
  line: '#21262F',
  text: '#F2F4F8',
  dim: '#8A93A6',
  faint: '#4A5162',
  accent: '#FFB21A', // amber, like the Z's gauge glow
  accent2: '#3DD6FF',
  good: '#35E08A',
  warn: '#FFB21A',
  hot: '#FF3B4E',
  cold: '#4D8DFF',
};
const DAY: typeof NIGHT = {
  bg: '#F3F4F6', panel: '#FFFFFF', panel2: '#E7E9EE', line: '#D9DCE3', text: '#0B0D12', dim: '#5B6475', faint: '#9AA2B1',
  accent: '#D98A00', accent2: '#0090C0', good: '#14A35A', warn: '#D98A00', hot: '#E0172C', cold: '#2563EB',
};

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
  const stops = [[53, 224, 138], [255, 210, 26], [255, 120, 30], [255, 40, 70]];
  const p = x * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(p)), f = p - i;
  const c = stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
