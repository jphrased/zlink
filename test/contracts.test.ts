import { describe, expect, test } from '@jest/globals';
/**
 * Phone ↔ watch contract, checked from the source of both apps (the Kotlin can't run here, but its
 * strings, manifests and tables can be read): same applicationId, every /zlink/* path has a sender and
 * a receiver, background paths are declared in the manifests, capabilities match, and the phone's
 * waveform table is identical to the watch's HapticWaves table.
 */
import * as fs from 'fs';
import * as path from 'path';
import { PATHS, PATTERNS } from '../src/wear/watchBridge';
import { TEMP_LIMIT_DEFAULTS, TEMP_LIMIT_RANGE, toCoachFrame, WatchAlerts, watchTempLimits } from '../src/wear/watchCoach';
import { liveAlerts, type AlertInput } from '../src/telemetry/alerts';
import { settings } from '../src/telemetry/settings';

const ROOT = path.join(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const walk = (dir: string, ext: RegExp): string[] => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), ext) : ext.test(e.name) ? [path.join(dir, e.name)] : []));
const cat = (files: string[]) => files.map(read).join('\n');

const WEAR = cat(walk('wear/app/src/main/java', /\.kt$/));
const PHONE_KT = cat(walk('modules/zlink-wear/android/src/main/java', /\.kt$/));
const PHONE_TS = cat([...walk('src', /\.tsx?$/)]);
const PHONE = PHONE_KT + '\n' + PHONE_TS;
const WEAR_MANIFEST = read('wear/app/src/main/AndroidManifest.xml');
const PHONE_MANIFEST = read('modules/zlink-wear/android/src/main/AndroidManifest.xml');
const lit = (src: string, p: string) => src.includes(`"${p}"`) || src.includes(`'${p}'`) || src.includes(`PATHS.${Object.entries(PATHS).find(([, v]) => v === p)?.[0] ?? '§'}`);

