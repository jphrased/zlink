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
 *     A background WearableListenerService (ZLinkPhoneWearableService) receives everything the
 *     watch sends, answers its handshake natively and queues bookmarks while the app is closed.
 *  2. wear/: the separate Wear OS app (Kotlin + Compose for Wear OS) for the watch: wrist
 *     haptics, live screen, heart rate. Same applicationId (com.jay.zlink) and signing key
 *     as the phone app so the Data Layer pairs them. CI publishes it as ZLink-Wear.apk;
 *     it is sideloaded to the watch over Wi-Fi ADB (docs/watch-sideload.md).
 * If the module is missing (e.g. Expo Go or web), every call here is a safe no-op.
 */
import { DRIVE_MODES, setSettings } from '../telemetry/settings';
import { parseShifterProfile, ShifterProfile } from '../../packages/telemetry-core/src/shifterProfile';
import { requireOptionalNativeModule } from 'expo';
import type { CueKind } from '../telemetry/cues';
import { appendBiometrics } from '../db/trips';

// ---- protocol (both apps must agree; see ZLinkBridge.kt) ----
export const PATHS = {
  cue: '/zlink/cue', // phone → watch: { kind, timings, amplitudes }
  frame: '/zlink/telemetry_frame', // phone → watch, ~4 Hz while a session is live
  session: '/zlink/session', // phone → watch: { active }
  cooldown: '/zlink/cooldown_prompt', // phone → watch: { sec }
  handshake: '/zlink/handshake', // watch → phone (answered natively with /zlink/handshake_ack)
  hello: '/zlink/hello', // legacy handshake
  setShiftMode: '/zlink/set_shift_mode', // watch → phone: { mode }
  driveMode: '/zlink/drive_mode', // phone → watch: { drive, t, at, re? } the phone's driving mode (auto | daily | spirited | backroad | circuit | drag), when it was changed here, and the watch pick this answers
  pickDriveMode: '/zlink/pick_drive_mode', // watch → phone: { drive, t } a driving mode picked on the watch (t in the phone's clock)
  openWatch: '/zlink/open_watch', // watch → phone: { t } something covers ZLink on the watch mid-drive: open it there again
  bookmark: '/zlink/bookmark_event', // watch → phone: { t }
  markIssue: '/zlink/mark_issue', // watch → phone: { t } "something felt off": drive black box mark with rpm/gear/boost
  diag: '/zlink/_diag', // phone native → JS only: { kind, error, stack } (Data Layer send failures); not a watch message
  bio: '/zlink/driver_biometrics', // watch → phone: { t, bpm }
  hr: '/zlink/hr', // legacy heart rate
  ping: '/zlink/ping', // phone → watch: { id } (Garage health check; the watch echoes it)
  pong: '/zlink/pong', // watch → phone: { id }
  updateStatus: '/zlink/update_status', // watch → phone: { state, build, message } (watch app updates, see src/update)
  hapticPreset: '/zlink/haptic_preset', // both ways: { preset } standard | strong | triple, sent by the side it was picked on
  hapticTest: '/zlink/haptic_test', // phone → watch: { preset } plays Get Ready then Shift Now (parked only)
  calibrate: '/zlink/calibrate', // phone → watch: {} asks the watch to open Calibrate Shifter (notification); {guided, sid} = phone-guided
  calibCmd: '/zlink/calib_cmd', // phone → watch: { sid, cmd, key? } pick (key N/1-6/R) | retry | review | redo | save | cancel | ping (guided calibration)
  calibState: '/zlink/calib_state', // watch → phone: guided calibration state (wear CalibRemote.kt, src/wear/calibWizard.ts)
  gateProfile: '/zlink/gate_profile', // watch → phone: { at, confidence, gates: { N:[w,x,y,z], 1:…, R:…, WHEEL:… } }
  watchLog: '/zlink/watch_log', // watch → phone: { lines: [{ t, kind, text }] } session log (activity, service, link, cues)
} as const;

/**
 * The driving mode is one choice shared by both: picked on the phone (PATHS.driveMode) or on the watch
 * (PATHS.pickDriveMode), the last pick counts. This one is only whether the watch's shift buzzes play.
 */
