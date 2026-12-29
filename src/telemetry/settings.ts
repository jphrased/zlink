import { useSyncExternalStore } from 'react';
import { Storage } from 'expo-sqlite/kv-store';
import { ratioGear } from '../../packages/telemetry-core/src/gearRatio';
import { COOLANT_HOT_C, OIL_HOT_C } from '../../packages/telemetry-core/src/domain/health/limits';
import { DEFAULT_TIRES, migrateTires, TireSetup } from './tires';

export type DriveMode = 'daily' | 'spirited' | 'backroad' | 'circuit' | 'drag';
/** What the mode bar holds: AUTO (smart, default for fresh installs) or an explicit drive mode. */
export type ModeChoice = 'auto' | DriveMode;
/** Every mode the watch may pick (wear DriveMode.kt has the same list). */
export const DRIVE_MODES: readonly ModeChoice[] = ['auto', 'daily', 'spirited', 'backroad', 'circuit', 'drag'];
/** The drive mode features run with: AUTO behaves as Daily everywhere except the shift point (telemetry-core autoMode). */
export const concreteMode = (m: ModeChoice): DriveMode => (m === 'auto' ? 'daily' : m);
export type Settings = {
  units: 'imperial' | 'metric';
  /** auto: watch link, trips and (later) car-Bluetooth sessions start by themselves. manual: you start them. */
  linkMode: 'auto' | 'manual';
  /** last OBD adapter that worked (auto-upgrade a phone-only session) */
  lastAdapter: { ble: string } | { classic: string } | null;
  /** one switch for everything ZLink says: never, short callouts while no watch is linked, or always (adds "Shift" and the recap) */
  spokenCues: 'off' | 'noWatch' | 'always';
  /** cabin sound level from the mic (memory-only RMS, nothing recorded) */
  cabinDb: boolean;
  /** start a phone-only session when the car's Bluetooth connects */
  carAutoStart: boolean;
  /** odometer at the end of the last recording with the adapter, km (sessionGuard.missedStart) */
  lastOdoKm?: number | null;
  theme: 'night' | 'day';
  transmission: 'MT' | 'AT';
  tireCircM: number; // rear (driven) rolling circumference, derived from tires.rear, then learned from drives
  /** 'learned' once steady cruising in 4th-6th corrected tireCircM (gearRatio.learnTireCirc); tire edits reset it */
  tireCircSource?: 'tires' | 'learned';
  /** this car sends its speed in 2 km/h steps, rounded down (learned while driving: crossCheck.ts) */
  speedSteps?: boolean;
  tires: TireSetup; // front/rear sizes (staggered on the RZ34)
  /** one-time Garage tire updates applied (tires.ts migrateTires) */
  tiresV?: number;
  autoRecord: boolean;
  flipLateral: boolean;
  /** AUTO adapts the shift point (Daily / Spirited / Backroad); explicit modes behave exactly as before */
  driveMode: ModeChoice;
  oilWarmC: number; // below this, oil is "still warming up"
  oilHotC: number;
  coolantHotC: number;
  catHotC: number; // charge-air temp heat-soak threshold (57 °C = 135 °F)
  stealth: boolean; // dim, low-power Live screen
  // v0.5 · Garage → Advanced (verification flags + vehicle setup)
  iatLocation: 'postIc' | 'preTurbo'; // where PID 0F intake temp sits: after the intercooler (charge air) or before the turbos (ambient)
  opcDelete: boolean; // OPC solenoid deleted/blocked: skip the OPC step check and hide P06DA
  upgradedHx: boolean; // upgraded heat exchanger fitted (heat-soak predictor starts with a smaller per-pull rise)
  curbKg: number; // RZ34 Performance 6MT ≈ 1,604 kg (3,536 lb)
  driverKg: number;
  cdA: number; // drag area, m² (Cd × frontal area)
  opcRpm: number; // rpm where the OPC solenoid is expected to switch to high pressure (community figure, tunable)
  haptics: boolean; // phone vibration for shift / rev-match / critical alerts
  /** Signature sounds (src/audio/sounds.ts): which moments make a sound; silent = off */
  soundProfile: 'signature' | 'minimal' | 'motorsport' | 'silent';
  soundVolume: 'low' | 'medium' | 'full'; // on top of the phone's media volume
  watch: boolean; // Wear OS companion (needs the watch app)
  /** Live tab follows motion: enters Drive once fresh motion is confirmed, back to Showroom when the trip ends (src/ui/liveView.ts) */
  liveFollowMotion: boolean;
  /** road, light and heat effects around the 3D car; its own motion stays on */
  carFx: boolean;
  /** Driver DNA card in Live > Showroom, and reading earlier drives for it */
  driverDna: boolean;
  shiftLeadMs: number; // reaction time: shift cues fire this early, plus the measured rpm delay (shiftCues.ts)
  weather: boolean; // fetch Open-Meteo conditions at trip start (sends the rounded start location to open-meteo.com)
  ai: 'cloud' | 'rules' | 'off'; // race-engineer engine: cloud = your own Gemini or Claude key (falls back to rules), rules = on-device only
  /** Cloud provider for the race engineer: Gemini (free AI Studio key), OpenAI or Claude (paid keys). */
  aiProvider: 'gemini' | 'openai' | 'claude';
  // v0.8 · shift cues
  /** Below this speed ZLink hides rev-match blip targets (assumed S-Mode low-speed cutoff; not confirmed in the manual). */
  blipMinKmh: number;
  /** Live vitals tiles, 6 keys: built-ins (oil, coolant, cat, timing, battery, push) or a feature-slot id (oilPress, wgdc, transTemp…). */
  liveTiles: string[];
  /** Factory service planner schedule. */
  serviceSchedule: 'normal' | 'severe' | 'track';
  /** 93 AKI first; octane and ethanol are stored separately on fill-ups. */
  lastFuel: { aki: number; ethanolPct: number };
  /** Seen the Nissan OBD-II device caution (Garage onboarding). */
  obdCautionSeen: boolean;
  /** Run a parked adapter check (resting voltage, sleep) before live polling starts. */
  parkedCheck: boolean;
  /** Data → Verify Sensors: channels whose latest gauge check matched (alerts for unverified slot channels stay off). */
  verifiedSensors: string[];
  /** Engine Health: setup names typed in the drawer, each used for drives from its date on (a logged mod works the same way). */
  healthTags?: { tag: string; at: number }[];
  /** v0.9 Google Drive trip inbox (Garage → Cloud & Backup). Phone = source of truth; one-way to Drive → ZLink Studio. */
  drive: DriveSyncSettings;
  /** In-app updates from the GitHub release (Garage → App updates). */
  updates: UpdateSettings;
  // v1.0 · real-world test build
  /** Trip Replay map: OpenFreeMap street map (no key) or Esri satellite (keyless). */
  replayBasemap: 'street' | 'satellite';
  /** Trip Replay camera: whole route, follow the car (flat), or 3D chase (heading-up, ~55° pitch). */
  replayView: 'overview' | 'follow' | 'chase';
  /** Trip Replay: start over at the end instead of stopping. */
  replayLoop: boolean;
  /** Where the Get Ready / Shift Now buzz plays: phone (while Coach is open), watch, or both. */
  shiftHaptics: 'phone' | 'watch' | 'both';
  /** Coach tab brightness: auto follows the app theme. Night = dimmer colours. */
  coachBright: 'auto' | 'day' | 'night';
  /** Coach shows boost under rpm. */
  coachBoost: boolean;
  /** Watch shift-buzz preset (sent to the watch; the watch can also change it). */
  watchHaptic: 'standard' | 'strong' | 'triple';
  /** shifter calibration synced from the watch (null = not calibrated): gates N/1-6/R as wrist pose */
  gateProfile: { at: number; confidence: number | null; gates: Record<string, number[]>; version?: number; profile?: import('../../packages/telemetry-core/src/shifterProfile').ShifterProfile | null } | null;
  // v1.1 · landscape cockpit / replay redesign
  /** Accent colour of the landscape cockpit and replay (warning and shift-cue colours stay fixed). */
  accent: 'ice' | 'zYellow' | 'nismoRed' | 'cyan' | 'amber' | 'white';
  /** Landscape cockpit centre: lightweight RZ34 wireframe, or the plain stage (no drawing) */
  cockpitStage: 'wireframe' | 'static';
  /** Landscape replay centre stage */
  replayStage: 'wireframe' | 'map' | 'both';
  /** Design generation the saved settings were migrated to (2 = slate glass + ice cyan). */
  design?: number;
  /** One-time heat limit update applied (migrateHeat). */
  heatV?: number;
};
export type UpdateSettings = {
  auto: boolean; // check every time ZLink opens
  autoWatch: boolean; // send a newer watch app to the watch automatically (it still asks on the watch)
  lastWatchPush: { build: number; at: number } | null;
};
export const UPDATE_DEFAULTS: UpdateSettings = { auto: true, autoWatch: true, lastWatchPush: null };
export type DriveSyncSettings = {
  enabled: boolean; // connected and syncing
  auto: boolean; // upload each trip when it finishes
  unmeteredOnly: boolean; // Wi-Fi / unmetered only (default); off = cellular allowed
  gps: boolean; // include the precise GPS route (opt-in)
  heartRate: boolean; // include watch heart rate (opt-in)
  csv: boolean; // also upload a CSV export next to each trip
};
export const DRIVE_DEFAULTS: DriveSyncSettings = { enabled: false, auto: true, unmeteredOnly: true, gps: false, heartRate: false, csv: false };

