import { describe, expect, test } from '@jest/globals';
/**
 * Fixes from the five Dec 18-20 2026 drives (43e0ab2d, 2ac9c884, 29b1a51a, 51be0254, 672ebb9d):
 * Android pausing the app (9.5 min freeze while idling, GPS + G-sensor pausing together) is now logged with the
 * app/screen/service state and not filed as an app error; the watch "knock" buzz no longer fires on GPS-lag "slip";
 * a SHIFT cue isn't dropped when an alert lands in the same frame; junk G after sensor start is ignored; no G-sensor
 * restarts while parked; the tire circumference is learned from steady cruising (rpm targets were ~3.5 % low);
 * trip files carry the recording build instead of a hard-coded "0.9.0".
 */
import fs from 'fs';
import path from 'path';
import {
  APP_PAUSE_MS, failureAfterPause, LONG_PAUSE_MS, pauseNote, runtimeText, serviceRunning, shouldRestartSensor,
} from '../src/telemetry/sessionGuard';
import { FS6R31A, learnTireCirc, nextTireCirc, TIRE_LEARN_MIN_SAMPLES } from '../packages/telemetry-core/src/gearRatio';
import { wheelSlip, wheelSpeedSlip } from '../src/telemetry/derived';
import { toCoachFrame, WatchAlerts } from '../src/wear/watchCoach';
import { DiagRecorder } from '../packages/telemetry-core/src/diagnostics';

const read = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const T = 1_797_637_000_000;

describe('Android pausing the app is logged, not filed as an app error', () => {
  test('a poll cycle over 10 s is a pause, with the runtime state in the note', () => {
    expect(pauseNote(APP_PAUSE_MS - 1, {})).toBeNull();
    const n = pauseNote(571_300, { appState: 'background', screenOn: false, service: 'refused by Android: ForegroundServiceStartNotAllowedException', batteryUnrestricted: false });
    expect(n).toContain('Android paused ZLink for 571.3 s');
    expect(n).toContain('app in background');
    expect(n).toContain('screen off');
    expect(n).toContain('recording service: refused by Android');
    expect(n).toContain('battery: optimized');
  });
  test('runtime text leaves out what the phone can\'t tell', () => {
    expect(runtimeText({})).toBe('');
    expect(runtimeText({ appState: 'active', screenOn: true, service: 'running (location+connectedDevice)', batteryUnrestricted: true })).toBe(
      'app on screen, screen on, recording service: running (location+connectedDevice), battery: unrestricted');
    expect(runtimeText({ backgroundRestricted: true })).toBe('background use: RESTRICTED');
  });
  test('a failed poll within 30 s after a long pause is "adapter gone while frozen"', () => {
    const p = { endedAt: T, ms: LONG_PAUSE_MS };
    expect(failureAfterPause(p, T + 1_000)).toBe(true);
    expect(failureAfterPause(p, T + 31_000)).toBe(false);
    expect(failureAfterPause({ endedAt: T, ms: 20_000 }, T + 1_000)).toBe(false);
    expect(failureAfterPause(null, T)).toBe(false);
  });
  test('the foreground service gets retried unless it is running or starting', () => {
    expect(serviceRunning('running (location)')).toBe(true);
    expect(serviceRunning('starting')).toBe(true);
    expect(serviceRunning(null)).toBe(true); // older build: can't tell, don't spam retries
    expect(serviceRunning('refused by Android: SecurityException')).toBe(false);
    expect(serviceRunning('stopped')).toBe(false);
  });
  test('the engine logs the runtime at trip start, on app switches and on pauses', () => {
    const src = read('src/telemetry/engine.ts');
    expect(src).toContain("AppState.addEventListener('change'");
    expect(src).toContain('Recording with ZLink');
    expect(src).toContain('pauseNote(now - cStart');
    expect(src).toContain('failureAfterPause(this.lastPause');
    expect(read('modules/zlink-wear/android/src/main/java/com/jay/zlinkwear/ZLinkWearModule.kt')).toContain('Function("tripServiceState")');
    expect(read('modules/zlink-wear/android/src/main/java/com/jay/zlinkwear/ZLinkTripService.kt')).toContain('refused by Android: ');
  });
  test('no G-sensor restarts while parked (Dec 20: one every 30 s for 7 min)', () => {
    expect(shouldRestartSensor(null, T, 3_000, 0, false)).toBe(false);
    expect(shouldRestartSensor(null, T, 3_000, 0, true)).toBe(true);
    expect(read('src/telemetry/engine.ts')).toContain('IMU_RESTART_AFTER_MS, this.lastImuRestart, speed > 3)');
  });
});

