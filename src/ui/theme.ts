import { useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { useSettings } from '../telemetry/settings';

/**
 * Slate-glass cockpit design system (2026-12-16). Deep slate-navy canvas, translucent slate cards with a thin
 * slate border, ice-cyan as the one interactive accent. Amber (warn) and crimson (hot) are reserved for shift
 * thresholds, warnings and MARK ISSUE; they never follow the accent.
 */
export const SLATE = {
  canvas: '#0B111E',
  card: 'rgba(19,28,46,0.82)',
  cardSolid: '#131C2E',
  border: 'rgba(148,163,184,0.16)',
  borderTop: 'rgba(186,230,253,0.14)', // lit top edge of glass cards
  ice: '#38BDF8',
  iceSoft: 'rgba(56,189,248,0.14)',
  iceGlow: 'rgba(56,189,248,0.45)',
  amber: '#F5A524',
  crimson: '#F43F5E',
};

const NIGHT = {
  bg: SLATE.canvas,
  panel: SLATE.card,
  panel2: 'rgba(148,163,184,0.08)',
  line: SLATE.border,
  highlight: SLATE.borderTop, // inner top edge on cards
  text: '#E8EEF7',
  dim: 'rgba(203,213,225,0.66)',
  faint: 'rgba(148,163,184,0.62)',
  accent: SLATE.ice, // ice cyan: active tabs, gauges, bars, primary controls
  accent2: '#7DD3FC', // lighter ice: boost traces and G trails, distinct from the accent fill
  good: '#34D399', // emerald: in range, optimal grip
  warn: SLATE.amber, // amber: shift thresholds and warnings only
  hot: SLATE.crimson, // crimson: redline, braking, critical, MARK ISSUE
  cold: '#60A5FA',
  violet: '#A78BFA',
};
const DAY: typeof NIGHT = {
  bg: '#EEF2F7', panel: 'rgba(255,255,255,0.92)', panel2: 'rgba(15,23,42,0.05)', line: 'rgba(15,23,42,0.10)', highlight: 'rgba(255,255,255,0.9)',
  text: '#0B111E', dim: 'rgba(15,23,42,0.60)', faint: 'rgba(15,23,42,0.40)',
  accent: '#0284C7', accent2: '#0369A1', good: '#059669', warn: '#C27803', hot: '#E11D48', cold: '#2563EB', violet: '#7C3AED',
};

/** Fonts: Chakra Petch for headers and labels, JetBrains Mono for every live number. Loaded in App.tsx. */
export const F = {
  head: 'ChakraPetch_700Bold',
  headItalic: 'ChakraPetch_700Bold_Italic',
  label: 'ChakraPetch_600SemiBold',
  mono: 'JetBrainsMono_700Bold',
  monoMed: 'JetBrainsMono_500Medium',
};
export const RADIUS = 16;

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
  const stops = [[52, 211, 153], [245, 165, 36], [251, 113, 60], [244, 63, 94]];
  const p = x * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(p)), f = p - i;
  const c = stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export const pushLabel = (score: number) => (score >= 60 ? 'ATTACK' : score >= 35 ? 'SPIRITED' : 'CRUISE');
export const pushColor = (score: number) => (score >= 60 ? C.hot : score >= 35 ? C.warn : C.good);