export type WatchShiftMode = 'auto' | 'stealth';
export const WATCH_MODES: { id: WatchShiftMode; label: string; detail: string }[] = [
  { id: 'auto', label: 'ON', detail: 'The watch uses the same drive mode as this phone, picked on either one: its shift points, its name on the watch face, and buzzes for Get Ready and Shift Now.' },
  { id: 'stealth', label: 'STEALTH', detail: 'No shift buzzes. Safety and heat alerts stay on.' },
];
/** Older versions let the watch keep Street, Spirited or Track over the phone's mode: those now follow the phone. */
export const followPhone = (m: unknown): WatchShiftMode => (m === 'stealth' ? 'stealth' : 'auto');

/**
 * Wrist waveforms for VibrationEffect.createWaveform(timings, amplitudes, -1): timings alternate
 * off/on in ms; amplitudes 0–255 (0 = off). The watch has the same table built in (HapticWaves.kt)
 * and uses it by `kind`; the timings travel too so the two can never disagree.
 */
export type Pattern = { timings: number[]; amplitudes: number[] };
export const PATTERNS = {
  // shift cues (mode-aware)
  street: { timings: [0, 35], amplitudes: [0, 140] },
  spiritedPre: { timings: [0, 30, 45, 30], amplitudes: [0, 160, 0, 160] },
  spiritedShift: { timings: [0, 85], amplitudes: [0, 240] },
  track: { timings: [0, 45, 30, 45, 30, 80], amplitudes: [0, 255, 0, 255, 0, 255] },
  // engine and thermal protection
  warmup: { timings: [0, 50, 70, 90], amplitudes: [0, 150, 0, 230] },
  heat: { timings: [0, 240, 180, 240], amplitudes: [0, 255, 0, 255] },
  knock: { timings: [0, 25, 25, 25, 25, 25, 25, 25], amplitudes: [0, 255, 0, 255, 0, 255, 0, 255] },
  critical: { timings: [0, 1200], amplitudes: [0, 255] },
  // driver habit and track
  shifterRest: { timings: [0, 25, 120, 25], amplitudes: [0, 110, 0, 110] },
  launch1: { timings: [0, 60], amplitudes: [0, 180] },
  launch2: { timings: [0, 60], amplitudes: [0, 200] },
  launchGo: { timings: [0, 140], amplitudes: [0, 255] },
  hit60: { timings: [0, 70, 50, 110], amplitudes: [0, 220, 0, 255] },
  bookmark: { timings: [0, 18], amplitudes: [0, 110] },
  cooldownDone: { timings: [0, 80, 100, 80], amplitudes: [0, 160, 0, 160] },
  revMatch: { timings: [0, 40], amplitudes: [0, 160] },
  soft: { timings: [0, 30], amplitudes: [0, 90] },
  // shift light (ring + Coach), v1.0 after the first in-car test (old cues were too short to feel over the wheel):
  // Standard: Get Ready = two short taps, Shift Now = one longer firm pulse. Over-rev keeps its own rapid urgent buzz.
  slReady: { timings: [0, 60, 80, 60], amplitudes: [0, 220, 0, 220] },
  slShift: { timings: [0, 300], amplitudes: [0, 255] },
  slOver: { timings: [0, 30, 25, 30, 25, 30, 25, 30], amplitudes: [0, 255, 0, 255, 0, 255, 0, 255] },
  // Strong preset (default): Jay's double pulse to get ready, a longer pulse to shift
  slReadyStrong: { timings: [0, 120, 60, 120], amplitudes: [0, 255, 0, 255] },
  slShiftStrong: { timings: [0, 450], amplitudes: [0, 255] },
  // Triple preset (to try on the Watch Ultra): Jay's sustained triple pulse to shift
  slShiftTriple: { timings: [0, 220, 50, 220, 50, 300], amplitudes: [0, 255, 0, 255, 0, 255] },
  calibLock: { timings: [0, 80, 60, 160], amplitudes: [0, 200, 0, 255] },
} satisfies Record<string, Pattern>;
export type WatchCueKind = keyof typeof PATTERNS;

/**
 * Phone cues that also go to the wrist; shift / heat / knock come from watchCoach.ts. On a drive the wrist gets shift
 * cues and danger only (Jay, 2026-12-25). The rev-match tick is gone: on that day's drive it buzzed 10 times, each time
 * while braking and slowing down, as the falling rpm passed through the blip window.
 */
export const PHONE_TO_WRIST: Partial<Record<CueKind, WatchCueKind>> = { oilPressure: 'critical', lowVoltage: 'critical' };