describe('identity', () => {
  test('phone and watch share applicationId com.jay.zlink (Data Layer pairing needs it)', () => {
    const phone = JSON.parse(read('app.json')).expo.android.package;
    const wear = read('wear/app/build.gradle.kts').match(/applicationId\s*=\s*"([^"]+)"/)![1];
    expect(phone).toBe('com.jay.zlink');
    expect(wear).toBe(phone);
  });
  test('capabilities: phone advertises zlink_phone (watch looks for it), watch advertises zlink_wear (phone looks for it)', () => {
    expect(read('modules/zlink-wear/android/src/main/res/values/wear.xml')).toMatch(/<item>zlink_phone<\/item>/);
    expect(read('wear/app/src/main/res/values/wear.xml')).toMatch(/<item>zlink_wear<\/item>/);
    expect(WEAR).toMatch(/getCapability\("zlink_phone"/);
    expect(PHONE_KT).toMatch(/getCapability\("zlink_wear"/);
  });
});

// [path, direction, wakes the receiver from the background?]
const WATCH_TO_PHONE = ['/zlink/handshake', '/zlink/set_shift_mode', '/zlink/bookmark_event', '/zlink/driver_biometrics', '/zlink/launch_arm', '/zlink/wrist_shift', '/zlink/habit', '/zlink/update_status', '/zlink/mark_issue', '/zlink/gate_profile', '/zlink/watch_log', '/zlink/calib_state', '/zlink/haptic_preset', '/zlink/pick_drive_mode', '/zlink/open_watch'];
const PHONE_TO_WATCH_BG = ['/zlink/cue', '/zlink/cooldown_prompt', '/zlink/session', '/zlink/handshake_ack', '/zlink/solo_trip_ack', '/zlink/wake_session', '/zlink/launch_result', '/zlink/ping', '/zlink/drive_mode', '/zlink/haptic_preset', '/zlink/haptic_test', '/zlink/calibrate', '/zlink/calib_cmd'];
const PHONE_TO_WATCH_FG = ['/zlink/telemetry_frame']; // 4 Hz, only to the open watch screen (never wakes it)

describe('message paths', () => {
  test('the paths Jay listed are in the phone protocol table', () => {
    expect(PATHS).toMatchObject({ handshake: '/zlink/handshake', setShiftMode: '/zlink/set_shift_mode', bookmark: '/zlink/bookmark_event', bio: '/zlink/driver_biometrics', frame: '/zlink/telemetry_frame' });
    for (const p of Object.values(PATHS)) expect(p.startsWith('/zlink/')).toBe(true);
  });
  test.each(WATCH_TO_PHONE)('watch → phone %s: sent by the watch, handled by the phone, inside the phone service filter', (p) => {
    expect(WEAR).toContain(`"${p}"`);
    expect(lit(PHONE, p)).toBe(true);
    const prefix = PHONE_MANIFEST.match(/MESSAGE_RECEIVED[\s\S]*?pathPrefix="([^"]+)"/)![1];
    expect(p.startsWith(prefix)).toBe(true);
  });
  test.each([...PHONE_TO_WATCH_BG, ...PHONE_TO_WATCH_FG])('phone → watch %s: sent by the phone, handled by the watch', (p) => {
    expect(lit(PHONE, p)).toBe(true);
    expect(WEAR).toMatch(new RegExp(`"${p.replace(/\//g, '\\/')}"\\s*->`));
  });
  test.each(PHONE_TO_WATCH_BG)('phone → watch %s wakes the watch app (declared in its listener service)', (p) => {
    expect(WEAR_MANIFEST).toContain(`android:path="${p}"`);
  });
  test('health-check ping: the watch echoes /zlink/ping back as /zlink/pong, and the phone listens for it', () => {
    expect(WEAR).toMatch(/"\/zlink\/ping" -> .*sendMessage\(e\.sourceNodeId, "\/zlink\/pong"/);
    expect(lit(PHONE, '/zlink/pong')).toBe(true);
  });
  test('telemetry frames never wake the watch (foreground only)', () => {
    for (const p of PHONE_TO_WATCH_FG) expect(WEAR_MANIFEST).not.toContain(`android:path="${p}"`);
  });
  test('watch manifest only declares paths the watch actually handles', () => {
    const declared = [...WEAR_MANIFEST.matchAll(/android:path="([^"]+)"/g)].map((m) => m[1]);
    expect(declared.sort()).toEqual([...PHONE_TO_WATCH_BG].sort());
  });
  test('solo trip sync: watch opens /zlink/solo_trip/<id> channels; phone filters and accepts exactly that prefix', () => {
    expect(WEAR).toContain('"/zlink/solo_trip/${');
    expect(PHONE_MANIFEST).toMatch(/CHANNEL_EVENT[\s\S]*?pathPrefix="\/zlink\/solo_trip\/"/);
    expect(PHONE_KT).toContain('startsWith("/zlink/solo_trip/")');
    expect(PHONE_TS).toContain("'/zlink/solo_trip_ack'");
  });
  test('watch app updates: phone streams /zlink/update_apk/<build>; the watch filters and accepts exactly that prefix', () => {
    expect(PHONE_KT).toContain('"/zlink/update_apk/${');
    expect(WEAR_MANIFEST).toMatch(/CHANNEL_EVENT[\s\S]*?pathPrefix="\/zlink\/update_apk\/"/);
    expect(WEAR).toContain('const val PREFIX = "/zlink/update_apk/"');
    expect(WEAR).toMatch(/override fun onChannelOpened[\s\S]*WatchUpdate\.PREFIX/);
    expect(WEAR_MANIFEST).toContain('android.permission.REQUEST_INSTALL_PACKAGES');
    expect(read('modules/zlink-update/android/src/main/AndroidManifest.xml')).toContain('android.permission.REQUEST_INSTALL_PACKAGES');
  });
  test('watch handshake carries its build so the phone knows when to push', () => {
    expect(WEAR).toMatch(/"\/zlink\/handshake", JSONObject\(\)[^\n]*put\("build"/);
    expect(PHONE_KT).toMatch(/optLong\("build"/);
  });
  test('shift-mode state is mirrored as a DataItem at /zlink/shift_state on both sides', () => {
    expect(PHONE_KT).toContain('PutDataMapRequest.create("/zlink/shift_state")');
    expect(WEAR).toContain('"/zlink/shift_state"');
  });
});

describe('wrist waveforms', () => {
  const kt = read('wear/app/src/main/java/com/jay/zlink/wear/HapticWaves.kt');
  const waves = Object.fromEntries([...kt.matchAll(/"(\w+)" to w\(Priority\.(\w+), longArrayOf\(([^)]*)\), intArrayOf\(([^)]*)\)\)/g)].map((m) => [m[1], { priority: m[2], timings: m[3].split(',').map(Number), amplitudes: m[4].split(',').map(Number) }]));
  test('phone PATTERNS and watch HapticWaves.WAVES list the same cues with identical timings and amplitudes', () => {
    expect(Object.keys(waves).sort()).toEqual(Object.keys(PATTERNS).sort());
    for (const [k, p] of Object.entries(PATTERNS)) {
      expect(waves[k].timings).toEqual(p.timings);
      expect(waves[k].amplitudes).toEqual(p.amplitudes);
    }
  });
  test('safety cues (heat, knock, critical) outrank shift cues', () => {
    for (const k of ['heat', 'knock', 'critical']) expect(waves[k].priority).toBe('SAFETY');
    for (const k of ['street', 'spiritedPre', 'spiritedShift', 'track']) expect(waves[k].priority).toBe('SHIFT');
  });
});

describe('shift light: phone (TypeScript) and watch (Kotlin) share thresholds', () => {
  const kt = read('wear/app/src/main/java/com/jay/zlink/wear/ShiftLightCore.kt');
  const json = JSON.parse(read('packages/telemetry-core/shared/shift-light.json'));
  const snake = (k: string) => k.replace(/([A-Z])/g, '_$1').toUpperCase();
  test.each(Object.keys(json).filter((k) => !k.startsWith('_')))('%s matches ShiftLightConfig', (k) => {
    const m = new RegExp(`const val ${snake(k)} = ([0-9.]+)L?`).exec(kt);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBe(json[k]);
  });
});

describe('critical temperature limits: phone Garage → watch', () => {
  const KT = read('wear/app/src/main/java/com/jay/zlink/wear/CockpitCore.kt');
  const kconst = (name: string) => Number(KT.match(new RegExp(`const val ${name} = ([\\d.]+)`))![1]);
  test('the watch defaults and clamp ranges are the same numbers as the phone', () => {
    expect(kconst('COOLANT_C')).toBeCloseTo(TEMP_LIMIT_DEFAULTS.coolC, 1);
    expect(kconst('OIL_C')).toBeCloseTo(TEMP_LIMIT_DEFAULTS.oilC, 1);
    expect([kconst('COOL_MIN_C'), kconst('COOL_MAX_C')]).toEqual([...TEMP_LIMIT_RANGE.cool]);
    expect([kconst('OIL_MIN_C'), kconst('OIL_MAX_C')]).toEqual([...TEMP_LIMIT_RANGE.oil]);
  });
  test('every frame carries the Garage limits and the watch reads them (no hardcoded limits left on the watch)', () => {
    expect(read('src/telemetry/engine.ts')).toMatch(/coolLimC: lim\.coolC, oilLimC: lim\.oilC/);
    expect(read('src/telemetry/engine.ts')).toMatch(/const lim = watchTempLimits\(set\)/);
    expect(WEAR).toMatch(/o\.num\("coolLimC"\)/);
    expect(WEAR).toMatch(/o\.num\("oilLimC"\)/);
    expect(KT).toMatch(/latch\(coolOn, f\.coolC, f\.coolAge, coolLimit\(f\)\)/);
    expect(KT).toMatch(/latch\(oilOn, f\.oilC, f\.oilAge, oilLimit\(f\)\)/);
    expect(WEAR).not.toMatch(/tempColor\(f\.coolC, 107\.2\)/);
  });
  test('safe defaults and clamping', () => {
    expect(watchTempLimits(null)).toEqual(TEMP_LIMIT_DEFAULTS);
    expect(watchTempLimits({ coolantHotC: NaN, oilHotC: undefined })).toEqual(TEMP_LIMIT_DEFAULTS);
    expect(watchTempLimits({ coolantHotC: 400, oilHotC: 10 })).toEqual({ coolC: 125, oilC: 90 });
    expect(watchTempLimits({ coolantHotC: 104, oilHotC: 130 })).toEqual({ coolC: 104, oilC: 130 });
  });
  test('the phone banner and the watch heat buzz turn on at the same reading for a changed Garage limit', () => {
    const set = { ...settings(), coolantHotC: 100, oilHotC: 125 };
    const lim = watchTempLimits(set);
    const base = { t: 0, rpm: 2500, speed: 60, throttle: 20, boost: 0, gear: 3 };
    for (const [coolant, hot] of [[99.5, false], [100.5, true]] as const) {
      const input: AlertInput = { v: { coolant }, rpm: 2500, speed: 60, warmupSec: null, cooldownSec: 0, knockRetard: 0, soak: null, opc: null, reconnecting: false, now: 0 };
      const banner = liveAlerts(input, set, 'metric').some((a) => a.id === 'coolHot');
      const buzz = new WatchAlerts().feed(toCoachFrame({ ...base, v: { coolant } }, null, null), lim).cues.includes('heat');
      expect([banner, buzz]).toEqual([hot, hot]);
    }
  });
});

