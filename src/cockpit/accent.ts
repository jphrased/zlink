/**
 * Landscape cockpit / replay palette: near-black graphite surfaces, white tabular numerals, one accent.
 * The accent is a user choice (popover); warning, shift-cue and data-state colours are SEMANTIC and never
 * follow it, and each one is always paired with a label or icon.
 */
import { Settings, useSettings } from '../telemetry/settings';

export type AccentKey = Settings['accent'];
export const ACCENTS: { key: AccentKey; label: string; color: string }[] = [
  { key: 'ice', label: 'Ice Cyan', color: '#38BDF8' },
  { key: 'zYellow', label: 'Z-Yellow', color: '#F5C400' },
  { key: 'nismoRed', label: 'NISMO Red', color: '#E8203A' },
  { key: 'cyan', label: 'Electric Cyan', color: '#1FD2E8' },
  { key: 'amber', label: 'Amber', color: '#FF9E1B' },
  { key: 'white', label: 'White', color: '#EDEEF0' },
];
export const accentColor = (k: AccentKey | undefined) => (ACCENTS.find((a) => a.key === k) ?? ACCENTS[0]).color;
export const useAccent = () => accentColor(useSettings().accent);

/** Fixed surfaces and text (the cockpit is always dark, whatever the app theme): the slate-glass system of
 *  src/ui/theme.ts SLATE. Sub-labels are #94A3B8 or brighter. */
export const K = {
  bg: '#0B111E', rail: 'rgba(15,22,38,0.92)', panel: 'rgba(19,28,46,0.82)', panel2: 'rgba(30,41,64,0.72)', line: 'rgba(148,163,184,0.16)', line2: 'rgba(148,163,184,0.26)',
  text: '#E8EEF7', sub: '#A9B6C9', faint: '#94A3B8', ink: '#06121F', glow: 'rgba(56,189,248,0.45)', top: 'rgba(186,230,253,0.14)',
};
/** Semantic colours: same in every accent theme. */
export const SEM = { ok: '#34D399', warn: '#F5A524', crit: '#F43F5E', approach: '#2DD4BF', boost: '#7DD3FC', pedal: '#B7A4FF', gap: '#FFB020', lamp: '#FF4D4F' };
