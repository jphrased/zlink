/**
 * Wear OS / Galaxy Watch companion bridge (phone side).
 *
 * What this file does on its own: defines the message protocol, the wrist haptic patterns,
 * cue throttling, tile updates, and heart-rate ingestion into trips. It talks to the watch
 * through an optional native module, `ZLinkWear`.
 *
 * The native pieces:
 *  1. modules/zlink-wear: local Expo module (Kotlin) wrapping Google's Wearable Data Layer
 *     (NodeClient + MessageClient from play-services-wearable). Autolinked from ./modules.
 *  2. wear/: the separate Wear OS app (Kotlin + Compose for Wear OS) for the watch: wrist
 *     haptics, live screen, heart rate. Same applicationId (com.jay.zlink) and signing key
 *     as the phone app so the Data Layer pairs them. CI publishes it as ZLink-Wear.apk;
 *     it is sideloaded to the watch over Wi-Fi ADB (docs/watch-sideload.md).
 * If the module is missing (e.g. Expo Go or web), every call here is a safe no-op.
 */
import { requireOptionalNativeModule } from 'expo';
import type { CueKind } from '../telemetry/cues';
import { appendBiometrics } from '../db/trips';

// ---- protocol (both apps must agree) ----
export const PATHS = {
  cue: '/zlink/cue', // phone → watch: { kind, pattern }
  tile: '/zlink/tile', // phone → watch: { oilC, push, gear, t }
  hr: '/zlink/hr', // watch → phone: { t, bpm }
  hello: '/zlink/hello', // watch → phone on launch: { version }
} as const;

/**
 * Vibration patterns for VibrationEffect.createWaveform(timings, amplitudes, -1):
 * timings alternate off/on in ms; amplitudes 0–255 per segment (0 = off). Watches without
 * amplitude control fall back to on/off.
 */
export type Pattern = { timings: number[]; amplitudes: number[] };
export const PATTERNS: Record<'single' | 'double' | 'triple' | 'heat' | 'critical' | 'revMatch' | 'soft', Pattern> = {
  single: { timings: [0, 35], amplitudes: [0, 190] }, // daily: one crisp tap at your sweet spot
  double: { timings: [0, 70, 90, 70], amplitudes: [0, 230, 0, 230] }, // sport: firm double pulse
  triple: { timings: [0, 60, 45, 60, 45, 60], amplitudes: [0, 255, 0, 255, 0, 255] }, // race: urgent triple burst
  heat: { timings: [0, 90, 90, 90, 90, 90], amplitudes: [0, 140, 0, 140, 0, 140] }, // heat soak: soft triple pulse
  critical: { timings: [0, 1200], amplitudes: [0, 255] }, // knock / oil pressure: continuous buzz
  revMatch: { timings: [0, 40], amplitudes: [0, 160] }, // blip landed in the window
  soft: { timings: [0, 30], amplitudes: [0, 90] },
};
const PATTERN_FOR: Record<CueKind, keyof typeof PATTERNS> = {
  shift: 'double', shiftDaily: 'single', shiftSport: 'double', shiftRace: 'triple', heatSoak: 'heat', knock: 'critical', oilPressure: 'critical', revMatch: 'soft', revMatchHit: 'revMatch', reconnect: 'soft',
};

type NativeWear = {
  isPaired(): Promise<boolean>;
  sendMessage(path: string, json: string): Promise<void>;
  addListener(event: 'message', fn: (e: { path: string; json: string }) => void): { remove(): void };
  status?(): Promise<WatchStatus>;
};
export type WatchStatus = { linked: string[]; withApp: string[]; listening: boolean; error?: string };

/** Garage diagnostics: is a watch linked, and does the Data Layer see the ZLink watch app on it. */
export async function watchStatus(): Promise<WatchStatus | null> {
  if (!native?.status) return null;
  try { return await native.status(); } catch { return null; }
}
const native = requireOptionalNativeModule<NativeWear>('ZLinkWear');