const DEFAULTS: Settings = {
  linkMode: 'auto', lastAdapter: null, spokenCues: 'noWatch', cabinDb: false, carAutoStart: true, units: 'imperial', theme: 'night', transmission: 'MT', tireCircM: 2.12, autoRecord: true, flipLateral: false,
  driveMode: 'auto', oilWarmC: 79.4, oilHotC: OIL_HOT_C, coolantHotC: COOLANT_HOT_C, heatV: 1, catHotC: 57.2, stealth: false,
  iatLocation: 'postIc', opcDelete: false, upgradedHx: false, curbKg: 1604, driverKg: 80, cdA: 0.66, opcRpm: 3500,
  haptics: true, soundProfile: 'motorsport', soundVolume: 'full', watch: false, liveFollowMotion: true, carFx: true, shiftLeadMs: 250, weather: true, ai: 'cloud', aiProvider: 'gemini',
  tires: DEFAULT_TIRES, blipMinKmh: 24.1,
  liveTiles: ['oil', 'coolant', 'cat', 'timing', 'battery', 'push'], serviceSchedule: 'normal', lastFuel: { aki: 93, ethanolPct: 0 }, obdCautionSeen: false, parkedCheck: true, verifiedSensors: [],
  drive: DRIVE_DEFAULTS,
  updates: UPDATE_DEFAULTS,
  replayBasemap: 'street', replayView: 'overview', replayLoop: false,
  shiftHaptics: 'watch', coachBright: 'auto', coachBoost: true, watchHaptic: 'strong', gateProfile: null,
  accent: 'ice', cockpitStage: 'wireframe', replayStage: 'both', design: 2,
  driverDna: true,
};