type NativeWear = {
  isPaired(): Promise<boolean>;
  sendMessage(path: string, json: string): Promise<void>;
  addListener(event: 'message', fn: (e: { path: string; json: string }) => void): { remove(): void };
  status?(): Promise<WatchStatus>;
  setSession?(active: boolean): void;
  getShiftMode?(): string;
  setShiftMode?(mode: string): void;
  drainPending?(): { path: string; json: string }[];
  setTopology?(t: string): void;
  listSoloTrips?(): string[];
  readSoloTrip?(id: string): string | null;
  deleteSoloTrip?(id: string): boolean;
  watchBuild?(): number;
  openOnWatch?(uri: string): void;
  sendWatchUpdate?(path: string, build: number): Promise<number>;
};
export type WatchStatus = { linked: string[]; withApp: string[]; listening: boolean; error?: string };
const native = requireOptionalNativeModule<NativeWear>('ZLinkWear');

/** Garage diagnostics: is a watch linked, and does the Data Layer see the ZLink watch app on it. */
export async function watchStatus(): Promise<WatchStatus | null> {
  if (!native?.status) return null;
  try { return await native.status(); } catch { return null; }
}

let paired = false;
export async function initWatch(): Promise<boolean> {
  paired = native ? await native.isPaired().catch(() => false) : false;
  return paired;
}
export const watchAvailable = () => paired;
/** The ZLink Wear native module is in this build (false on web / tests / builds without the watch link). */
export const watchNative = () => !!native;

let diagHandler: ((kind: 'watchSendFail', detail: string, stack: string | null) => void) | null = null;
/** Drive black box: watch link failures (a send rejected, the native Data Layer reporting an error). */
export function onWatchDiag(fn: typeof diagHandler) { diagHandler = fn; }

let lastRecheck = 0;
/**
 * One failed send used to mark the watch unpaired for the rest of the app's life: on Dec 17 a send failed during
 * the 3 h the phone sat parked, and the next drive sent the watch nothing (15 shift cues "not delivered", no heart
 * rate). Now a lost link is re-checked at most every RECHECK_MS while there is something to send.
 */
export const RECHECK_MS = 10_000;
export function shouldRecheck(isPaired: boolean, now: number, last: number): boolean { return !isPaired && now - last >= RECHECK_MS; }
function send(path: string, body: object) {
  if (!native) return;
  if (!paired) {
    const now = Date.now();
    if (shouldRecheck(paired, now, lastRecheck)) { lastRecheck = now; initWatch().catch(() => undefined); }
    return;
  }
  native.sendMessage(path, JSON.stringify(body)).catch((e) => {
    paired = false;
    lastRecheck = Date.now();
    diagHandler?.('watchSendFail', `${path}: ${e?.message ?? e}`, e?.stack ? String(e.stack) : null);
  });
}

const pings = new Map<string, (t: number) => void>();
/** Round trip phone → watch → phone in ms, or null if the watch didn't answer within timeoutMs. */
export function pingWatch(timeoutMs = 3000): Promise<number | null> {
  if (!native) return Promise.resolve(null);
  const id = Math.random().toString(36).slice(2, 10);
  const t0 = Date.now();
  return new Promise((res) => {
    const timer = setTimeout(() => { pings.delete(id); res(null); }, timeoutMs);
    pings.set(id, (t) => { clearTimeout(timer); res(t - t0); });
    native.sendMessage(PATHS.ping, JSON.stringify({ id, t: t0 })).catch(() => { clearTimeout(timer); pings.delete(id); res(null); });
  });
}

/** Wrist haptic by watch kind (throttling is done by the caller). */
export function watchBuzz(kind: WatchCueKind) {
  send(PATHS.cue, { kind, ...PATTERNS[kind] });
}
/**
 * Shift-light stage change, sent the moment it happens so the ring changes colour with the buzz:
 * ready = single tap (not in Street, where the target is advice), shift = double tap (Street keeps its soft tick),
 * overRev = urgent buzz, post = colour only (quality tint), no buzz.
 */
