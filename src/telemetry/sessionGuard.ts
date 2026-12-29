/**
 * Session guard rules (pure, Jest-tested in test/session-guard.test.ts). Written after the two Dec 17 drives:
 *  - After key-off the app kept its Bluetooth session, GPS and IMU subscriptions alive for 3 hours in the
 *    background (battery drain), then "fast-resumed" the next drive on subscriptions Android had long since paused:
 *    the GPS position stayed frozen at the start and the G-sensor read 0.15 g on a 30-70 mph pull.
 *  - The key-off Bluetooth close was filed as an adapter dropout + app error in the NEXT trip's report.
 */

/** Engine off and no data this long: close the whole session (adapter, GPS, IMU, watch session, keep-awake). */
export const ENGINE_OFF_CLOSE_MS = 60_000;
/** Phone IMU events stop when Android pauses sensors: older than this, G falls back to OBD speed change. */
export const IMU_STALE_MS = 1_500;
/** A GPS fix older than this is not stamped into samples (no frozen position). */
export const GPS_STALE_MS = 5_000;
/** While recording, a sensor that stays silent this long is restarted (at most once per SENSOR_RESTART_MS). */
export const IMU_RESTART_AFTER_MS = 3_000;
export const GPS_RESTART_AFTER_MS = 15_000;
export const SENSOR_RESTART_MS = 30_000;
/** A watch bookmark sent this long before the trip started is a leftover from an earlier day, not this drive. */
export const BOOKMARK_PREROLL_MS = 60_000;

export const fresh = (at: number | null | undefined, now: number, maxMs: number) => at != null && now - at <= maxMs;

/** Close the session: the ECU has been silent for ENGINE_OFF_CLOSE_MS and no trip is open. */
export function shouldCloseForEngineOff(ecuSilentSince: number | null, now: number, recording: boolean): boolean {
  return !recording && ecuSilentSince != null && now - ecuSilentSince >= ENGINE_OFF_CLOSE_MS;
}

/**
 * Poll failures right after key-off are the adapter going to sleep (it drops Bluetooth), not a dropout:
 * end the session quietly instead of reconnecting (and logging an exception) for minutes or hours.
 */
export function failureIsKeyOff(ecuSilentSince: number | null, engineOff: boolean): boolean {
  // rpm reads 0 before the ECU goes quiet at key-off; a NO DATA blip mid-drive (rpm still up) stays a dropout
  void ecuSilentSince;
  return engineOff;
}

/** Restart a silent sensor while recording? */
export function shouldRestartSensor(lastAt: number | null, now: number, afterMs: number, lastRestart: number, moving = true): boolean {
  if (!moving) return false;
  if (now - lastRestart < SENSOR_RESTART_MS) return false;
  return lastAt == null || now - lastAt > afterMs;
}

/** Does a watch bookmark at time t belong to the trip that started at tripStartedAt? */
export function bookmarkBelongs(t: number, tripStartedAt: number | null, now: number): boolean {
  if (tripStartedAt == null) return false;
  return t >= tripStartedAt - BOOKMARK_PREROLL_MS && t <= now + 5_000;
}

// ---- Dec 18-20 drives: is Android letting ZLink run? ----
// Dec 18 9:56 PM: no samples for 571 s while idling (even the poll timers stopped), then the adapter was gone and the
// report filed it as a dropout + app error. GPS and the G-sensor also went quiet together for 9-20 s in three drives.
// The black box couldn't say whether the app was on screen or whether the foreground service was running.

/** A poll cycle this long means Android paused the app (timers didn't fire), not a slow adapter. */
export const APP_PAUSE_MS = 10_000;
/** After a pause at least this long, a failed poll is "the adapter went away while we were frozen", not a dropout. */
export const LONG_PAUSE_MS = 60_000;

export type RuntimeState = { appState?: string | null; screenOn?: boolean | null; service?: string | null; batteryUnrestricted?: boolean | null; backgroundRestricted?: boolean | null };

const yn = (b: boolean | null | undefined, yes: string, no: string) => (b == null ? null : b ? yes : no);