/** Slate-glass redesign (design 2): the old default Z-Yellow accent moves to Ice Cyan once; a later pick sticks. */
export function migrateDesign(s: Settings): Settings {
  if ((s.design ?? 1) >= 2) return s;
  return { ...s, accent: s.accent === 'zYellow' ? 'ice' : s.accent, design: 2 };
}

/** The old oil warning default (130 °C, 266 °F) becomes 245 °F once. Any other number was picked in Garage and stays. */
export function migrateHeat<T extends { oilHotC?: number; heatV?: number }>(s: T): T {
  if ((s.heatV ?? 0) >= 1) return s;
  return { ...s, ...(s.oilHotC === 130 ? { oilHotC: OIL_HOT_C } : {}), heatV: 1 };
}

/**
 * Settings that left the app (2026-12-25 check): the 9-speed choice (this Z is a manual), and two switches for speech,
 * now one. Speech keeps what was on: the loudest of the two old choices.
 */
export function migrateRemoved<T extends object>(s: T): T {
  const { voiceCues, voiceCallouts, smodeOverride: _m, ...rest } = s as T & Record<string, unknown>;
  const old = voiceCues != null || voiceCallouts != null;
  return { ...rest, transmission: 'MT', ...(old ? { spokenCues: voiceCues ? 'always' : voiceCallouts ?? 'noWatch' } : {}) } as unknown as T;
}

/** Saved settings → current: defaults fill new keys; one-time migrations run once each. Fresh installs start from DEFAULTS. */
export function migrateSaved(saved: Partial<Settings> | null): Settings {
  return migrateTires(migrateDesign(migrateHeat({ ...DEFAULTS, heatV: saved ? 0 : 1, ...migrateRemoved(saved ?? {}) })));
}

let current: Settings = DEFAULTS;
try {
  const raw = Storage.getItemSync('settings');
  current = migrateSaved(raw ? JSON.parse(raw) : null);
  // keep what the one-time migrations did (they run once: the saved copy carries their version marks)
  if (raw) Storage.setItemSync('settings', JSON.stringify(current));
} catch {}
const ls = new Set<() => void>();

export const settings = () => current;
export function setSettings(p: Partial<Settings>) {
  current = { ...current, ...p };
  try { Storage.setItemSync('settings', JSON.stringify(current)); } catch {}
  ls.forEach((l) => l());
}
/** Runs after every settings change, outside React. */
export const onSettings = (fn: () => void) => { ls.add(fn); return () => { ls.delete(fn); }; };
export const useSettings = () => useSyncExternalStore((l) => { ls.add(l); return () => ls.delete(l); }, () => current);

/** Gear from engine vs wheel speed. null = clutch in / neutral / coasting between gears. (Shared: telemetry-core ratioGear.) */
export function gearFrom(rpm: number, speedKmh: number, s: Settings = current): number | null {
  return ratioGear(rpm, speedKmh, s);
}