export type HapticPreset = 'standard' | 'strong' | 'triple';
/** Shift-light cue kind for a preset (the watch maps the same way in HapticWaves.forPreset). */
export function presetKind(kind: WatchCueKind, preset: HapticPreset): WatchCueKind {
  if (preset === 'standard') return kind;
  if (kind === 'slReady') return 'slReadyStrong';
  if (kind === 'slShift') return preset === 'triple' ? 'slShiftTriple' : 'slShiftStrong';
  return kind;
}
/**
 * Shift-light cue to the watch. `meta` = the shared shift event (session id, sequence, phone time): the watch
 * plays each once and drops duplicates and stale ones (telemetry-core CueGate / watch CueGate.kt).
 */
export function shiftLightCue(ev: 'ready' | 'shift' | 'overRev' | 'post', eff: string | null, next: number | null, q: string | null, meta?: { sid: string; seq: number; t: number }) {
  const extra = { sl: ev, next, q, ...(meta ? { sid: meta.sid, seq: meta.seq, t: meta.t } : {}) };
  if (ev === 'post') return send(PATHS.cue, { kind: 'slPost', ...extra });
  const street = eff === 'street';
  const kind: WatchCueKind | null = ev === 'ready' ? (street ? null : 'slReady') : ev === 'shift' ? (street ? 'street' : 'slShift') : 'slOver';
  send(PATHS.cue, kind ? { kind, ...PATTERNS[kind], ...extra } : { kind: 'slStage', ...extra });
}
/** Garage → Watch haptics: the preset the watch uses for Get Ready / Shift Now. */
export function sendHapticPreset(preset: HapticPreset) { send(PATHS.hapticPreset, { preset }); }
/** Parked "Test on Watch": the watch plays Get Ready, then Shift Now, with this preset. */
export async function testWatchHaptics(preset: HapticPreset): Promise<{ ok: boolean; msg: string }> {
  if (!native) return { ok: false, msg: 'This phone build has no watch link.' };
  if (!(await initWatch())) return { ok: false, msg: 'No watch connected to this phone (check the Galaxy Wearable app).' };
  try { await native.sendMessage(PATHS.hapticTest, JSON.stringify({ preset, t: Date.now() })); return { ok: true, msg: `Sent "${preset}" to the watch: Get Ready, then Shift Now.` }; }
  catch (e: any) { return { ok: false, msg: `Send failed: ${e?.message ?? e}` }; }
}
/** Phone-guided calibration: open (or resume) Calibrate Shifter on the watch in guided mode for session `sid`. */
export async function startGuidedCalibration(sid: string): Promise<{ ok: boolean; msg: string }> {
  if (!native) return { ok: false, msg: 'This phone build has no watch link.' };
  if (!(await initWatch())) return { ok: false, msg: 'No watch connected to this phone.' };
  try { await native.sendMessage(PATHS.calibrate, JSON.stringify({ t: Date.now(), guided: true, sid }));
    native.openOnWatch?.(`zlinkwatch://calibrate?sid=${encodeURIComponent(sid)}`); // opens the app there without a tap; the notification is the fallback
    return { ok: true, msg: 'Opening Calibrate Shifter on your watch…' }; }
  catch (e: any) { return { ok: false, msg: `Send failed: ${e?.message ?? e}` }; }
}
/** A button pressed in the phone's calibration wizard; the watch does the work and answers with its state. */
export function sendCalibCmd(sid: string, cmd: 'pick' | 'retry' | 'review' | 'redo' | 'save' | 'cancel' | 'ping', key?: string) { send(PATHS.calibCmd, { sid, cmd, ...(key ? { key } : {}), t: Date.now() }); }
let calibStateHandler: ((m: unknown) => void) | null = null;
/** Guided calibration state from the watch (raw; src/wear/calibWizard.ts parses it). */
export function onCalibState(fn: ((m: unknown) => void) | null) { calibStateHandler = fn; }
/**
 * Shifter calibration from the watch. Older watch builds send { at, confidence, gates }; schema-2 builds also send
 * version and the full profile (telemetry-core ShifterProfile: two passes, repeatability, ambiguous pairs), kept as-is
 * for review. The phone only needs `gates` to know the wrist is calibrated.
 */
export type GateProfile = { at: number; confidence: number | null; gates: Record<string, number[]>; version?: number; profile?: ShifterProfile | null };
let gateHandler: ((g: GateProfile) => void) | null = null;
/** The watch's saved shifter calibration (Calibrate Shifter), synced to the phone. */
export function onGateProfile(fn: (g: GateProfile) => void) { gateHandler = fn; }
let watchLogHandler: ((lines: { t: number; kind: string; text: string }[]) => void) | null = null;
/** Watch session log (activity / service / link / cue lines) for the drive black box. */
export function onWatchLog(fn: typeof watchLogHandler) { watchLogHandler = fn; }
/** Bridge from the phone's cue dispatcher (cues.ts) for the cues the watch engine doesn't own. */
export function watchCue(kind: CueKind) {
  const w = PHONE_TO_WRIST[kind];
  if (w) watchBuzz(w);
}