describe('watch "knock" buzz only on real knock or real wheelspin', () => {
  test('PID 0D vs GPS reads 15-20 % "slip" on a brisk pull (GPS lag), so it never reaches the watch', () => {
    // Dec 18 6:41 PM at 0:55: 40 km/h OBD, GPS still showing ~34 km/h a second behind
    expect(wheelSlip({}, 40, 34)).toBeGreaterThan(15); // still computed for the trip summary...
    expect(wheelSpeedSlip({})).toBe(false); // ...but it isn't a wheel-speed reading
    expect(wheelSpeedSlip({ ws_rl: 60, ws_rr: 61 })).toBe(true);
    expect(read('src/telemetry/engine.ts')).toContain('wheelSpeedSlip(v) ? slip : null');
  });
  test('without slip, a part-throttle pull gives no knock cue', () => {
    const a = new WatchAlerts();
    const s = (t: number) => ({ t, rpm: 2800, speed: 45, throttle: 26, boost: 10, gear: 2, v: { oil: 85, coolant: 88 } });
    expect(a.feed(toCoachFrame(s(T), 0, null)).cues).not.toContain('knock');
    expect(new WatchAlerts().feed(toCoachFrame(s(T), 0, 18)).cues).toContain('knock'); // real wheelspin still buzzes
  });
  test('an alert in the same frame no longer swallows the SHIFT cue', () => {
    const src = read('src/telemetry/engine.ts');
    expect(src).toContain("if (al.cues.length) watchBuzz(al.cues[0]);\n    if (cue && set.shiftHaptics !== 'phone')");
    expect(src).toContain('sent while the watch app was quiet');
  });
});

describe('junk G after the sensor starts', () => {
  test('settling window and plausibility limits exist and are used', () => {
    const s = read('src/telemetry/sensors.ts');
    expect(s).toContain('IMU_SETTLE_MS = 1_000');
    expect(s).toContain('IMU_MAX_MS2 = 2.5 * 9.81');
    expect(read('src/telemetry/engine.ts')).toContain('Math.abs(this.imu.gLat) <= MAX_PLAUSIBLE_G');
  });
});

describe('tire circumference learned from steady cruising', () => {
  // Dec 20 3:15 PM: 5th gear 28.5 rpm per km/h, 6th 22.6 → 2.07 m (setting 2.143 m)
  const cruise = (gear: number, rpmPerKmh: number, n: number) => Array.from({ length: n }, (_, i) => ({ gear, speed: 90 + (i % 20), rpm: (90 + (i % 20)) * rpmPerKmh, throttle: 20 }));
  test('5th and 6th agree on 2.07 m', () => {
    const got = learnTireCirc([...cruise(5, 28.5, 200), ...cruise(6, 22.6, 200)]);
    expect(got).not.toBeNull();
    expect(got!.circM).toBeGreaterThan(2.06);
    expect(got!.circM).toBeLessThan(2.08);
  });
  test('needs enough steady samples in 4th-6th; ignores low gears, hard pulls and slow speeds', () => {
    expect(learnTireCirc(cruise(5, 28.5, TIRE_LEARN_MIN_SAMPLES - 1))).toBeNull();
    expect(learnTireCirc(cruise(2, 68, 1000))).toBeNull();
    expect(learnTireCirc(cruise(5, 28.5, 1000).map((s) => ({ ...s, throttle: 90 })))).toBeNull();
    expect(learnTireCirc(cruise(5, 28.5, 1000).map((s) => ({ ...s, speed: 30, rpm: 30 * 28.5 })))).toBeNull();
  });
  test('rejects nonsense and only moves past a 1 % difference, blended', () => {
    expect(learnTireCirc(cruise(5, 15, 1000))).toBeNull(); // ~3.9 m: not a tire
    expect(nextTireCirc(2.12, 2.125)).toBeNull();
    const n = nextTireCirc(2.143, 2.07)!;
    expect(n).toBeLessThan(2.143);
    expect(n).toBeGreaterThan(2.07);
    expect(FS6R31A.final).toBe(3.538); // Nissan press kit, 6MT
  });
});

describe('trip files carry the recording build', () => {
  test('diagnostics.app is sliced only when set (older trips keep their checksum)', () => {
    const r = new DiagRecorder(() => T);
    expect('app' in r.slice(T, T + 1)).toBe(false);
    r.app = '0.11.0 (build 148)';
    expect(r.slice(T, T + 1).app).toBe('0.11.0 (build 148)');
    const sync = read('src/sync/driveSync.ts');
    expect(sync).toContain('const appVersion = diagnostics?.app ?? APP_VERSION;');
  });
});
