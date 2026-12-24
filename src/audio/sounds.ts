/**
 * ZLink signature sounds: which moments make a sound, and when they stay quiet.
 * One place decides; screens and the engine only say what happened (`sound('selector')`).
 * Files, playback and Android's side: modules/zlink-sound. Coach buzzes, voice and engine alerts do not go through here.
 *
 *  - quiet while the car moves (only the Motorsport shift sound plays then)
 *  - quiet when the phone is on silent or vibrate, or in a call
 *  - never takes audio focus, so music keeps playing
 *  - clicks are skipped on Bluetooth, where they land late
 */
import { requireOptionalNativeModule } from 'expo';
import { settings } from '../telemetry/settings';
import { alertCueBusy } from '../telemetry/cues';

export type SoundKind = 'ignition' | 'handshake' | 'precision' | 'selector' | 'resolution' | 'reveal' | 'detent' | 'shift';
export type SoundProfile = 'signature' | 'minimal' | 'motorsport' | 'silent';

const MINIMAL: SoundKind[] = ['ignition', 'handshake', 'resolution'];
const SIGNATURE: SoundKind[] = [...MINIMAL, 'precision', 'selector', 'reveal', 'detent'];
export const PROFILE_SOUNDS: Record<SoundProfile, readonly SoundKind[]> = { silent: [], minimal: MINIMAL, signature: SIGNATURE, motorsport: [...SIGNATURE, 'shift'] };
export const SOUND_LEVEL = { low: 0.4, medium: 0.7, full: 1 } as const;
const CLICKS: readonly SoundKind[] = ['precision', 'selector', 'detent'];
/** the same sound again sooner than this is dropped */
const GAP_MS: Partial<Record<SoundKind, number>> = { detent: 45, shift: 400, handshake: 3000, resolution: 5000 };

/** What the car is doing, from the engine. link 'none' = no OBD or phone-only session. */
export type CarNow = { link: 'none' | 'sim' | 'real'; speed: number | null; speedAgeMs: number | null; recording: boolean };
export const MOVING_KMH = 5;
/** Moving, or recording a drive without a fresh speed to prove otherwise. The Demo Drive counts as parked. */
export function carMoving(c: CarNow): boolean {
  if (c.link !== 'real') return false;
  if (c.speed != null && c.speedAgeMs != null && c.speedAgeMs < 3000) return c.speed >= MOVING_KMH;
  return c.recording;
}

export type SoundNow = { profile: SoundProfile; moving: boolean; audible: boolean; bluetooth: boolean; alert: boolean; sinceMs: number };
/** May this sound play right now? Pure, tested in test/sounds.test.ts. */
export function allowSound(kind: SoundKind, n: SoundNow): boolean {
  if (!PROFILE_SOUNDS[n.profile].includes(kind) || !n.audible) return false;
  if (n.sinceMs < (GAP_MS[kind] ?? 40)) return false;
  if (kind === 'shift') return !n.alert; // a knock / oil / heat alert owns the moment
  if (n.moving) return false;
  return !(n.bluetooth && CLICKS.includes(kind));
}

type Native = { load(): void; release(): void; audible(): boolean; onBluetooth(): boolean; play(name: string, volume: number): boolean };
const native = requireOptionalNativeModule<Native>('ZLinkSound');
const last = new Map<SoundKind, number>();
let car: () => CarNow = () => ({ link: 'none', speed: null, speedAgeMs: null, recording: false });
let introOn = false, helloWaiting = false;

/** The engine registers how to read the car's state (keeps this file free of engine imports). */
export const setCarForSounds = (f: () => CarNow) => { car = f; };

/** Load or free the samples to match the chosen profile (app start and Garage). */
export function prepareSounds() {
  try { if (settings().soundProfile === 'silent') native?.release(); else native?.load(); } catch {}
}

/** Play it if the rules allow. Returns whether it played; never throws. */
export function sound(kind: SoundKind, now = Date.now()): boolean {
  if (!native) return false;
  try {
    const s = settings();
    if (introOn && kind !== 'ignition') { // the intro owns the speaker; "connected" is worth keeping for right after it
      if (kind === 'handshake') helloWaiting = true;
      return false;
    }
    const n: SoundNow = { profile: s.soundProfile, moving: carMoving(car()), audible: true, bluetooth: false, alert: alertCueBusy(now), sinceMs: now - (last.get(kind) ?? -Infinity) };
    if (!allowSound(kind, n)) return false; // cheap checks first, then ask Android
    n.audible = native.audible();
    n.bluetooth = CLICKS.includes(kind) && native.onBluetooth();
    if (!allowSound(kind, n) || !native.play(kind, SOUND_LEVEL[s.soundVolume])) return false;
    last.set(kind, now);
    return true;
  } catch { return false; }
}

/** Garage preview: plays at the chosen volume even while parked rules or profile would skip it, but not on silent or while moving. */
export function previewSound(kind: SoundKind): 'played' | 'silent' | 'moving' | 'unavailable' {
  if (!native) return 'unavailable';
  try {
    if (carMoving(car())) return 'moving';
    if (!native.audible()) return 'silent';
    native.load();
    return native.play(kind, SOUND_LEVEL[settings().soundVolume]) ? 'played' : 'unavailable';
  } catch { return 'unavailable'; }
}

/** Intro video: may its own soundtrack be heard? (Silent profile, silent/vibrate phone or a call: no.) */
export function introAudible(): boolean {
  if (settings().soundProfile === 'silent') return false;
  try { return native ? native.audible() : true; } catch { return true; }
}
export function setIntroPlaying(on: boolean) {
  introOn = on;
  if (!on && helloWaiting) { helloWaiting = false; sound('handshake'); }
}

/** Replay scrubbers: one click per 1/60 of the bar, only while a finger drags. */
export class ScrubClicks {
  private at: number | null = null;
  start(frac: number) { this.at = Math.floor(frac * 60); }
  /** true when the drag crossed into a new notch */
  move(frac: number): boolean {
    const b = Math.floor(frac * 60), crossed = this.at != null && b !== this.at;
    this.at = b;
    return crossed;
  }
}
