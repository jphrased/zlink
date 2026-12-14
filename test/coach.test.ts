import { describe, expect, test } from '@jest/globals';
/**
 * Coach tab + cue delivery: what the phone shows for each shift-light stage, stale rpm handling,
 * play-once cue gate (shared with the watch's Kotlin CueGate) and the wrist-vs-ratio gear cross-check.
 */
import * as fs from 'fs';
import * as path from 'path';
import { coachView, CoachIn, CueGate, rpmFresh } from '../packages/telemetry-core/src/coach';
import { CONFLICT_HOLD_MS, NO_THROW_HOLD_MS, WristGearCheck } from '../packages/telemetry-core/src/wristGear';
import T from '../packages/telemetry-core/shared/shift-light.json';

const base = (p: Partial<CoachIn> = {}, sl: Partial<CoachIn['sl']> = {}): CoachIn => ({
  live: true, noRpm: false, rpmAgeMs: 100, rpm: 5000, gear: 3,
  sl: { stage: 'off', rpmToShift: null, secToShift: null, nextGear: 4, quality: null, target: 6400, ...sl }, ...p,
});

describe('coachView', () => {
  test('not connected / phone-only', () => {
    expect(coachView(base({ live: false })).state).toBe('idle');
    expect(coachView(base({ noRpm: true }))).toMatchObject({ state: 'lost', action: 'NO RPM' });
  });
  test('stale rpm → dark "RPM SIGNAL LOST" whatever the shift light says', () => {
    const v = coachView(base({ rpmAgeMs: T.staleMs + 1 }, { stage: 'shift' }));
    expect(v).toMatchObject({ state: 'lost', action: 'RPM SIGNAL LOST', gear: '3' });
    expect(coachView(base({ rpmAgeMs: null })).state).toBe('lost');
  });
  test('get ready shows rpm to go', () => {
    expect(coachView(base({}, { stage: 'ready', rpmToShift: 300 }))).toMatchObject({ state: 'ready', action: '300 RPM TO SHIFT' });
  });
  test('seconds to shift only when the core gave one (steady fresh climb)', () => {
    expect(coachView(base({}, { stage: 'ready', rpmToShift: 300 })).detail).toBe('NEXT 4TH');
    expect(coachView(base({}, { stage: 'ready', rpmToShift: 300, secToShift: 0.4 })).detail).toBe('≈ 0.4 s');
  });
  test('shift now names the next gear; over-rev is its own state', () => {
    expect(coachView(base({}, { stage: 'shift' }))).toMatchObject({ state: 'shift', action: '↑ 4TH' });
    expect(coachView(base({}, { stage: 'overRev' })).state).toBe('overRev');
  });
  test('neutral shows N; cruise shows the target', () => {
    expect(coachView(base({ gear: null })).gear).toBe('N');
    expect(coachView(base()).action).toBe('SHIFT AT 6,400');
  });
  test('rpmFresh uses the shared staleMs', () => {
    expect(rpmFresh(T.staleMs)).toBe(true);
    expect(rpmFresh(T.staleMs + 1)).toBe(false);
  });
});

describe('CueGate (play each shift cue once)', () => {
  test('duplicates and out-of-order cues are dropped', () => {
    const g = new CueGate();
    expect(g.admit({ sid: 'a', seq: 1, t: 1000 }, 1000)).toBe(true);
    expect(g.admit({ sid: 'a', seq: 1, t: 1000 }, 1010)).toBe(false);
    expect(g.lastDrop).toBe('dup');
    expect(g.admit({ sid: 'a', seq: 0, t: 990 }, 1020)).toBe(false);
    expect(g.admit({ sid: 'a', seq: 2, t: 1100 }, 1100)).toBe(true);
  });
  test('cues queued across a reconnect (older than cueMaxAgeMs) are dropped', () => {
    const g = new CueGate();
    expect(g.admit({ sid: 'a', seq: 5, t: 0 }, T.cueMaxAgeMs + 1)).toBe(false);
    expect(g.lastDrop).toBe('stale');
    expect(g.admit({ sid: 'a', seq: 6, t: 10_000 }, 10_100)).toBe(true);
  });
  test('a new phone session starts counting again', () => {
    const g = new CueGate();
    g.admit({ sid: 'a', seq: 40, t: 0 }, 0);
    expect(g.admit({ sid: 'b', seq: 0, t: 10 }, 10)).toBe(true);
  });
  test('watch Kotlin CueGate mirrors the rules and reads the same max age', () => {
    const kt = fs.readFileSync(path.join(__dirname, '../wear/app/src/main/java/com/jay/zlink/wear/CueGate.kt'), 'utf8');
    expect(kt).toMatch(/seq <= last\) \{ lastDrop = "dup"; return false \}/);
    expect(kt).toMatch(/now - t > maxAgeMs\) \{ lastDrop = "stale"; return false \}/);
    expect(kt).toContain('ShiftLightConfig.CUE_MAX_AGE_MS');
    const core = fs.readFileSync(path.join(__dirname, '../wear/app/src/main/java/com/jay/zlink/wear/ShiftLightCore.kt'), 'utf8');
    expect(core).toContain(`CUE_MAX_AGE_MS = ${T.cueMaxAgeMs}L`);
    expect(core).toContain(`STALE_MS = ${T.staleMs}L`);
  });
});

describe('WristGearCheck (wrist throw vs ratio gear)', () => {
  const run = (w: WristGearCheck, seq: [number, number | null][]) => seq.map(([t, g]) => w.filter(g, t));
  test('uncalibrated: ratio gear passes straight through', () => {
    const w = new WristGearCheck();
    expect(run(w, [[0, 2], [200, 3]])).toEqual([2, 3]);
  });
  test('throw to the same gate confirms the change at once', () => {
    const w = new WristGearCheck(); w.calibrated = true;
    w.filter(2, 0); w.wristThrow(150, '3');
    expect(w.filter(3, 200)).toBe(3);
    expect(w.last).toBe('agree');
  });
  test('ratio jump with no throw (rev blip, clutch in) is held, then believed if it persists', () => {
    const w = new WristGearCheck(); w.calibrated = true;
    w.filter(3, 0);
    expect(w.filter(2, 100)).toBe(3);
    expect(w.filter(3, 250)).toBe(3); // blip over: never showed 2
    expect(w.filter(2, 1000)).toBe(3);
    expect(w.filter(2, 1000 + NO_THROW_HOLD_MS)).toBe(2);
    expect(w.last).toBe('noThrow');
  });
  test('throw to a different gate holds longer; ratio still wins in the end', () => {
    const w = new WristGearCheck(); w.calibrated = true;
    w.filter(3, 0); w.wristThrow(50, '5');
    expect(w.filter(4, 100)).toBe(3);
    expect(w.filter(4, 100 + NO_THROW_HOLD_MS)).toBe(3);
    expect(w.filter(4, 100 + CONFLICT_HOLD_MS)).toBe(4);
    expect(w.stats.conflict).toBe(1);
  });
  test('never shows a gear the ratio did not see; neutral/stop passes through', () => {
    const w = new WristGearCheck(); w.calibrated = true;
    w.filter(3, 0); w.wristThrow(10, '4');
    expect(w.filter(3, 20)).toBe(3);
    expect(w.filter(null, 30)).toBe(null);
  });
});