// ---- live data ----
export type WatchFrame = {
  rpm: number | null; gear: number | null; kph: number | null;
  oilC: number | null; coolC: number | null; iatC: number | null;
  boostKpa: number | null; peakBoostKpa: number | null;
  target: number | null; pre: number | null; eff: string | null; // effective shift mode (auto resolves to street/spirited)
  mode: WatchShiftMode; drive: string; push: number; imp: boolean; topo?: string;
  /** simulator session: the watch labels its cockpit DEMO and leaves it out of the wrist-vs-OBD check */
  sim?: boolean;
  /** Watch 1.1: phone connected but the rpm reading is stale (cues paused, watch shows RPM STALE) */
  rpmStale?: boolean;
  /** ms since the last coolant / oil temperature reading (null = none): the watch's critical face needs a fresh one */
  coolAge?: number | null; oilAge?: number | null;
  /** Garage critical limits (°C, watchTempLimits): the watch face turns red at the same reading as the phone */
  coolLimC?: number; oilLimC?: number;
  /** the car's own G: the watch takes it off the hand's motion */
  carG?: number;
  /** v0.9 shift light: stage, approach fill 0..1, gear to shift into, post-shift quality */
  sl?: string; slFill?: number; slNext?: number | null; slQ?: string | null;
};
let lastFrame = 0;
/**
 * Frames for the watch cockpit (small JSON over Bluetooth; buzzes go separately and instantly): ~4 Hz,
 * ~10 Hz while the shift light is lit so the ring fills smoothly.
 */
export function sendFrame(f: WatchFrame, now = Date.now(), fast = false) {
  if (now - lastFrame < (fast ? 100 : 250)) return;
  lastFrame = now;
  send(PATHS.frame, { ...f, active: true, t: now });
}
/** Session on/off: the watch unlocks its cockpit only while a live or simulated session runs. */
let sessionSent: boolean | null = null;
export function setWatchSession(active: boolean) {
  // every failed auto-connect ends with "session off": tell the watch once, not a dozen times (Dec 24)
  if (!active && sessionSent === false) return;
  sessionSent = active;
  native?.setSession?.(active);
  if (!active) send(PATHS.session, { active: false, t: Date.now() });
}
/** Tells the watch a session started, so it can offer the cockpit even if its app is closed. */
export function sendWake() {
  openDriveOnWatch(); // no tap needed; the watch only shows its "drive started" notification when this didn't work
  send('/zlink/wake_session', { t: Date.now() });
}
function openDriveOnWatch() { native?.openOnWatch?.('zlinkwatch://drive'); }
export function cooldownPrompt(sec: number) {
  send(PATHS.cooldown, { sec, t: Date.now() });
}

// ---- shift mode (shared with the watch; the native side persists it and mirrors a DataItem) ----
let shiftMode: WatchShiftMode = followPhone(native?.getShiftMode?.());
const modeListeners = new Set<(m: WatchShiftMode) => void>();
export const getWatchShiftMode = () => shiftMode;
export function setWatchShiftMode(m: WatchShiftMode, fromWatch = false) {
  shiftMode = m;
  if (!fromWatch) native?.setShiftMode?.(m);
  modeListeners.forEach((l) => l(m));
}
// ---- driving mode: picked on the phone or on the watch; the last pick counts ----
let driveMode: string | null = null;
let driveModeAt = 0; // when it was last changed; 0 = not since the app started
let driveModeSent: string | null = null; // what the watch was last told; null = tell it again
function pushDriveMode(re?: number) {
  if (!native || driveMode == null) return;
  if (!paired) { send(PATHS.driveMode, {}); return; } // only looks for the watch again; the mode goes out when it answers
  const m = driveMode;
  driveModeSent = m;
  native.sendMessage(PATHS.driveMode, JSON.stringify({ drive: m, t: Date.now(), at: driveModeAt, ...(re != null ? { re } : {}) })).catch(() => { driveModeSent = null; });
}
/** The driving mode changed on the phone (or the app started): the watch shows and follows the same one. */
export function setWatchDriveMode(m: string) {
  if (m === driveMode) return;
  if (driveMode != null) driveModeAt = Date.now();
  driveMode = m;
  pushDriveMode();
}
/** A mode picked on the watch, maybe while the phone was away: used unless the phone's was changed after it. Always answered. */
function pickedOnWatch(m: { drive?: unknown; t?: unknown }) {
  const t = Number(m.t) || Date.now();
  const mode = DRIVE_MODES.find((x) => x === m.drive);
  if (mode && t >= driveModeAt) {
    if (mode !== driveMode) setSettings({ driveMode: mode });
    driveModeAt = t;
  }
  pushDriveMode(t);
}
export function onWatchShiftMode(fn: (m: WatchShiftMode) => void) { modeListeners.add(fn); return () => { modeListeners.delete(fn); }; }