/** "app in background, screen off, recording service: running (location+connectedDevice)" */
export function runtimeText(r: RuntimeState): string {
  return [
    r.appState ? (r.appState === 'active' ? 'app on screen' : `app in ${r.appState}`) : null,
    yn(r.screenOn, 'screen on', 'screen off'),
    r.service ? `recording service: ${r.service}` : null,
    yn(r.batteryUnrestricted, 'battery: unrestricted', 'battery: optimized (Android may pause ZLink)'),
    r.backgroundRestricted ? 'background use: RESTRICTED' : null,
  ].filter(Boolean).join(', ');
}

/** Black-box note for a poll cycle that took pauseMs (null = an ordinary slow cycle, use the old note). */
export function pauseNote(pauseMs: number, r: RuntimeState): string | null {
  if (pauseMs < APP_PAUSE_MS) return null;
  const s = runtimeText(r);
  return `Android paused ZLink for ${(pauseMs / 1000).toFixed(1)} s: nothing was recorded${s ? ` (${s})` : ''}`;
}

/** A failed poll right after a long pause: the adapter (or car) went away while the app was frozen. */
export function failureAfterPause(lastPause: { endedAt: number; ms: number } | null, now: number): boolean {
  return !!lastPause && lastPause.ms >= LONG_PAUSE_MS && now - lastPause.endedAt <= 30_000;
}

// ---- Dec 24 drives: the first 10 minutes of a drive were never recorded, and the log couldn't say why ----
/** Can the car's Bluetooth open ZLink by itself? */
export function autoStartText(on: boolean, carPicked: boolean, mayOpen: boolean): string {
  if (!on) return 'start with the car: off';
  return `start with the car: on (${carPicked ? 'car picked' : 'no car picked, matches the names NISSAN / MY-CAR'}; ${mayOpen ? 'may open by itself' : 'not allowed to open by itself'})`;
}
/** Engine run time (PID 1F) says it ran well before this recording began. */
export const MISSED_START_S = 120;
/** The odometer (0.1 km steps) moved more than this between two recordings: that driving is missing. */
export const MISSED_KM = 0.3;
/**
 * The odometer against the end of the last recording tells idling from missed driving. Dec 27: "the start of this drive
 * is missing" was wrong twice, the car had only idled. Dec 28: 5 miles between two recordings went unnoticed.
 */
export function missedStart(runTimeS: number | null | undefined, recordedS: number, odoKm?: number | null, lastOdoKm?: number | null): string | null {
  const before = runTimeS == null ? 0 : runTimeS - recordedS;
  const ran = before < MISSED_START_S ? null : Math.round(before / 60);
  if (odoKm != null && lastOdoKm != null && odoKm >= lastOdoKm) {
    const km = odoKm - lastOdoKm;
    if (km > MISSED_KM) return `${(km / 1.609344).toFixed(1)} mi were driven since the last recording without ZLink recording them${ran == null ? '' : ` (the engine had already run ${ran} min)`}`;
    return ran == null ? null : `The engine had already idled ${ran} min when recording began. No driving is missing: the odometer hasn't moved since the last recording`;
  }
  return ran == null ? null : `The engine had already run ${ran} min when recording began: the start of this drive is missing`;
}

/** The foreground service should be running while a session is: anything else is worth retrying and logging. */
export const serviceRunning = (state: string | null | undefined) => state == null || state.startsWith('running') || state === 'starting';

/** The adapter must be gone this long, on a moving car, before the phone takes the drive over. Most drops are back in seconds. */
export const PHONE_TAKEOVER_MS = 30_000;
/** Taken over by the phone and slower than this for this long = parked: the drive ends. */
export const TAKEOVER_STILL_KMH = 8, TAKEOVER_PARK_MS = 300_000;

/**
 * The adapter dropped out mid-drive: is the car still being driven? Only GPS can tell by then. Rolling to a stop right
 * after the drop, walking away and a single jumpy fix don't count.
 */
export class DropWatch {
  private moving = 0;
  private lastMoving = -Infinity;
  constructor(private droppedAt: number) {}
  fix(now: number, kmh: number | null, accM: number | null) {
    if (kmh == null || kmh < 15 || (accM ?? 0) > 50 || now - this.droppedAt < 10_000) return;
    this.moving++; this.lastMoving = now;
  }
  /** driven at some point since the drop (perhaps at a red light now) */
  get driven() { return this.moving >= 3; }
  /** long enough gone, and moving right now */
  takeOver(now: number) { return this.driven && now - this.droppedAt >= PHONE_TAKEOVER_MS && now - this.lastMoving < 5000; }
}
