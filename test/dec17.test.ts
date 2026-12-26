import { describe, expect, test } from '@jest/globals';
/**
 * Fixes from the two Dec 17 2026 drives (trips 82c6d8e3 / 9ad18e5e) and Jay's follow-up asks:
 * key-off closes the session (no 3 h background "reconnecting"), stale GPS/IMU never recorded, the key-off socket
 * close is not an adapter error, the watch link re-checks after a failed send, cue ages use the watch/phone clock
 * offset, old watch bookmarks stay out, Coach → Calibrate watch, the portrait replay scrubber, the Live AI Coach.
 */
import fs from 'fs';
import path from 'path';
import {
  bookmarkBelongs, ENGINE_OFF_CLOSE_MS, failureIsKeyOff, fresh, GPS_STALE_MS, IMU_STALE_MS, SENSOR_RESTART_MS,
  shouldCloseForEngineOff, shouldRestartSensor,
} from '../src/telemetry/sessionGuard';
import { DiagRecorder } from '../packages/telemetry-core/src/diagnostics';
import { calibStatus, CALIB_WAIT_MS } from '../src/wear/coachCalib';

const read = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const T = 1_797_548_098_819;

describe('key-off closes the session', () => {
  test('engine silent for a minute with no trip open closes everything', () => {
    expect(shouldCloseForEngineOff(T, T + ENGINE_OFF_CLOSE_MS - 1, false)).toBe(false);
    expect(shouldCloseForEngineOff(T, T + ENGINE_OFF_CLOSE_MS, false)).toBe(true);
    expect(shouldCloseForEngineOff(null, T + 10 * ENGINE_OFF_CLOSE_MS, false)).toBe(false);
    expect(shouldCloseForEngineOff(T, T + ENGINE_OFF_CLOSE_MS, true)).toBe(false); // the trip closes first
  });
  test('a poll failure after key-off ends the session instead of reconnecting', () => {
    expect(failureIsKeyOff(T, true)).toBe(true);
    expect(failureIsKeyOff(null, true)).toBe(true);
    expect(failureIsKeyOff(T, false)).toBe(false); // a NO DATA blip with the engine running is still a dropout
    expect(failureIsKeyOff(null, false)).toBe(false); // engine running: a real dropout, reconnect
  });
  test('the engine wires it: close on engine-off, no exception, wall-clock cap on reconnect, black box rolls over', () => {
    const e = read('src/telemetry/engine.ts');
    expect(e).toMatch(/shouldCloseForEngineOff\(this\.ecuSilentSince/);
    expect(e).toMatch(/failureIsKeyOff\(this\.ecuSilentSince, blackBox\.engineOff\)/);
    expect(e).toMatch(/Date\.now\(\) - t0 > 90_000\) break/);
    expect(e).toMatch(/blackBox\.rollover\(t\)/);
  });
  test('the key-off Bluetooth close is not counted as an adapter error', () => {
    const r = new DiagRecorder(() => T);
    r.engineOff = true;
    r.command('01040B0C0D1149', 'WRITE ERROR Not connected to 00:04:3E:8D:B3:50', false, T);
    r.command('0162', null, true, T);
    const s = r.slice(T - 1000, null);
    expect(s.commands).toHaveLength(0);
    expect(s.events.filter((x) => x.kind === 'obdError' || x.kind === 'obdTimeout')).toHaveLength(0);
  });
});

describe('phone sensors: never record a frozen position or a paused G-sensor', () => {
  test('freshness windows', () => {
    expect(fresh(T, T + GPS_STALE_MS, GPS_STALE_MS)).toBe(true);
    expect(fresh(T, T + GPS_STALE_MS + 1, GPS_STALE_MS)).toBe(false);
    expect(fresh(null, T, IMU_STALE_MS)).toBe(false);
  });
  test('restart a silent sensor while recording, at most every 30 s, GPS only when moving', () => {
    expect(shouldRestartSensor(T, T + 3_001, 3_000, 0)).toBe(true);
    expect(shouldRestartSensor(T, T + 2_000, 3_000, 0)).toBe(false);
    expect(shouldRestartSensor(T, T + 60_000, 3_000, T + 60_000 - SENSOR_RESTART_MS + 1)).toBe(false);
    expect(shouldRestartSensor(null, T, 15_000, 0, false)).toBe(false);
    expect(shouldRestartSensor(null, T, 15_000, 0, true)).toBe(true);
  });
  test('the engine stamps lat/lon only from a fresh fix and refreshes sensors + watch at trip start', () => {
    const e = read('src/telemetry/engine.ts');
    expect(e).toMatch(/if \(this\.fix && fresh\(this\.fixAt, now, GPS_STALE_MS\)\)/);
    expect(e).toMatch(/restartSensors\('both', 'trip start'\)/);
    expect(e).toMatch(/refreshWatch\(\)/);
  });
});