// ---- everything the watch sends: one always-on hub ----
let lastHeard: number | null = null;
const heardListeners = new Set<(t: number) => void>();
let bookmarkHandler: ((t: number) => void) | null = null;
let soloHandler: (() => void) | null = null;
let carHandler: ((connected: boolean) => void) | null = null;
let eventHandler: ((path: string, m: any) => void) | null = null;
/** Wrist kinematics and launch-timer messages from the watch (/zlink/wrist_shift, /zlink/habit, /zlink/launch_arm). */
export function onWatchEvent(fn: (path: string, m: any) => void) { eventHandler = fn; }
export function sendToWatch(path: string, body: object) { send(path, body); }
/** Car head-unit Bluetooth connected / disconnected (from the native receiver). */
export function onCarBt(fn: (connected: boolean) => void) { carHandler = fn; }
/** Called when a watch-only trip lands in the inbox (and once at start for anything left over). */
export function onSoloTrip(fn: () => void) { soloHandler = fn; setTimeout(fn, 3000); }
export const soloInbox = () => native?.listSoloTrips?.() ?? [];
export const readSoloTrip = (id: string) => native?.readSoloTrip?.(id) ?? null;
export const deleteSoloInbox = (id: string) => { native?.deleteSoloTrip?.(id); };
/** Transport acceptance is best-effort; watch redelivery is safe because the persisted trip key is unique. */
export async function ackSoloTrip(id: string): Promise<boolean> {
  if (!native) return false;
  try { await native.sendMessage('/zlink/solo_trip_ack', JSON.stringify({ id })); return true; } catch { return false; }
}
/** Tells the native side the current topology (included in the watch handshake reply). */
export function setPhoneTopology(t: string) { native?.setTopology?.(t); }
/** The engine registers this so watch bookmarks land in the active trip. */
export function onWatchBookmark(fn: (t: number) => void) { bookmarkHandler = fn; }
let markHandler: ((t: number) => void) | null = null;
/** The engine registers this: the watch's MARK ISSUE button (or triple-press Back) drops a black-box mark. */
export function onWatchMarkIssue(fn: (t: number) => void) { markHandler = fn; }
export function onWatchMessage(fn: (t: number) => void): () => void { heardListeners.add(fn); return () => { heardListeners.delete(fn); }; }
export const watchLastHeard = () => lastHeard;

let hub: { remove(): void } | null = null;
/** Call once at app start. Safe to call again. */
export function initWatchHub() {
  if (!native || hub) return;
  hub = native.addListener('message', (e) => handle(e.path, e.json, false));
  if (native.getShiftMode?.() !== shiftMode) native.setShiftMode?.(shiftMode); // a Street / Spirited / Track saved by an older version
  for (const m of native.drainPending?.() ?? []) handle(m.path, m.json, true); // e.g. bookmarks while the app was closed
}

