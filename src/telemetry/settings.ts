import { useSyncExternalStore } from 'react';
import { Storage } from 'expo-sqlite/kv-store';
import { AT_FINAL, AT_RATIOS, MT_FINAL, MT_RATIOS } from './simModel';

export type DriveMode = 'daily' | 'backroad' | 'circuit' | 'drag';
export type Settings = {
  units: 'imperial' | 'metric';
  /** auto: watch link, trips and (later) car-Bluetooth sessions start by themselves. manual: you start them. */
  linkMode: 'auto' | 'manual';
  /** last OBD adapter that worked (auto-upgrade a phone-only session) */
  lastAdapter: { ble: string } | { classic: string } | null;
  /** spoken callouts (oil ready, 0-60, bookmark): never, only when no watch is linked, or always */
  voiceCallouts: 'off' | 'noWatch' | 'always';
  /** cabin sound level from the mic (memory-only RMS, nothing recorded) */
  cabinDb: boolean;
  /** start a phone-only session when the car's Bluetooth connects */
  carAutoStart: boolean;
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
  // v0.5 · Garage → Advanced (verification flags + vehicle setup)
  speedSource: 'rear' | 'abs4'; // what PID 0D speed is measured from (rear driven wheels, or the 4-wheel ABS average)
  iatLocation: 'postIc' | 'preTurbo'; // where PID 0F intake temp sits: after the intercooler (charge air) or before the turbos (ambient)
  opcDelete: boolean; // OPC solenoid deleted/blocked: skip the OPC step check and hide P06DA
  upgradedHx: boolean; // upgraded heat exchanger fitted (heat-soak predictor starts with a smaller per-pull rise)
  curbKg: number; // RZ34 Performance 6MT ≈ 1,604 kg (3,536 lb)
  driverKg: number;
  cdA: number; // drag area, m² (Cd × frontal area)
  opcRpm: number; // rpm where the OPC solenoid is expected to switch to high pressure (community figure, tunable)
  haptics: boolean; // phone vibration for shift / rev-match / critical alerts
  voiceCues: boolean; // short spoken cues over the phone/car audio
  watch: boolean; // Wear OS companion (needs the watch app)
  shiftLeadMs: number; // circuit/drag shift cue fires this early (reaction time)
  weather: boolean; // fetch Open-Meteo conditions at trip start (sends the rounded start location to open-meteo.com)
  ai: 'cloud' | 'rules' | 'off'; // race-engineer engine: cloud = Claude with your own key (falls back to rules), rules = on-device only
};

const DEFAULTS: Settings = {
  linkMode: 'auto', lastAdapter: null, voiceCallouts: 'noWatch', cabinDb: false, carAutoStart: true, units: 'imperial', theme: 'night', transmission: 'MT', tireCircM: 2.12, autoRecord: true, flipLateral: false,
  driveMode: 'daily', oilWarmC: 79.4, oilHotC: 130, coolantHotC: 108, catHotC: 57.2, tireColdC: 25, tireHotC: 55, stealth: false,
  speedSource: 'rear', iatLocation: 'postIc', opcDelete: false, upgradedHx: false, curbKg: 1604, driverKg: 80, cdA: 0.66, opcRpm: 3500,
  haptics: true, voiceCues: false, watch: false, shiftLeadMs: 250, weather: true, ai: 'cloud',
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
  let best: number | null = null, err = 0.08; // ±8 % (FS6R31A spec)
  ratios.forEach((r, i) => {
    const e = Math.abs(overall / (r * fd) - 1);
    if (e < err) { err = e; best = i + 1; }
  });
  return best;
}
