import { useSyncExternalStore } from 'react';
import { Storage } from 'expo-sqlite/kv-store';
import { AT_FINAL, AT_RATIOS, MT_FINAL, MT_RATIOS } from './simModel';

export type DriveMode = 'daily' | 'backroad' | 'circuit' | 'drag';
export type Settings = {
  units: 'imperial' | 'metric';
  theme: 'night' | 'day';
  transmission: 'MT' | 'AT';
  tireCircM: number;
  autoRecord: boolean;
  flipLateral: boolean;
  driveMode: DriveMode;
  oilWarmC: number; // below this, oil is "still warming up"
  oilHotC: number;
  coolantHotC: number;
  catHotC: number; // charge-air temp heat-soak threshold (57 °C = 135 °F)
  tireColdC: number; // TPMS air temp below this = cold (blue)
  tireHotC: number; // above this = hot (orange); +15 = overheated (red)
  stealth: boolean; // dim, low-power Live screen
};

const DEFAULTS: Settings = {
  units: 'imperial', theme: 'night', transmission: 'MT', tireCircM: 2.09, autoRecord: true, flipLateral: false,
  driveMode: 'daily', oilWarmC: 80, oilHotC: 130, coolantHotC: 108, catHotC: 57, tireColdC: 25, tireHotC: 55, stealth: false,
};

let current: Settings = DEFAULTS;
try {
  const raw = Storage.getItemSync('settings');
  if (raw) current = { ...DEFAULTS, ...JSON.parse(raw) };
} catch {}
const ls = new Set<() => void>();

export const settings = () => current;
export function setSettings(p: Partial<Settings>) {
  current = { ...current, ...p };
  try { Storage.setItemSync('settings', JSON.stringify(current)); } catch {}
  ls.forEach((l) => l());
}
export const useSettings = () => useSyncExternalStore((l) => { ls.add(l); return () => ls.delete(l); }, () => current);

/** Gear from engine vs wheel speed. null = clutch in / neutral / coasting between gears. */
export function gearFrom(rpm: number, speedKmh: number, s: Settings = current): number | null {
  if (speedKmh < 4 || rpm < 600) return null;
  const wheelRpm = (speedKmh / 3.6 / s.tireCircM) * 60;
  const overall = rpm / wheelRpm;
  const [ratios, fd] = s.transmission === 'MT' ? [MT_RATIOS, MT_FINAL] : [AT_RATIOS, AT_FINAL];
  let best: number | null = null, err = 0.07;
  ratios.forEach((r, i) => {
    const e = Math.abs(overall / (r * fd) - 1);
    if (e < err) { err = e; best = i + 1; }
  });
  return best;
}
