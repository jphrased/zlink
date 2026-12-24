import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import { allowSound, carMoving, CarNow, PROFILE_SOUNDS, ScrubClicks, SoundKind, SoundNow } from '../src/audio/sounds';

const root = path.join(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const ALL: SoundKind[] = ['ignition', 'handshake', 'precision', 'selector', 'resolution', 'reveal', 'detent', 'shift'];
const now = (p: Partial<SoundNow> = {}): SoundNow => ({ profile: 'motorsport', moving: false, audible: true, bluetooth: false, alert: false, sinceMs: Infinity, ...p });
const allowed = (p: Partial<SoundNow>) => ALL.filter((k) => allowSound(k, now(p)));

describe('signature sounds: when they may play', () => {
  test('profiles', () => {
    expect(allowed({ profile: 'silent' })).toEqual([]);
    expect(allowed({ profile: 'minimal' })).toEqual(['ignition', 'handshake', 'resolution']);
    expect(allowed({ profile: 'signature' })).toEqual(ALL.filter((k) => k !== 'shift'));
    expect(allowed({})).toEqual(ALL);
  });
  test('nothing on silent, vibrate or in a call', () => expect(allowed({ audible: false })).toEqual([]));
  test('while driving only the Motorsport shift sound plays', () => {
    expect(allowed({ moving: true })).toEqual(['shift']);
    expect(allowed({ moving: true, profile: 'signature' })).toEqual([]);
  });
  test('an engine alert keeps the shift sound out of its way', () => expect(allowSound('shift', now({ moving: true, alert: true }))).toBe(false));
  test('Bluetooth skips the clicks and keeps the bigger sounds', () => expect(allowed({ bluetooth: true })).toEqual(['ignition', 'handshake', 'resolution', 'reveal', 'shift']));
  test('repeats are rate limited', () => {
    expect(allowSound('detent', now({ sinceMs: 30 }))).toBe(false);
    expect(allowSound('detent', now({ sinceMs: 60 }))).toBe(true);
    expect(allowSound('handshake', now({ sinceMs: 1000 }))).toBe(false);
  });
});

describe('is the car moving?', () => {
  const c = (p: Partial<CarNow>): CarNow => ({ link: 'real', speed: 0, speedAgeMs: 100, recording: true, ...p });
  test('fresh speed decides', () => { expect(carMoving(c({}))).toBe(false); expect(carMoving(c({ speed: 40 }))).toBe(true); });
  test('recording with a stale speed counts as moving', () => {
    expect(carMoving(c({ speedAgeMs: 9000 }))).toBe(true);
    expect(carMoving(c({ speed: null, speedAgeMs: null }))).toBe(true);
    expect(carMoving(c({ speedAgeMs: 9000, recording: false }))).toBe(false);
  });
  test('Demo Drive and no link count as parked', () => { expect(carMoving(c({ link: 'sim', speed: 90 }))).toBe(false); expect(carMoving(c({ link: 'none', speed: 90 }))).toBe(false); });
});

describe('with the Android player', () => {
  const play = jest.fn((_n: string, _v: number) => true);
  let ring = true, bt = false;
  let mod: typeof import('../src/audio/sounds'), set: typeof import('../src/telemetry/settings');
  const load = jest.fn(), release = jest.fn();
  beforeEach(() => {
    jest.resetModules(); play.mockClear(); load.mockClear(); release.mockClear(); ring = true; bt = false;
    jest.doMock('expo', () => ({ requireOptionalNativeModule: () => ({ load, release, play, audible: () => ring, onBluetooth: () => bt }) }));
    mod = require('../src/audio/sounds'); set = require('../src/telemetry/settings');
  });
  afterEach(() => { jest.dontMock('expo'); set.setSettings({ soundProfile: 'motorsport', soundVolume: 'full' }); });

  test("Jay's defaults: Motorsport at full level", () => {
    expect(set.settings().soundProfile).toBe('motorsport');
    expect(mod.sound('selector')).toBe(true);
    expect(play).toHaveBeenCalledWith('selector', 1);
  });
  test('Off frees the samples and plays nothing', () => {
    set.setSettings({ soundProfile: 'silent' }); mod.prepareSounds();
    expect(release).toHaveBeenCalled();
    ALL.forEach((k) => expect(mod.sound(k)).toBe(false));
    expect(play).not.toHaveBeenCalled();
    expect(mod.introAudible()).toBe(false);
  });
  test('silent phone: no sound, and the intro is muted', () => { ring = false; expect(mod.sound('handshake')).toBe(false); expect(mod.introAudible()).toBe(false); });
  test('car Bluetooth: tap skipped, drive finished plays', () => { bt = true; expect(mod.sound('precision')).toBe(false); expect(mod.sound('resolution')).toBe(true); });
  test('connected during the intro waits for the intro to end, once', () => {
    mod.setIntroPlaying(true);
    expect(mod.sound('handshake')).toBe(false);
    expect(mod.sound('ignition')).toBe(true);
    mod.setIntroPlaying(false);
    expect(play.mock.calls.map((c) => c[0])).toEqual(['ignition', 'handshake']);
    mod.setIntroPlaying(true); mod.setIntroPlaying(false);
    expect(play).toHaveBeenCalledTimes(2);
  });
});

test('scrub clicks only when the drag crosses a notch', () => {
  const c = new ScrubClicks(); c.start(0.5);
  expect([0.5, 0.505, 0.52, 0.521, 0.4].map((f) => c.move(f))).toEqual([false, false, true, false, true]);
});

describe('files and wiring', () => {
  const RAW = 'modules/zlink-sound/android/src/main/res/raw';
  test('every sound has a small file, and the player maps it', () => {
    const kt = read('modules/zlink-sound/android/src/main/java/com/jay/zlinksound/SoundBoard.kt');
    for (const k of ALL) {
      expect(fs.statSync(path.join(root, RAW, `zl_${k}.ogg`)).size).toBeLessThan(60_000);
      expect(kt).toContain(`"${k}" to R.raw.zl_${k}`);
    }
    expect(new Set(PROFILE_SOUNDS.motorsport)).toEqual(new Set(ALL));
    expect(kt).not.toMatch(/requestAudioFocus/); // must never interrupt Spotify
  });
  test('the intro mixes with music and lines the startup strike up with the light burst', () => {
    const src = read('src/screens/IntroVideo.tsx');
    expect(src.indexOf("audioMixingMode = 'mixWithOthers'")).toBeGreaterThan(0);
    expect(src.indexOf("audioMixingMode = 'mixWithOthers'")).toBeLessThan(src.indexOf('p.play()'));
  });
});
