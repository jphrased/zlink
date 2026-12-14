/**
 * Landscape cockpit / replay palette: near-black graphite surfaces, white tabular numerals, one accent.
 * The accent is a user choice (popover); warning, shift-cue and data-state colours are SEMANTIC and never
 * follow it, and each one is always paired with a label or icon.
 */
import { Settings, useSettings } from '../telemetry/settings';

export type AccentKey = Settings['accent'];
export const ACCENTS: { key: AccentKey; label: string; color: string }[] = [
  { key: 'zYellow', label: 'Z-Yellow', color: '#F5C400' },
  { key: 'nismoRed', label: 'NISMO Red', color: '#E8203A' },
  { key: 'cyan', label: 'Electric Cyan', color: '#1FD2E8' },
  { key: 'amber', label: 'Amber', color: '#FF9E1B' },
  { key: 'white', label: 'White', color: '#EDEEF0' },
];
export const accentColor = (k: AccentKey | undefined) => (ACCENTS.find((a) => a.key === k) ?? ACCENTS[0]).color;
export const useAccent = () => accentColor(useSettings().accent);

/** Fixed surfaces and text (the cockpit is always dark, whatever the app theme). Sub-labels are #8E95A2 or brighter. */
export const K = {
  bg: '#0A0B0C', rail: '#0D0E10', panel: '#121315', panel2: '#17191C', line: '#1F2124', line2: '#2A2C30',
  text: '#EDEEF0', sub: '#A3AAB6', faint: '#8E95A2', ink: '#0A0B0C',
};
/** Semantic colours: same in every accent theme. */
export const SEM = { ok: '#3DDC97', warn: '#FFB020', crit: '#FF4D4F', approach: '#2DD4BF', boost: '#1FD2E8', pedal: '#B7A4FF', gap: '#FFB020', lamp: '#FF4D4F' };