describe('watch link', () => {
  test('one failed send no longer marks the watch gone for good', () => {
    const b = read('src/wear/watchBridge.ts');
    expect(b).toMatch(/shouldRecheck\(paired, now, lastRecheck\)/);
    expect(b).toMatch(/initWatch\(\)\.catch/);
  });
  test('cue age uses the watch-minus-phone clock offset (Dec 17: every cue "2.6 s late")', () => {
    expect(read('wear/app/src/main/java/com/jay/zlink/wear/HapticEngine.kt')).toMatch(/bookmarkClock\.watchTime\(o\.optLong\("t"\)\)/);
    expect(read('wear/app/src/main/java/com/jay/zlink/wear/CockpitCore.kt')).toMatch(/fun watchTime\(phoneT: Long\): Long/);
  });
  test('a bookmark saved days ago does not land in this drive', () => {
    expect(bookmarkBelongs(T - 155_727_000, T, T + 60_000)).toBe(false);
    expect(bookmarkBelongs(T + 805_000, T, T + 900_000)).toBe(true);
    expect(bookmarkBelongs(T - 30_000, T, T)).toBe(true);
    expect(bookmarkBelongs(T, null, T)).toBe(false);
  });
});

describe('Coach → Calibrate watch', () => {
  test('waits for a profile saved after the request, then reports it', () => {
    expect(calibStatus(T, null, T + 1000)).toBeNull();
    expect(calibStatus(T, { at: T - 3_600_000, gates: { N: [1] } }, T + 1000)).toBeNull(); // an old calibration
    expect(calibStatus(T, { at: T + 90_000, gates: { N: [1], '1': [1], '2': [1] } }, T + 91_000)?.phase).toBe('done');
    expect(calibStatus(T, null, T + CALIB_WAIT_MS + 1)?.phase).toBe('failed');
  });
  test('the watch opens Calibrate Shifter directly when on screen, else a full-screen notification', () => {
    const svc = read('wear/app/src/main/java/com/jay/zlink/wear/ZLinkWearListenerService.kt');
    expect(svc).toMatch(/LiveState\.onScreen\.value\) \{ WakeNotice\.wakeScreen\(this\); LiveState\.calibrateRequest\.value/);
    expect(read('wear/app/src/main/java/com/jay/zlink/wear/WakeNotice.kt')).toMatch(/setFullScreenIntent\(pi, true\)/);
    expect(read('wear/app/src/main/AndroidManifest.xml')).toContain('android.permission.USE_FULL_SCREEN_INTENT');
    // Coach opens the guided wizard; it sends the same /zlink/calibrate request (with guided + sid)
    expect(read('src/screens/Coach.tsx')).toMatch(/<CalibWizard /);
    expect(read('src/screens/CalibWizard.tsx')).toMatch(/startGuidedCalibration\(/);
  });
});

describe('Trip replay (portrait) and Live AI Coach', () => {
  test('"Show me this moment" scrolls to the map stage, not a nested y', () => {
    const t = read('src/screens/TripDetail.tsx');
    expect(t).toMatch(/scrollTo\(\{ y: Math\.max\(0, stageY\.current - 8\)/);
    expect(t).not.toMatch(/playbackY/);
    // map, then the scrubber and controls right under it
    const map = t.indexOf('<ReplayMap '), scrub = t.indexOf('<ReplayScrubber '), ctl = t.indexOf('<ReplayControls ');
    expect(map).toBeGreaterThan(0);
    expect(scrub).toBeGreaterThan(map);
    expect(ctl).toBeGreaterThan(scrub);
    expect(t.indexOf('<ReplayGauges ')).toBeGreaterThan(ctl);
  });
  test('Live AI Coach has a free-text composer and no canned prompts', () => {
    const l = read('src/screens/LiveBento.tsx');
    expect(l).not.toMatch(/const QUICK = /);
    expect(l).toMatch(/<TextInput[^>]*placeholder="Tap to ask AI Coach…"/s);
    expect(l).toMatch(/void askCoach\(text, liveSnapshotLine\(/); // every drive plus the car right now
  });
});