let paired = false;
export async function initWatch(): Promise<boolean> {
  paired = native ? await native.isPaired().catch(() => false) : false;
  return paired;
}
export const watchAvailable = () => paired;

function send(path: string, body: object) {
  if (!native || !paired) return;
  native.sendMessage(path, JSON.stringify(body)).catch(() => { paired = false; });
}

/** Wrist haptic for a cue. Throttling and priority are handled by the cue dispatcher. */
export function watchCue(kind: CueKind) {
  const p = PATTERN_FOR[kind];
  send(PATHS.cue, { kind, ...PATTERNS[p] });
}

/** Garage "Test watch" button: re-checks the link and sends a double buzz, reporting exactly what happened. */
export async function testWatch(): Promise<{ ok: boolean; msg: string }> {
  if (!native) return { ok: false, msg: 'This phone build has no watch link. Install the newest ZLink.apk.' };
  if (!(await initWatch())) return { ok: false, msg: 'No watch connected to this phone (check the Galaxy Wearable app).' };
  try {
    await native.sendMessage(PATHS.cue, JSON.stringify({ kind: 'test', ...PATTERNS.double }));
    return { ok: true, msg: `Sent to the watch at ${new Date().toLocaleTimeString()}. The watch app shows when it arrives.` };
  } catch (e: any) {
    return { ok: false, msg: `Send failed: ${e?.message ?? e}` };
  }
}

let lastHeard: number | null = null;
/** Listen for anything from the watch app (hello on open, heart rate each second while open). */
export function onWatchMessage(fn: (t: number) => void): () => void {
  if (!native) return () => undefined;
  const sub = native.addListener('message', () => { lastHeard = Date.now(); paired = true; fn(lastHeard); });
  return () => sub.remove();
}
export const watchLastHeard = () => lastHeard;

let lastTile = 0;
export type TileData = { oilC: number | null; push: number; gear: number | null; rpm: number | null; target: number | null; kph: number | null; boostKpa: number | null; mode: string; imp: boolean };
/** Live data for the watch screen, 4× a second (small JSON over Bluetooth; haptic cues go separately and instantly). */
export function pushTile(d: TileData, now = Date.now()) {
  if (now - lastTile < 250) return;
  lastTile = now;
  send(PATHS.tile, { ...d, t: now });
}

// ---- heart rate ingestion ----
let latest: { t: number; bpm: number } | null = null;
let pending: { t: number; hr: number }[] = [];
let tripId: number | null = null;
let flushTimer: ReturnType<typeof setInterval> | null = null;

/** The latest heart rate if it is fresh (< 3 s old), for stamping into the live sample as `v.hr`. */
export function currentHr(now = Date.now()): number | null {
  return latest && now - latest.t < 3000 ? latest.bpm : null;
}

/** Set by the engine when a trip starts/stops so raw HR rows land in `biometrics` with the right trip. */
export function setHrTrip(id: number | null) {
  flush();
  tripId = id;
}

function flush() {
  if (!pending.length) return;
  const rows = pending; pending = [];
  appendBiometrics(tripId, rows).catch(() => undefined);
}

export function startHeartRate() {
  if (!native) return () => undefined;
  const sub = native.addListener('message', (e) => {
    lastHeard = Date.now();
    if (e.path === PATHS.hello) { paired = true; return; } // watch app opened after the phone connected
    if (e.path !== PATHS.hr) return;
    try {
      const m = JSON.parse(e.json) as { t: number; bpm: number };
      if (!(m.bpm > 30 && m.bpm < 230)) return; // sensor glitch
      latest = m;
      if (tripId != null) pending.push({ t: m.t, hr: Math.round(m.bpm) });
    } catch {}
  });
  flushTimer ??= setInterval(flush, 5000);
  return () => { sub.remove(); if (flushTimer) clearInterval(flushTimer); flushTimer = null; flush(); };
}