function handle(path: string, json: string, replay: boolean) {
  let m: any = {};
  try { m = JSON.parse(json); } catch {}
  if (path === PATHS.diag) { if (!replay) diagHandler?.('watchSendFail', String(m.error ?? 'Data Layer error'), m.stack ? String(m.stack) : null); return; }
  if (!replay) {
    lastHeard = Date.now();
    paired = true;
    heardListeners.forEach((l) => l(lastHeard!));
    // the watch app just opened, or it missed the last change
    if (path === PATHS.handshake || driveModeSent !== driveMode) pushDriveMode();
  }
  switch (path) {
    case PATHS.pong: {
      const p = pings.get(m.id);
      if (p) { pings.delete(m.id); p(Date.now()); }
      return;
    }
    case PATHS.setShiftMode:
      setWatchShiftMode(followPhone(m.mode), followPhone(m.mode) === m.mode); // an older watch app's Track goes back as auto
      break;
    case PATHS.pickDriveMode:
      pickedOnWatch(m);
      return;
    case PATHS.openWatch:
      if (!replay) openDriveOnWatch();
      return;
    case PATHS.hapticPreset: // picked on the watch: Garage shows the same choice (nothing is sent back)
      if (m.preset === 'standard' || m.preset === 'strong' || m.preset === 'triple') setSettings({ watchHaptic: m.preset });
      return;
    case '/zlink/wrist_shift':
    case '/zlink/habit':
    case '/zlink/launch_arm':
      if (!replay) eventHandler?.(path, m);
      return;
    case '/zlink/car_bt':
      carHandler?.(!!m.connected);
      return;
    case '/zlink/solo_trip':
      soloHandler?.();
      break;
    case PATHS.gateProfile:
      if (m && typeof m.gates === 'object') gateHandler?.({ at: Number(m.at ?? Date.now()), confidence: m.confidence != null ? Number(m.confidence) : null, gates: m.gates, version: typeof m.version === 'number' ? m.version : undefined, profile: parseShifterProfile(m.profile) });
      return;
    case PATHS.calibState:
      if (!replay) calibStateHandler?.(m);
      return;
    case PATHS.watchLog:
      if (Array.isArray(m.lines)) watchLogHandler?.(m.lines.filter((l: any) => l && typeof l.t === 'number').map((l: any) => ({ t: l.t, kind: String(l.kind ?? 'watch'), text: String(l.text ?? '') })));
      return;
    case PATHS.updateStatus:
      if (!replay || m.state === 'installed' || m.state === 'failed') updateStatusHandler?.({ state: String(m.state ?? ''), build: Number(m.build ?? -1), message: m.message ? String(m.message) : null });
      return;
    case PATHS.bookmark:
      bookmarkHandler?.(typeof m.t === 'number' ? m.t : Date.now());
      break;
    case PATHS.markIssue:
      markHandler?.(typeof m.t === 'number' ? m.t : Date.now());
      break;
    case PATHS.bio:
    case PATHS.hr:
      if (!(m.bpm > 30 && m.bpm < 230)) return; // sensor glitch
      latest = { t: m.t ?? Date.now(), bpm: m.bpm };
      if (tripId != null) pending.push({ t: latest.t, hr: Math.round(m.bpm) });
      break;
  }
}

// ---- heart rate ingestion ----
let latest: { t: number; bpm: number } | null = null;
let pending: { t: number; hr: number }[] = [];
let tripId: number | null = null;
let flushTimer: ReturnType<typeof setInterval> | null = null;

/** The latest heart rate if it is fresh (< 5 s old; Health Services batches), for stamping into the live sample as `v.hr`. */
export function currentHr(now = Date.now()): number | null {
  return latest && now - latest.t < 5000 ? latest.bpm : null;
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

/** Starts periodic flushing of heart-rate rows; returns a stop function. */
export function startHeartRate() {
  initWatchHub();
  flushTimer ??= setInterval(flush, 5000);
  return () => { if (flushTimer) clearInterval(flushTimer); flushTimer = null; flush(); };
}

// ---- watch app updates (phone pushes ZLink-Wear.apk; the watch asks before installing) ----
export type WatchUpdateStatus = { state: string; build: number; message: string | null };
let updateStatusHandler: ((s: WatchUpdateStatus) => void) | null = null;
export function onWatchUpdateStatus(fn: ((s: WatchUpdateStatus) => void) | null) { updateStatusHandler = fn; }
/** The watch app's build from its last handshake; -1 = not seen yet, or a watch app older than 0.8 (no updater). */
export const watchAppBuild = (): number => { try { return native?.watchBuild?.() ?? -1; } catch { return -1; } };
export const canPushWatchUpdate = () => !!native?.sendWatchUpdate;
/** Streams the APK to the watch over the Data Layer. Resolves with the number of watches that got it. */
export async function pushWatchUpdate(path: string, build: number): Promise<number> {
  if (!native?.sendWatchUpdate) throw new Error('Watch link not available in this build');
  return native.sendWatchUpdate(path, build);
}
