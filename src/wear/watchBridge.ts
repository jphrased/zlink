/**
 * Wear OS / Galaxy Watch companion bridge (phone side).
 *
 * What this file does on its own: defines the message protocol, the wrist haptic patterns,
 * cue throttling, tile updates, and heart-rate ingestion into trips. It talks to the watch
 * through an optional native module, `ZLinkWear`.
 *
 * What it needs that JavaScript can't provide (see docs/feature-spec-v0.5.md §4.1):
 *  1. A small Expo native module (Kotlin, in modules/zlink-wear) on the phone that wraps
 *     Google's Wearable Data Layer (MessageClient / DataClient from play-services-wearable).
 *  2. A separate Wear OS app (Kotlin + Compose for Wear OS) installed on the watch:
 *     Health Services for live heart rate, the Vibrator API for the patterns below, and a
 *     Tiles API tile for Oil Temp + Push Score. It must share the phone app's package name
 *     (com.jay.zlink) and signing key so the Data Layer pairs them. It is sideloaded to the
 *     watch over Wi-Fi ADB; Expo can't build Wear OS apps.
 * Until both exist, every call here is a safe no-op and `watchAvailable()` is false.
 */
import { NativeEventEmitter, NativeModules } from 'react-native';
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
};
const native: NativeWear | undefined = (NativeModules as any).ZLinkWear;
const emitter = native ? new NativeEventEmitter(native as any) : null;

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

let lastTile = 0;
/** Tile / complication data, at most once a second (the watch tile refreshes itself less often). */
export function pushTile(d: { oilC: number | null; push: number; gear: number | null }, now = Date.now()) {
  if (now - lastTile < 1000) return;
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
  if (!emitter) return () => undefined;
  const sub = emitter.addListener('message', (raw: unknown) => {
    const e = raw as { path: string; json: string };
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
