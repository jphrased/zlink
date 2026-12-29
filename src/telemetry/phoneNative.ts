/** Phone-side native helpers that live in the local zlink-wear Expo module (Android only). */
import { requireOptionalNativeModule } from 'expo';
import { PermissionsAndroid, Platform } from 'react-native';

/** The last car head unit that connected over Bluetooth: when, and when it left (0 = still connected). */
export type HeadUnit = { name: string; address: string; seenAt: number; goneAt: number };
export type NativeFix = { lat: number; lon: number; alt: number | null; speed: number | null; heading: number | null; t: number; /** alt is above mean sea level (older builds and phones: plain GPS height) */ msl?: boolean; /** how far off the position may be, m (older builds: missing) */ acc?: number | null; altAcc?: number | null };
type N = {
  startSoundMeter?(): boolean; stopSoundMeter?(): void; getSoundLevel?(): number | null;
  listBondedDevices?(): { name: string; address: string }[];
  setCar?(name: string | null, address: string | null): void;
  getCar?(): { name: string | null; address: string | null };
  headUnit?(): HeadUnit | null;
  carState?(): { connectedAt: number; disconnectedAt: number };
  canDrawOverlays?(): boolean; openOverlaySettings?(): void;
  consumeAutoStart?(): string | null;
  ignoresBatteryOptimizations?(): boolean; isBackgroundRestricted?(): boolean; requestUnrestrictedBattery?(): void; openAppSettings?(): void;
  notify?(id: number, title: string, text: string): boolean;
  tripServiceState?(): string; screenOn?(): boolean;
  startMotion?(): boolean; stopMotion?(): void; startLocation?(intervalMs: number): boolean; stopLocation?(): void;
  addListener(event: 'motion', fn: (e: { v: number[] }) => void): { remove(): void };
  addListener(event: 'location', fn: (e: NativeFix) => void): { remove(): void };
};
const n = requireOptionalNativeModule<N>('ZLinkWear');

// ---- cabin sound level: in-memory RMS only; nothing is recorded ----
export async function startSoundMeter(): Promise<boolean> {
  if (!n?.startSoundMeter || Platform.OS !== 'android') return false;
  const ok = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
    title: 'Cabin sound level', message: 'ZLink measures how loud the cabin is (exhaust, turbo spool) from the microphone level. Nothing is recorded or saved.', buttonPositive: 'Allow',
  });
  return ok === 'granted' && n.startSoundMeter();
}
export const stopSoundMeter = () => n?.stopSoundMeter?.();
export const soundLevel = (): number | null => n?.getSoundLevel?.() ?? null;

// ---- drive GPS + G-sensor that keep running while another app is in front (DriveSensors.kt) ----
/** v = linear acceleration x,y,z (m/s²), gravity x,y,z (m/s², points up), rotation x,y,z (rad/s), barometer (hPa, 0 = none yet; newer builds). null = old build or no sensor. */
export function startNativeMotion(fn: (v: number[]) => void): { remove(): void } | null {
  if (!n?.startMotion) return null;
  const sub = n.addListener('motion', (e) => fn(e.v));
  let ok = false;
  try { ok = n.startMotion(); } catch { /* fall back to expo-sensors */ }
  if (!ok) { sub.remove(); return null; }
  return { remove() { sub.remove(); n?.stopMotion?.(); } };
}
/** Location permission must already be granted. speed in m/s. */
export function startNativeLocation(intervalMs: number, fn: (f: NativeFix) => void): { remove(): void } | null {
  if (!n?.startLocation) return null;
  const sub = n.addListener('location', fn);
  let ok = false;
  try { ok = n.startLocation(intervalMs); } catch { /* fall back to expo-location */ }
  if (!ok) { sub.remove(); return null; }
  return { remove() { sub.remove(); n?.stopLocation?.(); } };
}

// ---- car head unit ----
export const bondedDevices = () => n?.listBondedDevices?.() ?? [];
export const setCarDevice = (name: string | null, address: string | null) => n?.setCar?.(name, address);
export const carDevice = () => n?.getCar?.() ?? { name: null, address: null };
/** undefined = this build can't tell; null = no head unit has connected yet */
export const headUnit = (): HeadUnit | null | undefined => (n?.headUnit ? n.headUnit() : undefined);
export const carState = () => n?.carState?.() ?? { connectedAt: 0, disconnectedAt: 0 };
export const carConnected = () => { const s = carState(); return s.connectedAt > 0 && s.connectedAt > s.disconnectedAt; };
export const canAutoOpen = () => n?.canDrawOverlays?.() ?? false;
export const openAutoOpenSettings = () => n?.openOverlaySettings?.();
export const consumeAutoStart = () => n?.consumeAutoStart?.() ?? null;
export async function askNotifications() {
  if (Platform.OS === 'android' && Number(Platform.Version) >= 33) await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS' as any).catch(() => undefined);
}

// ---- Android system readiness (Garage → Reliability) ----
/** null = can't tell (not Android / old build). */
export const batteryUnrestricted = (): boolean | null => (n?.ignoresBatteryOptimizations ? n.ignoresBatteryOptimizations() : null);
export const backgroundRestricted = (): boolean | null => (n?.isBackgroundRestricted ? n.isBackgroundRestricted() : null);
export const requestUnrestrictedBattery = () => n?.requestUnrestrictedBattery?.();
export const openAppSettings = () => n?.openAppSettings?.();
export const notifyCaution = (id: number, title: string, text: string) => n?.notify?.(id, title, text) ?? false;

// ---- drive black box: is Android letting ZLink run? ----
/** The "Recording drive" foreground service: "running (location+connectedDevice)", "refused by Android: …", … (null = old build). */
export const tripServiceState = (): string | null => { try { return n?.tripServiceState ? n.tripServiceState() : null; } catch { return null; } };
/** Screen on (interactive)? null = can't tell. */
export const screenOn = (): boolean | null => { try { return n?.screenOn ? n.screenOn() : null; } catch { return null; } };
